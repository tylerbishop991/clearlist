import { AGENTS } from '../agents/index.js';
// Tailor for this job: a small, fast model (Haiku) re-ranks a final résumé for one posting. It never
// writes: it may only put the page's approved bullets in a different order and swap a bullet or a
// summary sentence for another line you approved for the same job and section. Code checks every id,
// keeps the page the same length or shorter, and builds the page from your approved text.

import { trackPage } from '../resume/tracks.js';
import { approvalProblem } from '../resume/lines.js';
import { pageText } from '../resume/compose.js';
import { estimateLines, PAGE_LINES } from './build.js';
import { findTools } from '../resume/checks.js';
import { vocabFor } from '../resume/vocab.js';

export const TAILOR_MODEL = AGENTS.tailor.model;

// Its prompt lives with the other agents (server/agents/tailor/AGENT.md).
export const tailorPrompt = () => AGENTS.tailor.prompt();

export const TAILOR_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'array', items: { type: 'string' } },
    bullets: { type: 'array', items: { type: 'string' } },
    changes: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'bullets', 'changes'],
  additionalProperties: false,
};

const byId = (bank) => new Map((bank.lines || []).map((l) => [l.id, l]));
const slot = (l) => `${l.roleId || ''}/${l.sectionId || ''}`;
// The model sometimes answers "L8 [QA Analyst…]: Investigated…": the id is the leading token.
const idOf = (x) => String(x).match(/^\s*[-*•]?\s*(L\d+)\b/i)?.[1]?.toUpperCase() ?? String(x).trim();

