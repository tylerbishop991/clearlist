// The fact bank: everything the résumé agent may say, one defensible claim per fact, each tied
// to the exact words in your own notes it came from. Only what you have confirmed can be used:
// facts, and the roles (employer, title, dates) and header lines that code puts on the page.
//
// bank = {
//   version: 1,
//   identity: { name, headlineDefault, contact: [string] },        set by you; never sent to a model
//   roles: [{ id, status, employer, title, start, end, location, kind: 'job'|'education' }],  dates 'YYYY-MM' or 'YYYY'
//   frames: [{ id, headline }],                                     approved header lines
//   translations: [{ from, to }],                                   approved term mappings (MTAS -> ...)
//   facts: [{ id, status, kind, roleId, claim, verbCeiling, numbers: [{ value, unit, estimate, atLeast }],
//             tools: [canonical], forbid: [phrase], variants: [approved wording], source: { file, quote } }],
// }
import fs from 'node:fs';
import path from 'node:path';
import { ALIASES } from './vocab.js';

export const KINDS = ['work', 'project', 'education', 'certification', 'skill', 'exclusion'];
export const STATUSES = ['proposed', 'confirmed', 'rejected'];
export const DATE_RE = /^\d{4}(-\d{2})?$/;

/** Spacing, Markdown emphasis, dash style and quote style don't make a quote different. */
export const squash = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/\*\*|__|`/g, '').replace(/[–—]/g, '-')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

export function emptyBank() {
  return { version: 1, identity: { name: '', headlineDefault: '', contact: [] }, roles: [], frames: [], translations: [], facts: [] };
}

export function bankPath(dataDir) { return path.join(dataDir, 'resume', 'bank.json'); }

export function loadBank(dataDir) {
  try { return { ...emptyBank(), ...JSON.parse(fs.readFileSync(bankPath(dataDir), 'utf8')) }; } catch (err) {
    if (err.code === 'ENOENT') return emptyBank();
    throw new Error(`the fact bank could not be read: ${err.message}`);
  }
}

/** Writes the bank atomically (temp file, then rename) after validating it; keeps the previous file as bank.json.bak. */
export function saveBank(dataDir, bank) {
  const problems = shapeProblems(bank);
  if (problems.length) throw Object.assign(new Error(`fact bank not saved: ${problems[0]}`), { status: 400, problems });
  const file = bankPath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(bank, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** Problems with one role, or null. */
export function roleProblem(r) {
  if (!r?.id || !r.employer || !r.title) return `role ${r?.id || '?'} needs an id, employer and title`;
  if (!DATE_RE.test(r.start || '')) return `role ${r.id}: start must be YYYY-MM or YYYY`;
  if (r.end != null && !DATE_RE.test(r.end)) return `role ${r.id}: end must be YYYY-MM, YYYY, or empty for a current role`;
  return null;
}

/** Problems with one fact (against the bank's role ids), or null. */
export function factProblem(f, roleIds) {
  if (!/^F\d+$/.test(f.id || '')) return `fact id ${f.id} must look like F12`;
  if (!KINDS.includes(f.kind)) return `fact ${f.id}: unknown kind ${f.kind}`;
  if (!STATUSES.includes(f.status)) return `fact ${f.id}: unknown status ${f.status}`;
  if (f.roleId != null && !roleIds.has(f.roleId)) return `fact ${f.id}: no role ${f.roleId}`;
  if (![1, 2, 3].includes(f.verbCeiling)) return `fact ${f.id}: verbCeiling must be 1, 2 or 3`;
  for (const t of f.tools || []) if (!ALIASES[t]) return `fact ${f.id}: unknown tool ${t} (add it to the vocabulary first)`;
  for (const n of f.numbers || []) if (!Number.isFinite(n.value) || !n.unit) return `fact ${f.id}: each number needs a value and a unit`;
  if (!f.source?.file || !f.source?.quote) return `fact ${f.id}: needs the source file and the exact quote`;
  return null;
}

/** Structural problems that would make the agent unsafe to run on this bank. */
export function shapeProblems(bank) {
  const out = [];
  const roleIds = new Set();
  for (const r of bank.roles || []) { const p = roleProblem(r); if (p) out.push(p); roleIds.add(r.id); }
  const ids = new Set();
  for (const f of bank.facts || []) {
    if (ids.has(f.id)) out.push(`fact ${f.id} appears twice`);
    ids.add(f.id);
    const p = factProblem(f, roleIds);
    if (p) out.push(p);
  }
  return out;
}

const NEGATED = /\b(not|never|don't|do not|doesn't|does not|avoid|no hands-on|superseded|wrong|incorrect)\b/i;
/**
 * Checks each fact's quote against the source texts ({ file: text }): a quote of at least four
 * words must appear in its file word for word (spacing, emphasis and dashes aside), and must not
 * come from a sentence that says not to claim it (unless the fact is an exclusion).
 */
export function quoteProblems(bank, sources) {
  const out = [];
  const byName = new Map(Object.entries(sources).map(([k, v]) => [k.toLowerCase(), squash(v)]));
  for (const f of bank.facts || []) {
    const text = byName.get(String(f.source?.file || '').toLowerCase());
    const q = squash(f.source?.quote);
    if (text == null) { out.push({ id: f.id, problem: `source ${f.source?.file} is not one of the files read` }); continue; }
    if (q.split(' ').length < 4) { out.push({ id: f.id, problem: 'the quote is too short to show where the fact came from' }); continue; }
    const at = text.indexOf(q);
    if (at < 0) { out.push({ id: f.id, problem: 'the quote is not in the source word for word' }); continue; }
    if (f.kind !== 'exclusion') {
      const sentenceStart = Math.max(text.lastIndexOf('. ', at), text.lastIndexOf('\n', at), 0);
      if (NEGATED.test(text.slice(sentenceStart, at + q.length))) out.push({ id: f.id, problem: 'the quote comes from a sentence that says not to claim it' });
    }
  }
  return out;
}

/** Where confirmed facts contradict each other or an exclusion: these need your decision. */
export function conflicts(bank) {
  const out = [];
  const live = (bank.facts || []).filter((f) => f.status === 'confirmed');
  const excluded = new Map();
  for (const f of live.filter((x) => x.kind === 'exclusion')) for (const t of f.tools || []) excluded.set(t, f.id);
  for (const f of live.filter((x) => x.kind !== 'exclusion')) {
    for (const t of f.tools || []) if (excluded.has(t)) out.push({ ids: [f.id, excluded.get(t)], problem: `${t} is claimed by ${f.id} but excluded by ${excluded.get(t)}` });
  }
  return out;
}

/**
 * Status changes go only through here. A fact whose quote doesn't check out can't be confirmed;
 * `id` may be a fact (F12) or a role (role:qa).
 */
export function setStatus(bank, id, status, sources) {
  if (!STATUSES.includes(status)) throw Object.assign(new Error(`unknown status ${status}`), { status: 400 });
  if (String(id).startsWith('role:')) {
    const r = (bank.roles || []).find((x) => x.id === id.slice(5));
    if (!r) throw Object.assign(new Error(`no role ${id.slice(5)}`), { status: 400 });
    r.status = status;
    return bank;
  }
  const f = (bank.facts || []).find((x) => x.id === id);
  if (!f) throw Object.assign(new Error(`no fact ${id}`), { status: 400 });
  if (status === 'confirmed') {
    if (!sources) throw Object.assign(new Error(`${id} can't be confirmed without the source files to check its quote`), { status: 400 });
    const p = quoteProblems({ facts: [f] }, sources)[0];
    if (p) throw Object.assign(new Error(`${id} can't be confirmed: ${p.problem}`), { status: 400 });
  }
  f.status = status;
  return bank;
}

