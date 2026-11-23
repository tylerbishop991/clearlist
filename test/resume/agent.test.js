import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tailor, cleanPlan, bankContext, PLAN_SCHEMA, WRITE_SCHEMA, AUDIT_SCHEMA } from '../../server/resume/agent.js';
import { citable, compose, toMarkdown, skillsLine, dateRange } from '../../server/resume/compose.js';
import { loadBank, saveBank, quoteProblems, conflicts, setStatus, yearsOfExperience, shapeProblems } from '../../server/resume/facts.js';
import { createClaude, costOf, BudgetError } from '../../server/resume/claude.js';
import { sampleBank, SOURCES } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');
const JOB = { title: 'QA Automation Engineer', company: 'Example Co', text: 'Must have: Jenkins, Python, SQL. Nice to have: Kubernetes. Terraform a plus.' };

/** A scripted model: each step returns what the test says, and every request is recorded. */
function fakeLlm(script) {
  const calls = [];
  return { calls, async call(step, req) { calls.push({ step, ...req }); const v = script[step] ?? (step.startsWith('repair') ? script.write : undefined); return { value: typeof v === 'function' ? v(req, calls) : v, usage: { input_tokens: 1000, output_tokens: 200 } }; } };
}
const PLAN = {
  frameId: 'qa', summaryFactIds: ['F1', 'F2'],
  roles: [{ roleId: 'qa', bullets: [{ factIds: ['F2'], angle: 'automation' }, { factIds: ['F1'], angle: 'testing' }, { factIds: ['F6'], angle: 'SQL' }, { factIds: ['F3', 'F5'], angle: 'support' }] }],
  skillsOrder: ['Python', 'Jenkins', 'Oracle SQL'],
  keywords: [{ term: 'Jenkins', mustHave: true, factId: 'F2' }, { term: 'Terraform', mustHave: false, factId: null }],
  gaps: [{ requirement: 'Terraform', angle: 'Learned new tools fast on the job' }],
};
const supportedAll = (req) => ({ claims: JSON.parse(req.user.slice(req.user.indexOf('['))).map((l) => ({ id: l.id, verdict: 'supported', quote: l.facts[0].claim.split(' ').slice(0, 4).join(' '), reason: 'matches' })) });

