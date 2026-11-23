// The résumé agent: a fixed sequence of narrow steps. Each model step loads only its own skill and
// answers in a fixed JSON shape; code does everything a model shouldn't (titles, dates, checks).
//
//   plan (model)  ->  write (model)  ->  checks (code)  ->  repair once (model)  ->  fall back
//   ->  audit (model; sees only each line and its cited facts)  ->  repair once  ->  re-audit  ->  fall back
//
// `llm.call(step, { skill, bank, user, schema, effort })` returns { value, usage }; see claude.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBullet, checkKeywords, downgradeVerb } from './checks.js';
import { citable, compose, pageText, toMarkdown, PROJECTS } from './compose.js';
import { excludedTools, confirmedRoles, shapeProblems, conflicts, squash, excludedPhrases } from './facts.js';

const SKILL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');
export const skill = (name) => fs.readFileSync(path.join(SKILL_DIR, `${name}.md`), 'utf8');

const str = { type: 'string' };
const ids = { type: 'array', items: str };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const PLAN_SCHEMA = obj({
  frameId: { anyOf: [str, { type: 'null' }] },
  summaryFactIds: ids,
  roles: { type: 'array', items: obj({ roleId: str, bullets: { type: 'array', items: obj({ factIds: ids, angle: str }) } }) },
  skillsOrder: ids,
  keywords: { type: 'array', items: obj({ term: str, mustHave: { type: 'boolean' }, factId: { anyOf: [str, { type: 'null' }] } }) },
  gaps: { type: 'array', items: obj({ requirement: str, angle: str }) },
});
const LINE = obj({ id: str, roleId: { anyOf: [str, { type: 'null' }] }, text: str, factIds: ids });
export const WRITE_SCHEMA = obj({ lines: { type: 'array', items: LINE } });
export const AUDIT_SCHEMA = obj({ claims: { type: 'array', items: obj({ id: str, verdict: { type: 'string', enum: ['supported', 'overstated', 'unsupported'] }, quote: str, reason: str }) } });

const MAX_BULLETS = 9;
// What the auditor gets in place of the bank: nothing about the candidate beyond each line's cited facts.
const AUDIT_CONTEXT = 'You audit résumé lines. Each line comes with the only facts you may judge it against.';

const factOrder = (a, b) => (Number(a.id.slice(1)) || 0) - (Number(b.id.slice(1)) || 0) || a.id.localeCompare(b.id);

/** What the planner and writer see of the bank: confirmed facts and roles, frames, translations. Stable order, so it caches. */
export function bankContext(bank, facts) {
  const f = [...facts.values()].sort(factOrder)
    .map(({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants }) => ({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants }));
  const roles = confirmedRoles(bank).map(({ id, employer, title, start, end, kind }) => ({ id, employer, title, start, end, kind }));
  return `CANDIDATE FACT BANK (the only things that may be claimed). Bullets go under a job's roleId (only that job's facts) or under "${PROJECTS}" (only project facts). YEARS may be used in the summary only.\n${JSON.stringify({ roles, frames: bank.frames || [], translations: bank.translations || [], facts: f })}`;
}

/**
 * Keeps only what the plan may do: a job's bullets use that job's work facts, "projects" bullets
 * use project facts, the summary any non-exclusion fact (or YEARS); each main fact once; 9 bullets
 * at most; frames, keywords and roles that exist. Duplicate role entries are merged.
 */
export function cleanPlan(plan, bank, facts) {
  const jobs = new Set(confirmedRoles(bank).filter((r) => r.kind !== 'education').map((r) => r.id));
  const fitsRole = (f, roleId) => (roleId === PROJECTS ? f.kind === 'project' : f.roleId === roleId && ['work', 'skill'].includes(f.kind));
  const usedPrimary = new Set();
  let left = MAX_BULLETS;
  const merged = new Map();
  for (const r of plan.roles || []) {
    if (!jobs.has(r.roleId) && r.roleId !== PROJECTS) continue;
    if (!merged.has(r.roleId)) merged.set(r.roleId, []);
    for (const b of r.bullets || []) {
      const factIds = [...new Set(b.factIds || [])].filter((x) => x !== 'YEARS' && facts.has(x) && fitsRole(facts.get(x), r.roleId));
      if (!factIds.length || usedPrimary.has(factIds[0]) || left <= 0) continue;
      usedPrimary.add(factIds[0]);
      left--;
      merged.get(r.roleId).push({ factIds: factIds.slice(0, 2), angle: b.angle || '' });
    }
  }
  return {
    frameId: (bank.frames || []).some((f) => f.id === plan.frameId) ? plan.frameId : null,
    summaryFactIds: [...new Set(plan.summaryFactIds || [])].filter((x) => facts.has(x) && facts.get(x).kind !== 'exclusion').slice(0, 3),
    roles: [...merged].map(([roleId, bullets]) => ({ roleId, bullets })).filter((r) => r.bullets.length),
    skillsOrder: plan.skillsOrder || [],
    keywords: (plan.keywords || []).map((k) => ({ ...k, factId: k.factId && facts.has(k.factId) && facts.get(k.factId).kind !== 'exclusion' ? k.factId : null })),
    gaps: plan.gaps || [],
  };
}

