// The line library: every sentence that can appear on a résumé page, each approved once by the
// person whose bank it is. A page is assembled only from approved lines; code never edits one.
//
// bank.lines = [{ id: 'L12', kind, text, factIds, roleId, sectionId, requires: [lineId],
//                 status: 'proposed'|'approved'|'rejected', origin: 'model'|'you'|'swap', from?: lineId,
//                 approval: null | { hash, at }, checks: { errors, flags } }]
//   kind: 'headline' (title | focus), 'summary' (one sentence), 'bullet' (under a job, a section of a
//   job, or 'projects'), 'skills' (one skills line, "Label: a, b, c").
// An approval is tied to a hash of the line's text and the facts it cites (claim and quote): change
// either and the line needs approving again. A changed wording is a new line, never an edit.
import crypto from 'node:crypto';
import { checkBullet, findTools, namedTools } from './checks.js';
import { usable, excludedTools, excludedPhrases, confirmedRoles, squash } from './facts.js';
import { citable, PROJECTS } from './compose.js';
import { vocabFor } from './vocab.js';

export const LINE_KINDS = ['headline', 'summary', 'bullet', 'skills'];
const LIMITS = { headline: 16, summary: 45, bullet: 30, skills: 30 };

const err = (msg) => Object.assign(new Error(msg), { status: 400 });
const nextId = (bank) => `L${1 + Math.max(0, ...(bank.lines || []).map((l) => Number(String(l.id).slice(1)) || 0))}`;

/**
 * What an approval is bound to: the exact text and place, and everything about each cited fact
 * that decides what may be said (claim, quote, job, kind, verb strength, numbers, tools, phrasings
 * ruled out, status). The checks are also re-run at every use (approvalProblem), so a later
 * exclusion or a fact you rejected voids a line that cites nothing, such as a skills line.
 */
export function lineHash(bank, line, now = new Date()) {
  const facts = citable(bank, now);
  const cited = (line.factIds || []).map((id) => {
    const f = facts.get(id);
    return f ? [id, f.claim, f.source?.quote || '', f.roleId || null, f.kind, f.verbCeiling, f.numbers || [], f.tools || [], f.forbid || [], f.status] : [id, 'missing'];
  });
  return crypto.createHash('sha256').update(JSON.stringify([line.kind, line.text, line.roleId || null, line.sectionId || null, line.requires || [], cited])).digest('hex').slice(0, 16);
}

// Seniority words a header line may use only when a job title you held uses them.
const SENIORITY = /\b(senior|sr\.?|lead|principal|staff|head|director|manager|chief|vp|vice president|architect)\b/i;

/** Items of a skills line: "Label: a, b (c), d" -> ["a", "b (c)", "d"]. */
const skillItems = (text) => String(text).replace(/^[^:]{1,40}:\s*/, '').split(/\s*(?:[,;|·•]|\s\/\s)\s*/).map((x) => x.trim()).filter(Boolean);
// Words a skills line may hold that are not tools.
const NOT_TOOLS = /^(english|spanish|french|german|mandarin|cantonese|portuguese|arabic|hindi|japanese|korean|vietnamese|tagalog|russian|italian|asl|sign language|bilingual.*|fluent.*|native.*)$/i;

