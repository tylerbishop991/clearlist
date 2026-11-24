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
import { checkBullet, findTools } from './checks.js';
import { usable, excludedTools, excludedPhrases, confirmedRoles, squash } from './facts.js';
import { citable, PROJECTS } from './compose.js';
import { vocabFor } from './vocab.js';

export const LINE_KINDS = ['headline', 'summary', 'bullet', 'skills'];
const LIMITS = { headline: 16, summary: 45, bullet: 30, skills: 30 };

const err = (msg) => Object.assign(new Error(msg), { status: 400 });
const nextId = (bank) => `L${1 + Math.max(0, ...(bank.lines || []).map((l) => Number(String(l.id).slice(1)) || 0))}`;

/** What an approval is bound to: the exact text and every cited fact's claim and quote. */
export function lineHash(bank, line, now = new Date()) {
  const facts = citable(bank, now);
  const cited = (line.factIds || []).map((id) => { const f = facts.get(id); return f ? `${id}|${f.claim}|${f.source?.quote || ''}` : `${id}|missing`; });
  return crypto.createHash('sha256').update(JSON.stringify([line.kind, line.text, line.roleId || null, line.sectionId || null, cited])).digest('hex').slice(0, 16);
}

/** Code checks for one line, as advice for the person approving it. */
export function checkLine(bank, line, now = new Date()) {
  const facts = citable(bank, now);
  const vocab = vocabFor(bank);
  const base = { excluded: excludedTools(bank), excludedPhrases: excludedPhrases(bank), vocab };
  const errors = [], flags = [];
  if (!LINE_KINDS.includes(line.kind)) return { ok: false, errors: [`unknown kind ${line.kind}`], flags };
  const text = String(line.text || '').trim();
  if (!text) return { ok: false, errors: ['the line is empty'], flags };
  if (line.kind === 'bullet') {
    const roles = new Set(confirmedRoles(bank).map((r) => r.id));
    if (line.roleId !== PROJECTS && !roles.has(line.roleId)) errors.push(`role ${line.roleId} is not a confirmed role`);
    const role = confirmedRoles(bank).find((r) => r.id === line.roleId);
    if (line.sectionId && !(role?.sections || []).some((s) => s.id === line.sectionId)) errors.push(`role ${line.roleId} has no section ${line.sectionId}`);
    const primary = facts.get((line.factIds || [])[0]);
    if (primary && line.roleId !== PROJECTS && primary.roleId !== line.roleId) errors.push(`${primary.id} belongs to ${primary.roleId || 'no job'}, not ${line.roleId}`);
    if (primary && line.roleId === PROJECTS && primary.kind !== 'project') errors.push(`${primary.id} is not a project fact`);
    const r = checkBullet(line, facts, { ...base, maxWords: LIMITS.bullet });
    errors.push(...r.errors); flags.push(...r.flags);
  } else if (line.kind === 'summary') {
    const r = checkBullet(line, facts, { ...base, summary: true, maxWords: LIMITS.summary });
    errors.push(...r.errors); flags.push(...r.flags);
  } else if (line.kind === 'skills') {
    // Every tool named must be one a confirmed fact names (or a broader name for one), never an excluded one.
    const have = new Set([...usable(bank).values()].filter((f) => f.kind !== 'exclusion').flatMap((f) => f.tools || []));
    for (const t of [...have]) for (const b of vocab.broader[t] || []) have.add(b);
    const ex = excludedTools(bank);
    for (const t of findTools(text, vocab)) {
      if (ex.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
      else if (!have.has(t.canon)) errors.push(`${t.surface} is not in any confirmed fact`);
    }
    if (text.split(/\s+/).length > LIMITS.skills) errors.push(`more than ${LIMITS.skills} words`);
  } else if (line.kind === 'headline') {
    if (text.split(/\s+/).length > LIMITS.headline) errors.push(`more than ${LIMITS.headline} words`);
    const ex = excludedTools(bank);
    for (const t of findTools(text, vocab)) if (ex.has(t.canon)) errors.push(`${t.surface} is excluded: you don't claim it`);
  }
  for (const id of line.requires || []) if (!(bank.lines || []).some((l) => l.id === id)) errors.push(`requires a line ${id} that doesn't exist`);
  return { ok: errors.length === 0, errors, flags };
}

/**
 * Adds a proposed line (from the model, from you, or as a swap of another line). The same text for the
 * same place is never added twice, and a wording you rejected is never proposed again.
 */
export function addLine(bank, { kind, text, factIds = [], roleId = null, sectionId = null, requires = [], origin = 'model', from = null }, now = new Date()) {
  bank.lines ||= [];
  const same = bank.lines.find((l) => l.kind === kind && squash(l.text) === squash(text) && (l.roleId || null) === (roleId || null) && (l.sectionId || null) === (sectionId || null));
  if (same) return { line: same, added: false };
  const line = { id: nextId(bank), kind, text: String(text).trim(), factIds: [...new Set(factIds)], roleId, sectionId, requires, status: 'proposed', origin, from, approval: null };
  line.checks = checkLine(bank, line, now);
  bank.lines.push(line);
  return { line, added: true };
}

/**
 * Approves or rejects lines by id. Approving runs the checks again; a line with errors is approved
 * only with `force` (you are the final judge, but you see what code found first).
 */
export function setLineStatus(bank, id, status, { force = false, now = new Date() } = {}) {
  const line = (bank.lines || []).find((l) => l.id === id);
  if (!line) throw err(`no line ${id}`);
  if (!['approved', 'rejected', 'proposed'].includes(status)) throw err(`unknown status ${status}`);
  if (status === 'approved') {
    const c = checkLine(bank, line, now);
    line.checks = c;
    if (!c.ok && !force) throw err(`${id} has problems: ${c.errors.join('; ')} (approve with --force if it is true as written)`);
    line.approval = { hash: lineHash(bank, line, now), at: now.toISOString() };
  } else line.approval = null;
  line.status = status;
  return line;
}

/** Is this line approved, and still the line that was approved? Returns null or the reason it isn't. */
export function approvalProblem(bank, line, now = new Date()) {
  if (!line) return 'missing';
  if (line.status !== 'approved' || !line.approval) return `${line.id} is not approved`;
  if (line.approval.hash !== lineHash(bank, line, now)) return `${line.id} changed since you approved it (its text or a cited fact)`;
  const facts = citable(bank, now);
  for (const id of line.factIds || []) if (!facts.has(id)) return `${line.id} cites ${id}, which is no longer confirmed`;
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