const failing = (checked) => checked.filter((c) => !c.result.ok);

/** Does the auditor's quote really come from one of the line's facts? At least three words, or each "..." piece. */
export function quoteFound(quote, facts) {
  const norm = (s) => ` ${squash(s).replace(/[^a-z0-9#+%]+/g, ' ').trim()} `;
  const pieces = String(quote || '').split(/\.\.\.|…/).map(norm).filter((p) => p.trim());
  const count = (p) => p.trim().split(' ').length;
  if (!pieces.length || pieces.reduce((n, p) => n + count(p), 0) < 3) return false;
  // Whole words only, and with "..." every piece needs two words: "a ... e ... t" is not a quote.
  if (pieces.length > 1 && pieces.some((p) => count(p) < 2)) return false;
  const texts = facts.map((f) => norm(`${f.claim} ${f.source?.quote || ''}`));
  return pieces.every((p) => texts.some((t) => t.includes(p)));
}

/**
 * Runs the agent for one job ({ title, company, text }). Returns the page, its markdown, a per-line
 * report (facts, checks, audit verdict, what was repaired or fell back), keyword results, gaps and usage.
 */
export async function tailor({ job, bank, llm, now = new Date(), onStep = () => {} }) {
  const problems = [...shapeProblems(bank), ...conflicts(bank).map((c) => c.problem)];
  if (problems.length) throw Object.assign(new Error(`settle the fact bank first: ${problems[0]}`), { status: 400 });
  const facts = citable(bank, now);
  if (facts.size <= 1) throw Object.assign(new Error('no confirmed facts yet: confirm your facts before tailoring'), { status: 400 });
  const excluded = excludedTools(bank);
  const banned = excludedPhrases(bank);
  // A wording the auditor rejected once stays rejected for that line, whatever a later ask says.
  const rejected = new Map();
  const context = bankContext(bank, facts);
  const usage = [];
  const ask = async (step, sk, user, schema, bankText = context) => { onStep(step); const r = await llm.call(step, { skill: skill(sk), bank: bankText, user, schema, effort: 'high' }); usage.push({ step, ...r.usage }); return r.value; };
  const posting = `JOB POSTING\nTitle: ${job.title || ''}\nCompany: ${job.company || ''}\n\n${job.text || ''}`;

  // 1. Plan.
  const plan = cleanPlan(await ask('plan', 'planner', posting, PLAN_SCHEMA), bank, facts);
  const gapTerms = plan.keywords.filter((k) => k.factId == null).map((k) => k.term);

  // 2. Write. Slot ids are unique; the plan decides each line's facts and its main fact.
  const slots = [
    ...(plan.summaryFactIds.length ? [{ id: 'S1', roleId: null, factIds: plan.summaryFactIds, angle: 'summary' }] : []),
    ...plan.roles.flatMap((r) => r.bullets.map((b, i) => ({ id: `${r.roleId}#${i + 1}`, roleId: r.roleId, factIds: b.factIds, angle: b.angle }))),
  ];
  const writeUser = `${posting}\n\nPLAN (write one line per slot; keep each slot's id, roleId and fact ids; S1 is the summary)\n${JSON.stringify({ slots, keywords: plan.keywords })}`;
  const written = await ask('write', 'writer', writeUser, WRITE_SCHEMA);
  const bySlot = new Map((written.lines || []).map((l) => [l.id, l]));
  let lines = slots.map((s) => {
    const w = bySlot.get(s.id);
    // The writer may drop a supporting fact, never the main one, never add one; the plan's order stands.
    const keep = s.factIds.filter((x, i) => i === 0 || (w?.factIds || []).includes(x));
    return { id: s.id, roleId: s.roleId, primaryId: s.factIds[0], text: String(w?.text || ''), factIds: keep, history: [] };
  });
  const isSummary = (l) => l.id === 'S1';
  const check = (l) => checkBullet(l, facts, { excluded, excludedPhrases: banned, summary: isSummary(l), maxWords: isSummary(l) ? 60 : 25, primaryId: l.primaryId, gapTerms });
  // A too-strong opening verb is lowered by code when a clean swap exists (after every rewrite).
  const lower = (ls) => { for (const l of ls) {
    if (isSummary(l) || !l.text) continue;
    const lowered = downgradeVerb(l.text, facts.get(l.primaryId)?.verbCeiling ?? 1);
    if (lowered !== l.text && check({ ...l, text: lowered }).ok) { l.history.push({ step: 'verb lowered', from: l.text }); l.text = lowered; }
  } };
  lower(lines);

  const repair = async (bad, step, reasons) => {
    if (!bad.length) return;
    const user = `${posting}\n\nREPAIR these lines. Each failed for the reasons given. Rewrite only these lines so every claim is supported by its cited facts; keep id, roleId and factIds.\n${JSON.stringify(bad.map((l) => ({ id: l.id, roleId: l.roleId, text: l.text, factIds: l.factIds, failed: reasons(l) })))}`;
    const fixed = new Map(((await ask(step, 'writer', user, WRITE_SCHEMA)).lines || []).map((x) => [x.id, x]));
    for (const l of bad) {
      const f = fixed.get(l.id);
      if (f?.text && f.text !== l.text) { l.history.push({ step, from: l.text }); l.text = f.text; }
    }
    lower(bad);
  };
  const fallBack = (l, why) => {
    const primary = facts.get(l.primaryId);
    const approved = (primary?.variants || []).find((v) => check({ ...l, text: v }).ok && !rejected.get(l.id)?.has(squash(v)));
    l.history.push({ step: approved ? 'fell back to approved wording' : 'removed', from: l.text, why });
    l.text = approved || '';
    return Boolean(approved);
  };

  // 3. Code checks, one repair, then the approved wording.
  await repair(failing(lines.map((l) => ({ l, result: check(l) }))).map((c) => c.l), 'repair-checks', (l) => check(l).errors);
  for (const c of failing(lines.map((l) => ({ l, result: check(l) })))) fallBack(c.l, c.result.errors);
  lines = lines.filter((l) => l.text);

  // 4. Audit: each line, its cited facts and the code's flags only; never the posting or the rest of the bank.
  const auditUser = (ls) => `RÉSUMÉ LINES WITH THEIR CITED FACTS\n${JSON.stringify(ls.map((l) => ({ id: l.id, text: l.text, notes: check(l).flags,
    facts: l.factIds.map((x) => ({ id: x, claim: facts.get(x).claim, quote: facts.get(x).source?.quote || '' })) })))}`;
  const audit = new Map();
  const wasRejected = (l) => rejected.get(l.id)?.has(squash(l.text));
  const supported = (l) => { const v = audit.get(l.id); return v?.verdict === 'supported' && quoteFound(v.quote, l.factIds.map((x) => facts.get(x))) && !wasRejected(l); };
  const verdicts = async (ls) => {
    if (!ls.length) return;
    const said = new Map(((await ask('audit', 'auditor', auditUser(ls), AUDIT_SCHEMA, AUDIT_CONTEXT)).claims || []).map((c) => [c.id, c]));
    for (const l of ls) {
      // A line the auditor skipped has no verdict: it must not keep an earlier one.
      audit.set(l.id, said.get(l.id) || { id: l.id, verdict: 'unsupported', quote: '', reason: 'the auditor gave no verdict' });
      if (!supported(l)) { if (!rejected.has(l.id)) rejected.set(l.id, new Set()); rejected.get(l.id).add(squash(l.text)); }
    }
  };
  await verdicts(lines);
  const flagged = lines.filter((l) => !supported(l));
  if (flagged.length) {
    await repair(flagged, 'repair-audit', (l) => [audit.get(l.id)?.reason || 'the auditor gave no supported verdict with a quote from the facts'].concat(check(l).errors));
    // Only a changed wording that passes the code checks is worth asking about again.
    await verdicts(flagged.filter((l) => check(l).ok && !wasRejected(l)));
    const fellBack = [];
    for (const l of flagged) if (!check(l).ok || !supported(l)) { if (fallBack(l, [audit.get(l.id)?.reason || 'still not supported'])) fellBack.push(l); }
    // An approved wording is audited too; what still isn't supported is removed.
    await verdicts(fellBack);
    for (const l of fellBack) if (!supported(l)) { l.history.push({ step: 'removed', from: l.text, why: [audit.get(l.id)?.reason || 'not supported'] }); l.text = ''; }
    lines = lines.filter((l) => l.text);
  }

  // 5. Assemble the page; check keywords against it.
  const model = compose(bank, plan, { summary: lines.filter(isSummary), bullets: lines.filter((l) => !isSummary(l)) }, now);
  const keywords = checkKeywords(pageText(model), plan.keywords);
  const removed = slots.filter((s) => !lines.some((l) => l.id === s.id)).map((s) => s.id);
  return {
    model, markdown: toMarkdown(model), plan,
    report: lines.map((l) => ({ id: l.id, text: l.text, factIds: l.factIds, checks: check(l), audit: audit.get(l.id) || null, history: l.history })),
    removed, keywords, gaps: plan.gaps, usage,
  };
}