test('facts: quotes must be word for word; confirmations, conflicts, years and the saved file', () => {
  const bank = sampleBank();
  assert.deepEqual(quoteProblems(bank, SOURCES), []);
  bank.facts[3].source.quote = 'Approved every deployment request.';
  assert.match(quoteProblems(bank, SOURCES)[0].problem, /not in the source word for word/);
  assert.throws(() => setStatus(bank, 'F4', 'confirmed', SOURCES), /can't be confirmed/);
  const b2 = sampleBank();
  b2.facts.push({ ...b2.facts[0], id: 'F9', tools: ['Docker'] });
  assert.match(conflicts(b2)[0].problem, /Docker is claimed by F9 but excluded by F7/);
  assert.equal(yearsOfExperience(sampleBank(), NOW), 4, 'education does not count; Mar 2022 to Apr 2026 is 4 years');
  assert.deepEqual(shapeProblems(sampleBank()), []);
  assert.match(shapeProblems({ facts: [{ id: 'F1', kind: 'work', status: 'confirmed', verbCeiling: 1, tools: ['Kubernetez'], source: { file: 'a', quote: 'b' } }] }).join(), /unknown tool Kubernetez/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-bank-'));
  saveBank(dir, sampleBank());
  assert.equal(loadBank(dir).facts.length, 8);
  assert.throws(() => saveBank(dir, { ...sampleBank(), facts: [{ id: 'X' }] }), /fact bank not saved/);
  assert.equal(loadBank(dir).facts.length, 8, 'a refused save leaves the file as it was');
});

test('compose: titles, dates, skills and education come from the bank, never the model', () => {
  const bank = sampleBank();
  const model = compose(bank, { frameId: 'qa', skillsOrder: ['Python', 'Playwright', 'Jenkins'] }, { summary: [], bullets: [{ roleId: 'qa', text: 'x', factIds: ['F1'] }] });
  assert.equal(model.header.headline, 'QA Analyst | Test Automation and Differential Testing');
  assert.equal(model.roles[0].dates, 'Mar 2022 – Apr 2026', 'an ended job never says Present');
  assert.equal(model.roles[0].title, 'QA Analyst');
  assert.deepEqual(skillsLine(bank, ['Python', 'Playwright', 'Jenkins']).slice(0, 2), ['Python', 'Jenkins'], 'excluded tools never reach the skills line');
  assert.equal(model.education[0].dates, 'Expected Dec 2026');
  assert.equal(dateRange({ start: '2024-01', end: null }), 'Jan 2024 – Present');
  assert.match(toMarkdown(model), /### QA Analyst, Acme Telecom/);
});

test('plan cleaning: unknown or unconfirmed facts, roles and frames are dropped; the bullet budget holds', () => {
  const bank = sampleBank();
  const facts = citable(bank, NOW);
  const p = cleanPlan({ frameId: 'nope', summaryFactIds: ['F1', 'F8', 'F99', 'F7'], roles: [{ roleId: 'qa', bullets: Array.from({ length: 12 }, () => ({ factIds: ['F1'], angle: '' })) }, { roleId: 'ghost', bullets: [{ factIds: ['F1'] }] }], keywords: [{ term: 'x', factId: 'F8' }] }, bank, facts);
  assert.equal(p.frameId, null);
  assert.deepEqual(p.summaryFactIds, ['F1'], 'unconfirmed, unknown and exclusion facts dropped');
  assert.equal(p.roles.length, 1);
  assert.equal(p.roles[0].bullets.length, 1, 'a fact leads one bullet, however often the plan repeats it');
  const big = sampleBank();
  for (let i = 10; i < 22; i++) big.facts.push({ ...big.facts[3], id: `F${i}`, source: { ...big.facts[3].source } });
  const p2 = cleanPlan({ frameId: 'qa', summaryFactIds: [], roles: [{ roleId: 'qa', bullets: Array.from({ length: 12 }, (_, i) => ({ factIds: [`F${i + 10}`], angle: '' })) }], keywords: [] }, big, citable(big, NOW));
  assert.equal(p2.roles[0].bullets.length, 9, 'never more than 9 bullets');
  assert.equal(p.keywords[0].factId, null);
  assert.ok(!bankContext(bank, facts).includes('A proposed fact not yet confirmed'), 'models never see unconfirmed facts');
});

test('the agent: plan, write, code checks with one repair, fall back to the approved wording, audit without the posting', async () => {
  const llm = fakeLlm({
    plan: PLAN,
    write: (req) => (/^REPAIR/m.test(req.user.split('\n\n').at(-1)) || req.user.includes('REPAIR these lines')
      ? { lines: [{ id: 'qa#3', roleId: 'qa', text: 'Wrote MySQL queries to compare output tables.', factIds: ['F6'] }] } // still bad: falls back
      : { lines: [
        { id: 'S1', roleId: null, text: 'QA analyst who validated about 1,000 migrated network features and automated Jenkins batch chaining with Python.', factIds: ['F1', 'F2'] },
        { id: 'qa#1', roleId: 'qa', text: 'Spearheaded the automation of four existing Jenkins batch jobs with Python.', factIds: ['F2', 'F9'] }, // banned word; F9 not planned
        { id: 'qa#2', roleId: 'qa', text: 'Led validation of about 1,000 network features migrated from C# to Java through a 4-stage Jenkins run.', factIds: ['F1'] }, // verb lowered by code
        { id: 'qa#3', roleId: 'qa', text: 'Wrote MySQL queries in SQL Developer to compare output tables between runs.', factIds: ['F6'] }, // excluded tool
        { id: 'qa#4', roleId: 'qa', text: 'Kept production operations running on 3 AWS EKS clusters using Kibana and Splunk.', factIds: ['F3', 'F5'] }, // production
      ] }),
    audit: supportedAll,
  });
  const out = await tailor({ job: JOB, bank: sampleBank(), llm, now: NOW });
  const byId = Object.fromEntries(out.report.map((r) => [r.id, r]));
  assert.deepEqual(llm.calls.map((c) => c.step), ['plan', 'write', 'repair-checks', 'audit']);
  // Every model call starts from the same bank text (cacheable) and its own skill.
  assert.equal(new Set(llm.calls.filter((c) => c.step !== 'audit').map((c) => c.bank)).size, 1);
  assert.ok(!llm.calls[3].bank.includes('Kibana'), 'the auditor gets only the bank basics, not every fact');
  assert.match(llm.calls[0].skill, /Skill: planning/);
  assert.match(llm.calls[3].skill, /Skill: auditing/);
  assert.ok(!llm.calls[3].user.includes('JOB POSTING') && !llm.calls[3].user.includes('Terraform'), 'the auditor never sees the posting');
  assert.deepEqual([llm.calls[0].schema, llm.calls[1].schema, llm.calls[3].schema], [PLAN_SCHEMA, WRITE_SCHEMA, AUDIT_SCHEMA]);
  // qa#2: "Led" lowered to a verb F1 supports, by code, no model call.
  assert.match(byId['qa#2'].text, /^Supported validation/);
  assert.equal(byId['qa#2'].history[0].step, 'verb lowered');
  // qa#1, qa#3, qa#4 failed, were sent for one repair, and fell back to the approved wording.
  assert.equal(byId['qa#3'].text, sampleBank().facts[5].variants[0]);
  assert.match(byId['qa#3'].history.at(-1).step, /fell back to approved wording/);
  assert.deepEqual(byId['qa#1'].factIds, ['F2'], 'the writer cannot add a fact the plan did not choose');
  for (const r of out.report) assert.equal(r.checks.ok, true, `${r.id}: ${r.checks.errors}`);
  assert.match(out.markdown, /Mar 2022 – Apr 2026/);
  assert.equal(out.keywords.ok, true, 'Terraform (a gap) is not on the page');
  assert.deepEqual(out.gaps, PLAN.gaps);
});

test('the agent: a line the auditor does not support is repaired once, re-audited, and otherwise falls back', async () => {
  let audits = 0;
  const llm = fakeLlm({
    plan: { ...PLAN, summaryFactIds: [], roles: [{ roleId: 'qa', bullets: [{ factIds: ['F4'], angle: '' }, { factIds: ['F5'], angle: '' }] }] },
    write: (req) => (req.user.includes('REPAIR these lines')
      ? { lines: [{ id: 'qa#1', roleId: 'qa', text: 'Checked every deployment request before release.', factIds: ['F4'] }] }
      : { lines: [{ id: 'qa#1', roleId: 'qa', text: 'Reviewed every deployment request for approval before each release.', factIds: ['F4'] },
        { id: 'qa#2', roleId: 'qa', text: 'Logged defects in Jira and tracked them to closure, cutting repeat defects by roughly 25%.', factIds: ['F5'] }] }),
    audit: (req) => {
      audits++;
      const ls = JSON.parse(req.user.slice(req.user.indexOf('[')));
      // First audit: qa#1 overstated; qa#2 "supported" but with a quote that is not in its facts (doesn't count).
      if (audits === 1) return { claims: [{ id: 'qa#1', verdict: 'overstated', quote: 'Verified that each', reason: 'signed off is approval; the fact says verified' }, { id: 'qa#2', verdict: 'supported', quote: 'made-up words', reason: '' }] };
      return { claims: ls.map((l) => ({ id: l.id, verdict: audits === 2 && l.id === 'qa#2' ? 'unsupported' : 'supported', quote: l.facts[0].claim.split(' ').slice(0, 4).join(' '), reason: 'x' })) };
    },
  });
  const out = await tailor({ job: JOB, bank: sampleBank(), llm, now: NOW });
  const byId = Object.fromEntries(out.report.map((r) => [r.id, r]));
  assert.deepEqual(llm.calls.map((c) => c.step), ['plan', 'write', 'audit', 'repair-audit', 'audit']);
  assert.equal(byId['qa#1'].text, 'Checked every deployment request before release.', 'repaired and then supported');
  assert.equal(byId['qa#2'], undefined, 'qa#2 was already its approved wording and the auditor rejected it: it is left out, not asked again');
  assert.deepEqual(out.removed, ['qa#2']);
  assert.match(llm.calls[3].user, /signed off is approval/, 'the repair is told why');
});

test('the agent refuses to run without confirmed facts', async () => {
  const bank = sampleBank();
  bank.facts.forEach((f) => { f.status = 'proposed'; });
  await assert.rejects(tailor({ job: JOB, bank, llm: fakeLlm({}), now: NOW }), /confirm your facts/);
});

test('the Claude client: bank first and cached, the skill second, a JSON schema, fallbacks, refusals and the spending cap', async () => {
  const sent = [];
  const reply = (over = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }], usage: { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 10000 }, ...over });
  let next = reply();
  const client = { messages: { stream: (body) => { sent.push(body); const r = next; return { finalMessage: async () => r }; } } };
  const c = createClaude({ client, capUsd: 0.5 });
  assert.throws(() => createClaude({ client, capUsd: NaN }), /positive number/);
  assert.throws(() => createClaude({ client, capUsd: 0 }), /positive number/);
  const r = await c.call('plan', { skill: 'SKILL', bank: 'BANK', user: 'U', schema: { type: 'object' }, effort: 'high' });
  assert.deepEqual(r.value, { ok: true });
  const body = sent[0];
  assert.equal(body.model, 'claude-opus-5-5');
  assert.deepEqual(body.system.map((s) => s.text), ['BANK', 'SKILL']);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.output_config, { effort: 'high', format: { type: 'json_schema', schema: { type: 'object' } } });
  assert.ok(!('fallbacks' in body) && !('betas' in body), 'no fallback attempts billed on top');
  assert.ok(!('thinking' in body) && !('temperature' in body));
  assert.equal(r.usage.costUsd, costOf({ input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 10000 }));
  assert.equal(Math.round(r.usage.costUsd * 1e4) / 1e4, 0.03);
  next = reply({ stop_reason: 'refusal', content: [], stop_details: { category: 'cyber' } });
  await assert.rejects(c.call('write', { skill: '', bank: '', user: '', schema: {} }), /declined the "write" step \(cyber\)/);
  next = reply({ content: [{ type: 'text', text: 'not json' }] });
  await assert.rejects(c.call('write', { skill: '', bank: '', user: '', schema: {} }), /not valid JSON/);
  next = reply({ usage: { output_tokens: 20000 } });
  await c.call('audit', { skill: '', bank: '', user: '', schema: {}, maxTokens: 1000 }); // $0.40 spent on this one
  await assert.rejects(c.call('audit', { skill: '', bank: '', user: '', schema: {}, maxTokens: 1000 }), BudgetError);
  assert.equal(costOf({ input_tokens: 1, iterations: [{ input_tokens: 1e6 }, { output_tokens: 1e6 }] }), 24, 'every attempt behind a fallback is billed');
  const c3 = createClaude({ client, capUsd: 2.5 });
  await assert.rejects(c3.call('extract', { skill: '', bank: '', user: 'x'.repeat(1200000), schema: {}, maxTokens: 64000 }), BudgetError, 'a huge input is counted before the call');
});
