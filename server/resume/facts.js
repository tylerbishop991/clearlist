// The fact bank: everything the résumé agent may say, one defensible claim per fact, each tied
// to the exact words in your own notes it came from. Only what you have confirmed can be used:
// facts, and the roles (employer, title, dates) and header lines that code puts on the page.
//
// bank = {
//   version: 1,
//   identity: { name, headlineDefault, contact: [string] },        yours (first filled from your résumé's top, on your computer); this record is never sent to a model, though the résumé it came from is read by one
//   roles: [{ id, status, employer, title, start, end, location, kind: 'job'|'education' }],  dates 'YYYY-MM' or 'YYYY'
//   goals: { targetRoles: [string], notes },                        what you want; the drafter reads it
//   roles[].sections: [{ id, label }],                              a labelled block under a job, worded by you
//   swaps: [{ from, to }],                                          wording swaps you approved ("AWS EKS" -> "Kubernetes (AWS EKS)")
//   vocab: { aliases, broader, caseSensitive },                     your own additions to the tool vocabulary
//   lines: [...], tracks: [...]                                     see lines.js and tracks.js
//   facts: [{ id, status, kind, roleId, claim, verbCeiling, numbers: [{ value, unit, estimate, atLeast }],
//             tools: [canonical], forbid: [phrase], variants: [approved wording], source: { file, quote } }],
// }
import fs from 'node:fs';
import path from 'node:path';
import { verbLevel, vocabFor } from './vocab.js';
import { findNumbers } from './checks.js';

export const KINDS = ['work', 'project', 'education', 'certification', 'skill', 'exclusion'];
export const STATUSES = ['proposed', 'confirmed', 'rejected'];
export const DATE_RE = /^\d{4}(-\d{2})?$/;

/** Spacing, Markdown emphasis, dash style and quote style don't make a quote different. */
export const squash = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/\*\*|__|`/g, '').replace(/[–—]/g, '-')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

export function emptyBank() {
  return { version: 2, identity: { name: '', headlineDefault: '', contact: [] }, goals: { targetRoles: [], notes: '' }, roles: [], facts: [], swaps: [], vocab: {}, lines: [], tracks: [] };
}

export function bankPath(dataDir) { return path.join(dataDir, 'resume', 'bank.json'); }

export function loadBank(dataDir) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(bankPath(dataDir), 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return emptyBank();
    throw new Error(`the fact bank could not be read: ${err.message}`);
  }
  // Anything that isn't a bank is refused, so a later save can't replace it with an empty one.
  const isObj = raw && typeof raw === 'object' && !Array.isArray(raw);
  if (!isObj || ['roles', 'facts', 'swaps', 'lines', 'tracks'].some((k) => k in raw && !Array.isArray(raw[k])) || ('identity' in raw && (typeof raw.identity !== 'object' || raw.identity === null))) {
    throw new Error(`${bankPath(dataDir)} is not a fact bank; move it aside or restore a backup (bank.json.bak-*) before going on`);
  }
  return { ...emptyBank(), ...raw, identity: { ...emptyBank().identity, ...(raw.identity || {}) } };
}

export const BACKUPS_KEPT = 10;
/** Writes the bank atomically (temp file, then rename) after validating it; keeps the last ten versions as bank.json.bak-<time>. */
export function saveBank(dataDir, bank) {
  const problems = shapeProblems(bank);
  if (problems.length) throw Object.assign(new Error(`fact bank not saved: ${problems[0]}`), { status: 400, problems });
  const file = bankPath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let bak = `${file}.bak-${stamp}`;
    for (let i = 2; fs.existsSync(bak); i++) bak = `${file}.bak-${stamp}-${i}`;
    fs.copyFileSync(file, bak);
    const dir = path.dirname(file), base = `${path.basename(file)}.bak-`;
    const all = fs.readdirSync(dir).filter((n) => n.startsWith(base)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) fs.rmSync(path.join(dir, old));
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(bank, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** Problems with one role, or null. */
export function roleProblem(r) {
  if (!r?.id || !r.employer || !r.title) return `role ${r?.id || '?'} needs an id, employer and title`;
  // A degree often has only an end ("expected December 2026"); a job needs its start.
  if (r.kind === 'education' ? r.start != null && !DATE_RE.test(r.start) : !DATE_RE.test(r.start || '')) return `role ${r.id}: start must be YYYY-MM or YYYY`;
  if (r.end != null && !DATE_RE.test(r.end)) return `role ${r.id}: end must be YYYY-MM, YYYY, or empty for a current role`;
  return null;
}

/** Problems with one fact (against the bank's role ids), or null. */
export function factProblem(f, roleIds, vocab = vocabFor(null)) {
  if (!/^F\d+$/.test(f.id || '')) return `fact id ${f.id} must look like F12`;
  if (!KINDS.includes(f.kind)) return `fact ${f.id}: unknown kind ${f.kind}`;
  if (!STATUSES.includes(f.status)) return `fact ${f.id}: unknown status ${f.status}`;
  if (f.roleId != null && !roleIds.has(f.roleId)) return `fact ${f.id}: no role ${f.roleId}`;
  if (![1, 2, 3].includes(f.verbCeiling)) return `fact ${f.id}: verbCeiling must be 1, 2 or 3`;
  for (const t of f.tools || []) if (!vocab.aliases[t]) return `fact ${f.id}: unknown tool ${t} (add it to the vocabulary first)`;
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
    const p = factProblem(f, roleIds, vocabFor(bank));
    if (p) out.push(p);
  }
  // Lines and tracks (lines.js, tracks.js): shape only; what may reach a page is checked there.
  const lineIds = new Set();
  for (const l of bank.lines || []) {
    if (!/^L\d+$/.test(l.id || '')) out.push(`line id ${l.id} must look like L12`);
    if (lineIds.has(l.id)) out.push(`line ${l.id} appears twice`);
    lineIds.add(l.id);
    if (!['headline', 'summary', 'bullet', 'skills'].includes(l.kind)) out.push(`line ${l.id}: unknown kind ${l.kind}`);
    if (!['proposed', 'approved', 'rejected'].includes(l.status)) out.push(`line ${l.id}: unknown status ${l.status}`);
    if (typeof l.text !== 'string' || !l.text.trim()) out.push(`line ${l.id}: empty text`);
  }
  const trackIds = new Set();
  for (const t of bank.tracks || []) {
    if (!t?.id || trackIds.has(t.id)) out.push(`track ${t?.id} needs a unique id`);
    trackIds.add(t?.id);
    for (const id of [t.headlineId, ...(t.summaryIds || []), ...(t.bulletIds || []), ...(t.skillsIds || [])].filter(Boolean)) {
      if (!lineIds.has(id)) out.push(`track ${t.id} uses line ${id}, which doesn't exist`);
    }
  }
  return out;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Does the fact say only what its quote says? Every number and tool must be in the quote, and the
 * strongest verb allowed is the strongest rated verb the quote uses. Returns problems and the
 * verb ceiling the quote supports.
 */