/** Roles you confirmed. Only these reach the page. */
export const confirmedRoles = (bank) => (bank.roles || []).filter((r) => r.status === 'confirmed');

/** The facts the agent may use: confirmed ones whose role (if any) is confirmed too, by id. */
export function usable(bank) {
  const roles = new Set(confirmedRoles(bank).map((r) => r.id));
  return new Map((bank.facts || []).filter((f) => f.status === 'confirmed' && (f.roleId == null || roles.has(f.roleId))).map((f) => [f.id, f]));
}

/** Tools that a confirmed exclusion forbids anywhere on the page. */
export function excludedTools(bank) {
  return new Set((bank.facts || []).filter((f) => f.status === 'confirmed' && f.kind === 'exclusion').flatMap((f) => f.tools || []));
}

/** Months since year 0 for a 'YYYY-MM' or 'YYYY' date; a bare year counts from January (start) or to December (end). */
const months = (s, end) => { const [y, m] = s.split('-').map(Number); return y * 12 + (m ? m - 1 : end ? 11 : 0); };

/** Whole years worked across confirmed job roles, from their dates (end = null means up to `now`). */
export function yearsOfExperience(bank, now = new Date()) {
  const nowM = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const spans = confirmedRoles(bank).filter((r) => r.kind !== 'education').map((r) => [months(r.start, false), r.end ? months(r.end, true) : nowM]).sort((a, b) => a[0] - b[0]);
  let total = 0, curS = null, curE = null;
  for (const [s, e] of spans) {
    if (curE == null || s > curE) { if (curE != null) total += curE - curS; curS = s; curE = e; } else curE = Math.max(curE, e);
  }
  if (curE != null) total += curE - curS;
  return Math.floor(total / 12);
}
