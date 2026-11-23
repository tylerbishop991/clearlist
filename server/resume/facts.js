// The fact bank: everything the résumé agent may say, one defensible claim per fact, each tied
// to the exact words in your own notes it came from. Only facts you have confirmed can be used.
//
// bank = {
//   version: 1,
//   identity: { name, headlineDefault, contact: [string] },        rendered by code, never by a model
//   roles: [{ id, employer, title, start: 'YYYY-MM', end: 'YYYY-MM'|null, location, kind: 'job'|'education' }],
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

const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
const squash = (s) => norm(s).replace(/\s+/g, ' ').trim();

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

/** Writes the bank atomically (temp file, then rename), after validating its shape. */
export function saveBank(dataDir, bank) {
  const problems = shapeProblems(bank);
  if (problems.length) throw Object.assign(new Error(`fact bank not saved: ${problems[0]}`), { status: 400, problems });
  const file = bankPath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(bank, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** Structural problems that would make the agent unsafe to run on this bank. */
export function shapeProblems(bank) {
  const out = [];
  const ids = new Set();
  const roles = new Set((bank.roles || []).map((r) => r.id));
  for (const r of bank.roles || []) {
    if (!r.id || !r.employer || !r.title) out.push(`role ${r.id || '?'} needs an id, employer and title`);
    if (!/^\d{4}-\d{2}$/.test(r.start || '')) out.push(`role ${r.id}: start must be YYYY-MM`);
    if (r.end != null && !/^\d{4}-\d{2}$/.test(r.end)) out.push(`role ${r.id}: end must be YYYY-MM or empty for a current role`);
  }
  for (const f of bank.facts || []) {
    if (!/^F\d+$/.test(f.id || '')) out.push(`fact id ${f.id} must look like F12`);
    if (ids.has(f.id)) out.push(`fact ${f.id} appears twice`);
    ids.add(f.id);
    if (!KINDS.includes(f.kind)) out.push(`fact ${f.id}: unknown kind ${f.kind}`);
    if (!STATUSES.includes(f.status)) out.push(`fact ${f.id}: unknown status ${f.status}`);
    if (f.roleId != null && !roles.has(f.roleId)) out.push(`fact ${f.id}: no role ${f.roleId}`);
    if (![1, 2, 3].includes(f.verbCeiling)) out.push(`fact ${f.id}: verbCeiling must be 1, 2 or 3`);
    for (const t of f.tools || []) if (!ALIASES[t]) out.push(`fact ${f.id}: unknown tool ${t} (add it to the vocabulary first)`);
    for (const n of f.numbers || []) if (!Number.isFinite(n.value) || !n.unit) out.push(`fact ${f.id}: each number needs a value and a unit`);
    if (!f.source?.file || !f.source?.quote) out.push(`fact ${f.id}: needs the source file and the exact quote`);
  }
  return out;
}

/**
 * Checks each fact's quote against the source texts ({ file: text }): a quote must appear in its
 * file word for word (spacing aside). A fact that fails can't be confirmed.
 */
export function quoteProblems(bank, sources) {
  const out = [];
  const flat = Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, squash(v)]));
  for (const f of bank.facts || []) {
    const text = flat[f.source?.file];
    if (text == null) out.push({ id: f.id, problem: `source ${f.source?.file} is not one of the files read` });
    else if (!text.includes(squash(f.source.quote))) out.push({ id: f.id, problem: 'the quote is not in the source word for word' });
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

/** A fact's status changes only through here; a fact whose quote doesn't check out can't be confirmed. */
export function setStatus(bank, id, status, sources) {
  if (!STATUSES.includes(status)) throw Object.assign(new Error(`unknown status ${status}`), { status: 400 });
  const f = (bank.facts || []).find((x) => x.id === id);
  if (!f) throw Object.assign(new Error(`no fact ${id}`), { status: 400 });
  if (status === 'confirmed' && sources && quoteProblems({ facts: [f] }, sources).length) {
    throw Object.assign(new Error(`${id} can't be confirmed: its quote is not in ${f.source.file}`), { status: 400 });
  }
  f.status = status;
  return bank;
}

/** The facts the agent may use: confirmed ones, by id. */
export function usable(bank) {
  return new Map((bank.facts || []).filter((f) => f.status === 'confirmed').map((f) => [f.id, f]));
}

/** Tools that a confirmed exclusion forbids anywhere on the page. */
export function excludedTools(bank) {
  return new Set((bank.facts || []).filter((f) => f.status === 'confirmed' && f.kind === 'exclusion').flatMap((f) => f.tools || []));
}

/** Whole years worked across job roles, from their dates (end = null means up to `now`). */
export function yearsOfExperience(bank, now = new Date()) {
  const months = (s) => { const [y, m] = s.split('-').map(Number); return y * 12 + (m - 1); };
  const nowM = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const spans = (bank.roles || []).filter((r) => r.kind !== 'education').map((r) => [months(r.start), r.end ? months(r.end) : nowM]).sort((a, b) => a[0] - b[0]);
  let total = 0, curS = null, curE = null;
  for (const [s, e] of spans) {
    if (curE == null || s > curE) { if (curE != null) total += curE - curS; curS = s; curE = e; } else curE = Math.max(curE, e);
  }
  if (curE != null) total += curE - curS;
  return Math.floor(total / 12);
}