/** Code checks for one line, as advice for the person approving it. */
export function checkLine(bank, line, now = new Date()) {
  const facts = citable(bank, now);
  const vocab = vocabFor(bank);
  const base = { excluded: excludedTools(bank), excludedPhrases: excludedPhrases(bank), vocab };
  const errors = [], flags = [];
  if (!LINE_KINDS.includes(line.kind)) return { ok: false, errors: [`unknown kind ${line.kind}`], flags };
  const text = String(line.text ?? '').trim();
  if (!text) return { ok: false, errors: ['the line is empty'], flags };
  const have = new Set([...usable(bank).values()].filter((f) => f.kind !== 'exclusion').flatMap((f) => [...(f.tools || []), ...namedTools(f, vocab)]));
  for (const t of [...have]) for (const b of vocab.broader[t] || []) have.add(b);
  const ex = excludedTools(bank);
  if (line.kind === 'bullet') {
    const roles = confirmedRoles(bank);
    const role = roles.find((r) => r.id === line.roleId);
    if (line.roleId !== PROJECTS && !role) errors.push(`role ${line.roleId} is not a confirmed role`);
    if (line.sectionId && !(role?.sections || []).some((x) => x.id === line.sectionId)) errors.push(`role ${line.roleId} has no section ${line.sectionId}`);
    // Every cited fact must be this job's (a general skill fact may support any job).
    for (const id of line.factIds || []) {
      const f = facts.get(id);
      if (!f || id === 'YEARS') continue;
      if (line.roleId === PROJECTS) { if (f.kind !== 'project' && f.roleId != null) errors.push(`${id} is not a project fact`); continue; }
      if (f.roleId !== line.roleId && !(f.roleId == null && f.kind === 'skill')) errors.push(`${id} belongs to ${f.roleId || 'no job'}, not ${line.roleId}`);
    }
    const r = checkBullet(line, facts, { ...base, maxWords: LIMITS.bullet });
    errors.push(...r.errors); flags.push(...r.flags);
  } else if (line.kind === 'summary') {
    const r = checkBullet(line, facts, { ...base, summary: true, maxWords: LIMITS.summary });
    errors.push(...r.errors); flags.push(...r.flags);
  } else if (line.kind === 'skills') {
    // Words of a method, against what the confirmed facts say (claim and quote), ignoring "and", "or" and "testing" alone.
    const said = [...usable(bank).values()].filter((f) => f.kind !== 'exclusion').map((f) => `${f.claim || ''} ${f.source?.quote || ''}`.toLowerCase());
    const statedMethod = (item) => {
      const ws = item.toLowerCase().replace(/^(?:and|or)\s+/, '').split(/[^a-z0-9]+/).filter((w) => w && !['and', 'or', 'the', 'a', 'of'].includes(w));
      if (!ws.length) return false;
      return said.some((t) => !/\b(?:no|not|never|without)\b/.test(t) && ws.every((w) => new RegExp(`\\b${w}\\b`).test(t)));
    };
    // An allowlist: every item must name a tool a confirmed fact names (or a broader name for one).
    for (const item of skillItems(text)) {
      const tools = findTools(item, vocab);
      if (!tools.length) {
        if (NOT_TOOLS.test(item)) continue;
        // A capitalised name the vocabulary doesn't know is a tool claim nothing backs; a plain skill phrase is a note.
        if (/(^|\s)[A-Z][A-Za-z0-9+#.]*[A-Z0-9+#]|^[A-Z][a-z]+[A-Z]|[A-Z][a-z]+\s[A-Z][a-z]+/.test(item) || /^[A-Z][a-z]+$/.test(item)) errors.push(`"${item}" is not a tool any confirmed fact names (add it to your tools with "tool", and to the fact with "facttool", if it is one)`);
        // A method your confirmed notes state in so many words ("regression testing") needs no second look.
        else if (!statedMethod(item)) flags.push(`"${item}" is not a tool: check a fact backs it`);
        continue;
      }
      for (const t of tools) {
        if (ex.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
        else if (!have.has(t.canon)) errors.push(`${t.surface} is not in any confirmed fact`);
      }
    }
    if (text.split(/\s+/).length > LIMITS.skills) errors.push(`more than ${LIMITS.skills} words`);
  } else if (line.kind === 'headline') {
    if (text.split(/\s+/).length > LIMITS.headline) errors.push(`more than ${LIMITS.headline} words`);
    for (const t of findTools(text, vocab)) {
      if (ex.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
      else if (!have.has(t.canon)) errors.push(`${t.surface} is not in any confirmed fact`);
    }
    const held = confirmedRoles(bank).map((r) => r.title).join(' ');
    const norm = (w) => w.toLowerCase().replace(/^sr\.?$/, 'senior');
    const heldWords = new Set(held.split(/[^A-Za-z.]+/).map(norm));
    for (const m of text.matchAll(new RegExp(SENIORITY.source, 'gi'))) {
      if (!heldWords.has(norm(m[0]))) flags.push(`"${m[0]}" is not in a job title you held: check the header doesn't claim a level you haven't had`);
    }
    const r = checkBullet({ text, factIds: [...facts.keys()].filter((id) => facts.get(id).kind !== 'exclusion') }, facts, { ...base, summary: true, maxWords: LIMITS.headline });
    for (const e of r.errors) {
      if (/exclu|rules out|uses "/.test(e)) errors.push(e);
      else if (/production|pipeline/.test(e)) flags.push(e);
    }
  }
  for (const id of line.requires || []) if (!(bank.lines || []).some((l) => l.id === id)) errors.push(`requires a line ${id} that doesn't exist`);
  return { ok: errors.length === 0, errors, flags };
}

// Wording that differs only in case, spacing or end punctuation is the same wording.
const norm = (t) => squash(t).replace(/^[-*•\s]+/, '').replace(/[^a-z0-9#+%]+/g, ' ').trim();

/**
 * Adds a proposed line (from the model, from you, or as a swap of another line). The same text for the
 * same place is never added twice, and a wording you rejected is never proposed again, anywhere.
 */
export function addLine(bank, { kind, text, factIds = [], roleId = null, sectionId = null, requires = [], origin = 'model', from = null }, now = new Date()) {
  if (typeof text !== 'string' || !text.trim()) throw err('a line needs text');
  if (!LINE_KINDS.includes(kind)) throw err(`unknown kind ${kind} (use ${LINE_KINDS.join(', ')})`);
  bank.lines ||= [];
  const rejected = bank.lines.find((l) => l.status === 'rejected' && norm(l.text) === norm(text));
  if (rejected) return { line: rejected, added: false };
  const same = bank.lines.find((l) => l.kind === kind && norm(l.text) === norm(text) && (l.roleId || null) === (roleId || null) && (l.sectionId || null) === (sectionId || null));
  if (same) return { line: same, added: false };
  // One punctuation style per page: sentences (bullets, summary) end with a period; a header or skills line has none.
  text = text.trim();
  if (origin === 'model') {
    if (kind === 'bullet' || kind === 'summary') { if (!/[.!?]["')\u201d\u2019]?$/.test(text)) text += '.'; }
    else if (!/\b(?:[A-Z][a-z]{0,3}|etc|[A-Za-z]\.[A-Za-z])\.$/.test(text)) text = text.replace(/\.$/, '');
  }
  const line = { id: nextId(bank), kind, text, factIds: [...new Set(factIds)], roleId, sectionId, requires, status: 'proposed', origin, from, approval: null };
  line.checks = checkLine(bank, line, now);
  bank.lines.push(line);
  return { line, added: true };
}

/**
 * Approves or rejects one line. Approving runs the checks again; a line with errors is approved only
 * with `force` (you are the final judge, but you see what code found first), and only those exact
 * errors are accepted: any new problem later voids the approval.
 */
export function setLineStatus(bank, id, status, { force = false, now = new Date() } = {}) {
  const line = (bank.lines || []).find((l) => l.id === id);
  if (!line) throw err(`no line ${id}`);
  if (!['approved', 'rejected', 'proposed'].includes(status)) throw err(`unknown status ${status}`);
  if (status === 'approved') {
    const c = checkLine(bank, line, now);
    line.checks = c;
    // Nothing you excluded goes on a page, forced or not.
    if (c.errors.some((e) => /excluded|exclusions rule out/.test(e))) throw err(`${id} names something you excluded: ${c.errors.find((e) => /exclu/.test(e))}`);
    if (!c.ok && !force) throw err(`${id} has problems: ${c.errors.join('; ')}: change the line, or the fact that rules it out, if it is true as written`);
    line.approval = { hash: lineHash(bank, line, now), at: now.toISOString(), accepted: c.errors };
  } else line.approval = null;
  line.status = status;
  return line;
}

/** Is this line approved, and still the line that was approved and still passing? Returns null or the reason it isn't. */
export function approvalProblem(bank, line, now = new Date()) {
  if (!line) return 'missing';
  if (line.status !== 'approved' || !line.approval) return `${line.id} is not approved`;
  const facts = citable(bank, now);
  for (const id of line.factIds || []) if (!facts.has(id)) return `${line.id} cites ${id}, which is no longer confirmed`;
  if (line.approval.hash !== lineHash(bank, line, now)) return `${line.id} changed since you approved it (its text, place, or a cited fact)`;
  const accepted = new Set(line.approval.accepted || []);
  const fresh = checkLine(bank, line, now).errors.filter((e) => !accepted.has(e));
  if (fresh.length) return `${line.id} no longer passes: ${fresh[0]}`;
  return null;
}

/** A swap (bank.swaps = [{ from, to }], approved by you) applied to a line makes a new line to approve. */
export function swapLine(bank, id, swapIndex, now = new Date()) {
  const line = (bank.lines || []).find((l) => l.id === id);
  const swap = (bank.swaps || [])[swapIndex];
  if (!line) throw err(`no line ${id}`);
  if (!swap) throw err(`no swap ${swapIndex}`);
  if (!line.text.includes(swap.from)) throw err(`${id} doesn't contain "${swap.from}"`);
  return addLine(bank, { ...line, text: line.text.split(swap.from).join(swap.to), origin: 'swap', from: id }, now);
}
