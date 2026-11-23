// The résumé agent: a fixed sequence of narrow steps. Each model step loads only its own skill and
// answers in a fixed JSON shape; code does everything a model shouldn't (titles, dates, checks).
//
//   plan (model)  ->  write (model)  ->  checks (code)  ->  repair once (model)  ->  fall back
//   ->  audit (model, never sees the posting)  ->  repair once  ->  fall back  ->  keywords (code)
//
// `llm.call(step, { skill, bank, user, schema, effort })` returns { value, usage }; see claude.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBullet, checkKeywords, downgradeVerb } from './checks.js';
import { citable, compose, pageText, toMarkdown } from './compose.js';
import { excludedTools } from './facts.js';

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

/** What the model steps see of the bank: confirmed facts and the approved frames and translations. Stable order, so it caches. */
export function bankContext(bank, facts) {
  const f = [...facts.values()].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)) || a.id.localeCompare(b.id))
    .map(({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants }) => ({ id, kind, roleId, claim, verbCeiling, numbers, tools, forbid, variants }));
  const roles = (bank.roles || []).map(({ id, employer, title, start, end, kind }) => ({ id, employer, title, start, end, kind }));
  return `CANDIDATE FACT BANK (the only things that may be claimed)\n${JSON.stringify({ roles, frames: bank.frames || [], translations: bank.translations || [], facts: f })}`;
}

/** Drops anything in a plan that points at facts, roles or frames that don't exist, and enforces the bullet budget. */
export function cleanPlan(plan, bank, facts) {
  const roles = new Set((bank.roles || []).map((r) => r.id));
  const real = (xs) => (xs || []).filter((x) => facts.has(x) && facts.get(x).kind !== 'exclusion');
  let left = MAX_BULLETS;
  return {
    frameId: (bank.frames || []).some((f) => f.id === plan.frameId) ? plan.frameId : null,
    summaryFactIds: real(plan.summaryFactIds).slice(0, 3),
    roles: (plan.roles || []).filter((r) => roles.has(r.roleId)).map((r) => ({ roleId: r.roleId,
      bullets: (r.bullets || []).map((b) => ({ ...b, factIds: real(b.factIds) })).filter((b) => b.factIds.length).filter(() => left-- > 0) })),
    skillsOrder: plan.skillsOrder || [],
    keywords: (plan.keywords || []).map((k) => ({ ...k, factId: k.factId && facts.has(k.factId) ? k.factId : null })),
    gaps: plan.gaps || [],
  };
}

const failing = (checked) => checked.filter((c) => !c.result.ok);

/**
 * Runs the agent for one job ({ title, company, text }). Returns the page, its markdown, a per-line
 * report (facts, checks, audit verdict, what was repaired or fell back), the gaps, and usage.
 */