export function metadataProblems(f, vocab = vocabFor(null)) {
  const q = String(f.source?.quote || '');
  const problems = [];
  const values = new Set(findNumbers(q).map((x) => x.value));
  for (const n of f.numbers || []) if (!values.has(n.value)) problems.push(`fact ${f.id}: the number ${n.value} is not in its quote`);
  for (const t of f.tools || []) {
    if (!(vocab.aliases[t] || [t]).some((s) => new RegExp(`(?<![\\w#+.])${escRe(s)}(?![\\w#+])`, 'i').test(q))) problems.push(`fact ${f.id}: ${t} is not named in its quote`);
  }
  const strongest = Math.max(1, ...q.split(/\s+/).map((w) => verbLevel(w) || 0));
  return { problems, ceiling: f.kind === 'exclusion' ? f.verbCeiling : Math.min(f.verbCeiling || 1, strongest) };
}

// A sentence that says not to claim something ("Docker: not verified. Do not claim."), not every
// sentence with "not" in it ("an estimate, not benchmarked" or "combinations not represented").
const NEGATED = /\b(do not claim|don't claim|never claim|not be claimed|should not be claimed|must not be claimed|avoid claiming|not verified|no hands-on|no (?:confirmed |direct )?(?:professional |hands-on )?(?:experience|use)|never used|has not been established|superseded|do not use|wrong|incorrect)\b/i;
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
      // The whole sentence the quote sits in, before and after it ("Docker: never used it").
      const sentenceStart = Math.max(text.lastIndexOf('. ', at), text.lastIndexOf('\n', at), 0);
      const ends = ['. ', '\n'].map((c) => text.indexOf(c, at + q.length)).filter((i) => i >= 0);
      const sentenceEnd = /[.!?]$/.test(q) ? at + q.length : ends.length ? Math.min(...ends) : text.length;
      if (NEGATED.test(text.slice(sentenceStart, sentenceEnd))) out.push({ id: f.id, problem: 'the quote comes from a sentence that says not to claim it' });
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
    const p = quoteProblems({ facts: [f] }, sources)[0]?.problem || metadataProblems(f, vocabFor(bank)).problems[0];
    if (p) throw Object.assign(new Error(`${id} can't be confirmed: ${p}`), { status: 400 });
    const { ceiling } = metadataProblems(f, vocabFor(bank));
    if (ceiling < f.verbCeiling) throw Object.assign(new Error(`${id} can't be confirmed: its quote supports verbs up to level ${ceiling}, not ${f.verbCeiling}`), { status: 400 });
  }
  f.status = status;
  return bank;
}

/**
 * Adds a tool to a fact (after you add it to your tools). The tool must be named in the fact's quote.
 * A confirmed fact changes, so lines citing it need approving again: that is on purpose.
 */
export function addFactTool(bank, id, tool) {
  const f = (bank.facts || []).find((x) => x.id === id);
  if (!f) throw Object.assign(new Error(`no fact ${id}`), { status: 400 });
  const vocab = vocabFor(bank);
  if (!vocab.aliases[tool]) throw Object.assign(new Error(`${tool} is not in your tools yet: add it with "tool" first`), { status: 400 });
  const next = { ...f, tools: [...new Set([...(f.tools || []), tool])] };
  const p = metadataProblems(next, vocab).problems[0];
  if (p) throw Object.assign(new Error(p), { status: 400 });
  f.tools = next.tools;
  return f;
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

/** Phrases a confirmed exclusion rules out anywhere on the page (its forbid list). */
export function excludedPhrases(bank) {
  return (bank.facts || []).filter((f) => f.status === 'confirmed' && f.kind === 'exclusion').flatMap((f) => f.forbid || []).filter(Boolean);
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