// Two lines that say the same thing. Measured on real pages: a bullet and its longer edited copy share
// 93% of the shorter one's words; different bullets of the same job share under 30%. Only lines of the
// same kind are compared (a summary naturally echoes the bullets). A short line (under six content
// words) counts as a copy only when every one of its words is in the other line.
const SAME_WORDS = 0.7;
const MIN_WORDS = 6;
const STOP = new Set(['and', 'the', 'with', 'for', 'from', 'into', 'across', 'using', 'that', 'this', 'their', 'other', 'about', 'after', 'over']);
const wordSet = (t) => new Set((String(t).toLowerCase().match(/[a-z0-9#+]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w)));
function overlap(a, b) {
  const A = wordSet(a), B = wordSet(b);
  const small = Math.min(A.size, B.size);
  if (small < 3) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n += 1;
  if (small < MIN_WORDS) return n === small ? 1 : 0;
  return n / small;
}
// Two summary sentences naming three or more of the same tools read as one sentence said twice.
const SAME_TOOLS = 3;
// The exact test: two lines of the same kind make the same claim when every fact one cites is cited by
// the other (a line and its rewording for another version). On a real bank this finds every duplicate
// pair and none on any page you approved. YEARS is a shared stand-in, not a claim.
const claims = (l) => (l?.factIds || []).filter((f) => f !== 'YEARS');
export function sameClaim(x, y) {
  if (!x || !y || x.kind !== y.kind) return false;
  const a = claims(x), c = claims(y);
  const within = (p, q) => p.length > 0 && p.every((f) => q.includes(f));
  return within(a, c) || within(c, a);
}
/** Why the new layout repeats itself (in a pair that wasn't already on the approved page), or null. */
function repeats(bank, t, s, b) {
  const lines = byId(bank);
  const was = new Set([...t.summaryIds || [], ...t.bulletIds || []]);
  const vocab = vocabFor(bank);
  const fresh = (x, y) => !was.has(x) || !was.has(y);
  const find = (ids, test) => { for (const [i, x] of ids.entries()) for (const y of ids.slice(i + 1)) if (fresh(x, y) && test(lines.get(x), lines.get(y))) return [x, y]; return null; };
  const twin = find([...s, ...b], sameClaim);
  if (twin) return `${twin[0]} and ${twin[1]} make the same claim (one rewords the other)`;
  // A net for lines without fact links: near-identical wording.
  const copy = find(s, (x, y) => overlap(x?.text, y?.text) >= SAME_WORDS) || find(b, (x, y) => overlap(x?.text, y?.text) >= SAME_WORDS);
  if (copy) return `${copy[0]} and ${copy[1]} say nearly the same words`;
  const tools = (txt) => new Set(findTools(txt || '', vocab).map((m) => m.canon.toLowerCase()));
  const sameTools = (x, y) => { const X = tools(x?.text); return [...tools(y?.text)].filter((w) => X.has(w)).length >= SAME_TOOLS; };
  // Tool-sharing summary pairs you approved are your style; the plan may not add more of them.
  const count = (ids) => ids.reduce((n, x, i) => n + ids.slice(i + 1).filter((y) => sameTools(lines.get(x), lines.get(y))).length, 0);
  return count(s) > count(t.summaryIds || []) ? 'two summary sentences list the same three tools' : null;
}

/** What the model sees: the page's lines and the other approved lines it may swap in, by id. */
export function tailorInput(bank, trackId, now = new Date()) {
  const t = (bank.tracks || []).find((x) => x.id === trackId);
  if (!t) throw Object.assign(new Error('no such résumé'), { status: 404 });
  const lines = byId(bank);
  const pick = (ids) => (ids || []).map((id) => lines.get(id)).filter(Boolean);
  const summary = pick(t.summaryIds), bullets = pick(t.bulletIds);
  const slots = new Set(bullets.map(slot));
  const onPage = new Set([...t.summaryIds || [], ...t.bulletIds || []]);
  // Only lines that are approved and still pass today (no fact since rejected, no edit since approval).
  const approved = (l) => l.status === 'approved' && !onPage.has(l.id) && !approvalProblem(bank, l, now);
  // A rewording of a page bullet that sits under another job or section can never be used: swapping it
  // for its twin changes that section's count, and adding it beside the twin repeats the claim.
  const strandedTwin = (l) => bullets.some((x) => sameClaim(x, l) && slot(x) !== slot(l));
  const poolBullets = (bank.lines || []).filter((l) => l.kind === 'bullet' && approved(l) && slots.has(slot(l)) && !strandedTwin(l));
  // A summary line may only draw on jobs this page shows (or on no job, like years or skills).
  const roles = new Set(bullets.map((l) => l.roleId).filter(Boolean));
  const factRole = new Map((bank.facts || []).map((f) => [f.id, f.roleId || null]));
  const scoped = (l) => (l.factIds || []).every((id) => id === 'YEARS' || !factRole.get(id) || roles.has(factRole.get(id)));
  const poolSummary = (bank.lines || []).filter((l) => l.kind === 'summary' && approved(l) && scoped(l));
  const roleName = (l) => { const r = (bank.roles || []).find((x) => x.id === l.roleId); const s = r?.sections?.find((x) => x.id === l.sectionId); return `${r ? `${r.title}, ${r.employer}` : l.roleId}${s ? ` / ${s.label}` : ''}`; };
  return { t, summary, bullets, poolBullets, poolSummary, roleName };
}

/** The user message for the model. */
export function tailorAsk(input, job) {
  const { summary, bullets, poolBullets, poolSummary, roleName } = input;
  // A pool line that rewords one on the page is marked, so the model swaps it rather than adding it.
  const onPage = [...summary, ...bullets];
  const twin = (l) => { const p = onPage.find((x) => sameClaim(x, l)); return p ? ` (same claim as ${p.id}: only as a swap for it)` : ''; };
  const row = (l) => `- ${l.id} [${roleName(l)}]: ${l.text}${poolBullets.includes(l) ? twin(l) : ''}`;
  const posting = String(job.description || '').replace(/\s+\n/g, '\n').slice(0, 7000);
  return [`Job posting: ${job.title || ''}${job.company ? ` at ${job.company}` : ''}`, '---', posting, '---', '',
    'Summary sentences on the page now, in order:', ...summary.map((l) => `- ${l.id}: ${l.text}`),
    poolSummary.length ? 'Other approved summary lines you may swap in:' : 'No other approved summary lines.', ...poolSummary.map((l) => `- ${l.id}: ${l.text}${twin(l)}`), '',
    'Bullets on the page now, in order:', ...bullets.map(row),
    poolBullets.length ? 'Other approved bullets you may swap in (same job and section only):' : 'No other approved bullets.', ...poolBullets.map(row)].join('\n');
}

/**
 * Checks the model's plan against the page and turns it into a new track layout. Anything that breaks a
 * rule (an unknown id, a line from another job or section, a different count, a longer page) is refused
 * and the page stays as it was. Returns { summaryIds, bulletIds, changes, moved, swapped } or null.
 */
export function applyPlan(bank, input, plan, now = new Date()) {
  return checkPlan(bank, input, plan, now).plan || null;
}

/** The same check, with the reason a plan was refused: { plan } | { why } | { unchanged: true }. */
export function checkPlan(bank, input, plan, now = new Date()) {
  const { t, summary, bullets, poolBullets, poolSummary } = input;
  const lines = byId(bank);
  const allowedB = new Set([...bullets, ...poolBullets].map((l) => l.id));
  const allowedS = new Set([...summary, ...poolSummary].map((l) => l.id));
  const b = Array.isArray(plan?.bullets) ? plan.bullets.map(idOf) : [];
  let s = Array.isArray(plan?.summary) ? plan.summary.map(idOf) : [];
  const unknown = [...b.filter((id) => !allowedB.has(id)), ...s.filter((id) => !allowedS.has(id))];
  if (unknown.length) return { why: `${unknown.slice(0, 3).map((id) => String(id).slice(0, 20)).join(', ')} ${unknown.length > 1 ? 'are' : 'is'} not one of the lines allowed there` };
  if (b.length !== bullets.length || s.length !== summary.length) return { why: `the page needs exactly ${bullets.length} bullets and ${summary.length} summary sentences` };
  if (new Set(b).size !== b.length || new Set(s).size !== s.length) return { why: 'a line is listed twice' };
  // Same number of bullets in every job and section.
  const count = (ids) => { const m = new Map(); for (const id of ids) { const k = slot(lines.get(id)); m.set(k, (m.get(k) || 0) + 1); } return [...m].sort().join(';'); };
  if (count(b) !== count(bullets.map((l) => l.id))) {
    // Name the place and the numbers, so a retry knows exactly what to put back.
    const tally = (ids) => { const m = new Map(); for (const id of ids) { const l = lines.get(id); m.set(slot(l), { l, n: (m.get(slot(l))?.n || 0) + 1 }); } return m; };
    const want = tally(bullets.map((l) => l.id)), got = tally(b);
    const off = [...new Set([...want.keys(), ...got.keys()])].find((k) => want.get(k)?.n !== got.get(k)?.n);
    const where = input.roleName((want.get(off) || got.get(off)).l);
    return { why: `"${where}" must keep exactly ${want.get(off)?.n || 0} bullets (your answer has ${got.get(off)?.n || 0}); a line can only swap for one under the same job and section` };
  }
  // The opening summary sentence says who you are: it stays first (a swapped-in opener can have no subject).
  // A plan that moves it keeps your approved summary as it is, and its bullet order still counts.
  let notes = Array.isArray(plan?.changes) ? plan.changes : [];
  if (summary.length && s[0] !== summary[0].id) {
    s = summary.map((l) => l.id);
    // Keep only notes about bullets on the page: any other note may describe the summary change not made.
    const onPage = new Set(b);
    notes = notes.filter((c) => { const ids = String(c).match(/\bL\d+\b/g) || []; return ids.length && ids.every((id) => onPage.has(id)) && !/summary|opening|opener/i.test(String(c)); });
  }
  const twice = repeats(bank, t, s, b);
  if (twice) return { why: twice };
  const copy = { ...bank, tracks: (bank.tracks || []).map((x) => (x.id === t.id ? { ...x, summaryIds: s, bulletIds: b } : x)) };
  let before, after, check;
  try { before = trackPage(bank, t.id, { preview: true, now }).model; check = trackPage(copy, t.id, { preview: true, now }); after = check.model; } catch (err) { return { why: `the page could not be built (${String(err.message).slice(0, 120)})` }; }
  // The new layout must pass every page rule (no voided line, no broken "only true next to" pair, no draft text).
  if ((check.problems || []).length || /\[DRAFT /.test(pageText(after))) return { why: `the page breaks a rule: ${String((check.problems || [])[0] || 'a draft line').slice(0, 160)}` };
  if (estimateLines(after) > Math.max(PAGE_LINES, estimateLines(before))) return { why: 'the page would run longer than it is now' }; // never runs over a page it fit on
  const was = new Set([...t.summaryIds || [], ...t.bulletIds || []]);
  const swapped = [...s, ...b].filter((id) => !was.has(id)).map((id) => lines.get(id).text);
  // Summary sentences that changed place count as moves too.
  const moved = b.filter((id, i) => was.has(id) && (t.bulletIds || [])[i] !== id).length + s.filter((id, i) => was.has(id) && (t.summaryIds || [])[i] !== id).length;
  if (!moved && !swapped.length) return { unchanged: true }; // nothing changed: the approved page as it is
  return { plan: { summaryIds: s, bulletIds: b, model: after, changes: notes.map((c) => String(c).slice(0, 240)).slice(0, 12), moved, swapped } };
}

/** Run it: one Haiku call, then the checks above. Throws only on setup or call errors. */
export async function tailorForJob({ bank, trackId, job, llm, now = new Date() }) {
  const input = tailorInput(bank, trackId, now);
  const ask = tailorAsk(input, job);
  const call = (user) => llm.call('tailor', { skill: tailorPrompt(), bank: 'You are re-ranking an approved résumé for one job. The page and the posting are in the message below.', user, schema: TAILOR_SCHEMA, effort: AGENTS.tailor.effort, maxTokens: 2000, timeoutMs: 90 * 1000 });
  let { value, usage } = await call(ask);
  let out = checkPlan(bank, input, value, now);
  // A refused plan gets one more try, told exactly what broke; the code checks the second answer the same way.
  let tries = 1;
  if (out.why) {
    tries = 2;
    ({ value, usage } = await call(`${ask}\n\nYour previous answer was refused because ${out.why}. Answer again with the same rules.`));
    out = checkPlan(bank, input, value, now);
  }
  // No plan because it broke a rule is not the same as "the page already fits": say which.
  return { plan: out.plan || null, usage, kept: !out.plan, refused: Boolean(out.why), why: out.why || null, tries };
}