export async function tailor({ job, bank, llm, now = new Date(), onStep = () => {} }) {
  const facts = citable(bank, now);
  if (facts.size <= 1) throw Object.assign(new Error('no confirmed facts yet: confirm your facts before tailoring'), { status: 400 });
  const excluded = excludedTools(bank);
  const context = bankContext(bank, facts);
  const usage = [];
  const ask = async (step, sk, user, schema, effort) => { onStep(step); const r = await llm.call(step, { skill: skill(sk), bank: context, user, schema, effort }); usage.push({ step, ...r.usage }); return r.value; };
  const posting = `JOB POSTING\nTitle: ${job.title || ''}\nCompany: ${job.company || ''}\n\n${job.text || ''}`;

  // 1. Plan.
  const plan = cleanPlan(await ask('plan', 'planner', posting, PLAN_SCHEMA, 'high'), bank, facts);

  // 2. Write.
  const slots = [
    ...(plan.summaryFactIds.length ? [{ id: 'S1', roleId: null, factIds: plan.summaryFactIds, angle: 'summary' }] : []),
    ...plan.roles.flatMap((r) => r.bullets.map((b, i) => ({ id: `${r.roleId}#${i + 1}`, roleId: r.roleId, factIds: b.factIds, angle: b.angle }))),
  ];
  const writeUser = `${posting}\n\nPLAN (write one line per slot; keep each slot's id, roleId and fact ids; S1 is the summary)\n${JSON.stringify({ slots, keywords: plan.keywords })}`;
  const written = await ask('write', 'writer', writeUser, WRITE_SCHEMA, 'high');
  const bySlot = new Map((written.lines || []).map((l) => [l.id, l]));
  let lines = slots.map((s) => {
    const w = bySlot.get(s.id);
    // The plan decides which facts a line may rest on; the writer may drop some, never add new ones.
    const factIds = (w?.factIds || []).filter((x) => s.factIds.includes(x));
    return { id: s.id, roleId: s.roleId, text: w?.text || '', factIds: factIds.length ? factIds : s.factIds, history: [] };
  });

  const check = (l) => checkBullet(l, facts, { excluded, summary: l.id === 'S1', maxWords: l.id === 'S1' ? 60 : 25 });
  // A too-strong opening verb is lowered by code before anything else.
  for (const l of lines) {
    if (l.id === 'S1') continue;
    const ceiling = facts.get(l.factIds[0])?.verbCeiling ?? 1;
    const lowered = downgradeVerb(l.text, ceiling);
    if (lowered !== l.text) { l.history.push({ step: 'verb lowered', from: l.text }); l.text = lowered; }
  }

  const repair = async (bad, step, reasons) => {
    if (!bad.length) return;
    const user = `${posting}\n\nREPAIR these lines. Each failed for the reasons given. Rewrite only these lines so every claim is supported by its cited facts; keep id, roleId and factIds.\n${JSON.stringify(bad.map((l) => ({ id: l.id, roleId: l.roleId, text: l.text, factIds: l.factIds, failed: reasons(l) })))}`;
    const fixed = new Map(((await ask(step, 'writer', user, WRITE_SCHEMA, 'high')).lines || []).map((x) => [x.id, x]));
    for (const l of bad) {
      const f = fixed.get(l.id);
      if (f?.text && f.text !== l.text) { l.history.push({ step, from: l.text }); l.text = f.text; }
    }
  };
  const fallBack = (l, why) => {
    const primary = facts.get(l.factIds[0]);
    const approved = (primary?.variants || []).find((v) => check({ ...l, text: v }).ok);
    l.history.push({ step: approved ? 'fell back to approved wording' : 'removed', from: l.text, why });
    l.text = approved || '';
  };

  // 3. Code checks, one repair, then the approved wording.
  let checked = lines.map((l) => ({ l, result: check(l) }));
  await repair(failing(checked).map((c) => c.l), 'repair-checks', (l) => check(l).errors);
  checked = lines.map((l) => ({ l, result: check(l) }));
  for (const c of failing(checked)) fallBack(c.l, c.result.errors);
  lines = lines.filter((l) => l.text);

  // 4. Audit: a separate call that sees only each line and its cited facts, never the posting.
  const auditUser = (ls) => `RÉSUMÉ LINES WITH THEIR CITED FACTS\n${JSON.stringify(ls.map((l) => ({ id: l.id, text: l.text,
    facts: l.factIds.map((x) => ({ id: x, claim: facts.get(x).claim, quote: facts.get(x).source?.quote || '' })) })))}`;
  const verdicts = async (ls) => new Map(((await ask('audit', 'auditor', auditUser(ls), AUDIT_SCHEMA, 'high')).claims || []).map((c) => [c.id, c]));
  let audit = await verdicts(lines);
  // The auditor must quote the facts it relied on; a quote that isn't there doesn't count as support.
  const quoted = (l, v) => v && l.factIds.some((x) => { const f = facts.get(x); return [f.claim, f.source?.quote || ''].some((t) => t.includes(String(v.quote || '').trim()) && String(v.quote || '').trim()); });
  const notSupported = (l) => { const v = audit.get(l.id); return !v || v.verdict !== 'supported' || !quoted(l, v); };
  const flagged = lines.filter(notSupported);
  if (flagged.length) {
    await repair(flagged, 'repair-audit', (l) => [audit.get(l.id)?.reason || 'the auditor gave no verdict'].concat(check(l).errors));
    const again = await verdicts(flagged);
    for (const l of flagged) {
      audit.set(l.id, again.get(l.id));
      if (!check(l).ok || notSupported(l)) fallBack(l, [again.get(l.id)?.reason || 'still not supported']);
    }
    lines = lines.filter((l) => l.text);
  }

  // 5. Assemble the page; check keywords against it.
  const model = compose(bank, plan, { summary: lines.filter((l) => l.id === 'S1'), bullets: lines.filter((l) => l.id !== 'S1') });
  const keywords = checkKeywords(pageText(model), plan.keywords);
  return {
    model, markdown: toMarkdown(model), plan,
    report: lines.map((l) => ({ id: l.id, text: l.text, factIds: l.factIds, checks: check(l), audit: audit.get(l.id) || null, history: l.history })),
    keywords, gaps: plan.gaps, usage,
  };
}
