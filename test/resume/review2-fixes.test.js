// One case for each defect found in the second independent review of the résumé agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkBullet, findNumbers } from '../../server/resume/checks.js';
import { usable, excludedTools, excludedPhrases, loadBank, saveBank, setStatus, metadataProblems, BACKUPS_KEPT } from '../../server/resume/facts.js';
import { tailor, quoteFound } from '../../server/resume/agent.js';
import { proposeFacts } from '../../server/resume/extract.js';
import { createClaude, BudgetError } from '../../server/resume/claude.js';
import { sampleBank, SOURCES } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');
const bank = sampleBank();
bank.facts[6].forbid = ['Kafka'];
const facts = usable(bank);
const opts = { excluded: excludedTools(bank), excludedPhrases: excludedPhrases(bank) };
const errs = (text, factIds, more = {}) => checkBullet({ text, factIds }, facts, { ...opts, ...more }).errors.join(' | ');

test('the reviewer\'s overclaiming lines are all rejected by code', () => {
  assert.match(errs('QA analyst who built a 4-stage differential test run in Jenkins. Led validation of about 1,000 network features.', ['F1', 'F2'], { summary: true, maxWords: 60 }), /"built"|"led"/);
  const e = errs('Supported releases to production on 3 AWS EKS clusters of Dockerized Kafka services; led log reviews in Kibana and Splunk.', ['F3']);
  for (const re of [/Docker/, /Kafka/, /"led"/, /production/]) assert.match(e, re);
  assert.match(errs('Chained four existing Jenkins batch jobs with Python, cutting the run from 12hrs to 1hr.', ['F2']), /"12"/);
});

test('verbs: after a full stop or semicolon, after also/while/to, present tense, unlisted strong verbs, roles', () => {
  for (const t of [
    'Validated about 1,000 network features migrated from C# to Java; also led the 4-stage Jenkins run.',
    'Validated about 1,000 network features migrated from C# to Java. Led the 4-stage Jenkins run.',
    'Validated about 1,000 network features while leading the 4-stage Jenkins run.',
    'Validated about 1,000 network features in Jenkins to lead the C# to Java migration.',
    'Redesigned the 4-stage Jenkins differential test run for about 1,000 features.',
    'Own the 4-stage Jenkins run validating about 1,000 network features.',
  ]) assert.match(errs(t, ['F1']), /claims more ownership/, t);
  assert.match(errs('Supported 3 pre-production AWS EKS clusters as the sole release owner.', ['F3']), /owner/);
  assert.match(errs('Partook in validating about 1,000 network features in Jenkins.', ['F1']), /not a rated action verb/, 'a bullet must open with a rated verb');
});

test('summary: a strong verb must come from a cited fact that supports it', () => {
  assert.match(errs('QA analyst who built a 4-stage differential test run and validated about 1,000 network features.', ['F1', 'F2'], { summary: true, maxWords: 60 }), /"built"/);
  assert.equal(errs('QA analyst who automated the chaining of four Jenkins batch jobs and validated about 1,000 network features.', ['F1', 'F2'], { summary: true, maxWords: 60 }), '');
});

test('numbers: glued units, number words, what a percent measures, the unit right after the number', () => {
  assert.deepEqual(findNumbers('12hrs, 5min and 200GB').map((n) => n.value), [12, 5, 200]);
  assert.match(errs('Validated a thousand network features in Jenkins.', ['F1']), /thousand/);
  assert.match(errs('Validated a dozen network features in Jenkins.', ['F1']), /dozen/);
  assert.match(errs('Validated numerous network features in Jenkins.', ['F1']), /numerous/);
  assert.match(errs('Logged defects in Jira, raising test coverage by roughly 25%.', ['F5']), /measures something else/);
  assert.match(errs('Supported 3 teams on AWS EKS clusters, reading Kibana and Splunk logs.', ['F3']), /counts or measures something else/);
});

test('tools: lowercase short names, unknown names, excluded tools in any form, an exclusion\'s own forbid list', () => {
  assert.match(errs('Supported 3 pre-production clusters on aws, reading logs in kibana and git.', ['F3']), /git is not in the cited facts/);
  assert.match(errs('Supported 3 pre-production AWS EKS clusters hosting Redis and OpenShift workloads.', ['F3']), /"Redis" is a name/);
  assert.match(errs('Wrote My SQL queries in Oracle SQL Developer to compare output tables.', ['F6']), /MySQL" is excluded/);
  assert.match(errs('Supported 3 pre-production AWS EKS clusters running dockerized services.', ['F3']), /Docker" is excluded/);
  assert.match(errs('Supported 3 pre-production AWS EKS clusters streaming kafka events.', ['F3']), /exclusions rule out/);
});

test('production and pipelines: released to production, live customer-facing, wrote a pipeline', () => {
  assert.match(errs('Supported releases to production on 3 AWS EKS clusters using Kibana and Splunk.', ['F3']), /production/);
  assert.match(errs('Supported 3 live customer-facing clusters on AWS EKS using Kibana and Splunk.', ['F3']), /production/);
  assert.match(errs('Wrote a Jenkins pipeline with Python chaining four existing batch jobs.', ['F2']), /pipeline/);
});

test('audit: a wording rejected once is never shown, and quotes are whole words', async () => {
  let audits = 0;
  const llm = { calls: [], async call(step, req) {
    this.calls.push(step);
    if (step === 'plan') return { value: { frameId: 'qa', summaryFactIds: [], roles: [{ roleId: 'qa', bullets: [{ factIds: ['F4'], angle: '' }] }], skillsOrder: [], keywords: [], gaps: [] }, usage: {} };
    if (step.startsWith('write') || step.startsWith('repair')) return { value: { lines: [{ id: 'qa#1', roleId: 'qa', text: bank.facts[3].variants[0], factIds: ['F4'] }] }, usage: {} };
    audits++; // overstated, then (if asked again) supported
    return { value: { claims: [{ id: 'qa#1', verdict: audits === 1 ? 'overstated' : 'supported', quote: 'each deployment request', reason: 'x' }] }, usage: {} };
  } };
  const out = await tailor({ job: { title: 't', company: 'c', text: 'Jenkins' }, bank: sampleBank(), llm, now: NOW });
  assert.deepEqual(out.removed, ['qa#1'], 'the rejected approved wording is left out, not re-asked until it passes');
  assert.equal(quoteFound('a ... e ... t', [facts.get('F4')]), false);
  assert.equal(quoteFound('ach deployment reques', [facts.get('F4')]), false, 'pieces of words are not a quote');
});

test('extract: a reused role id for another employer, facts of a dropped role, a shorter span of a rejected quote', async () => {
  const previous = sampleBank();
  previous.facts[2].status = 'rejected';
  const value = {
    roles: [{ id: 'qa', employer: 'Beta Corp', title: 'Test Lead', start: '2018-01', end: '2019-12', location: '', kind: 'job' },
      { id: 'old', employer: 'Old Co', title: 'Tester', start: 'June 2018', end: null, location: '', kind: 'job' }],
    facts: [
      { file: 'more.md', quote: 'Ran regression suites for every Beta Corp release.', roleId: 'qa', claim: 'Ran regression suites', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
      { file: 'more.md', quote: 'Tested the billing screens for the Old Co portal.', roleId: 'old', claim: 'Tested billing', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
      { file: 'notes.md', quote: 'Supported 3 pre-production clusters on AWS EKS', roleId: 'qa', claim: 'again', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
      { file: 'more.md', quote: 'Ran regression suites for every Beta Corp release.', roleId: null, claim: 'x', kind: 'skill', verbCeiling: 3, numbers: [{ value: 9, unit: 'suites', estimate: false, atLeast: false }], tools: [], forbid: [], variants: [] },
    ],
    headlines: [], conflicts: [],
  };
  const sources = { ...SOURCES, 'more.md': 'Ran regression suites for every Beta Corp release.\nTested the billing screens for the Old Co portal.' };
  const out = await proposeFacts({ sources, llm: { call: async () => ({ value, usage: {} }) }, previous });
  const beta = out.bank.roles.find((r) => r.employer === 'Beta Corp');
  assert.equal(beta.id, 'qa-2');
  assert.equal(out.bank.facts.find((f) => f.source.quote.startsWith('Ran regression')).roleId, 'qa-2', 'the fact follows its own job, not the confirmed qa role');
  assert.ok(out.dropped.some((d) => /role old was not added/.test(d.problem)));
  assert.ok(!out.bank.facts.some((f) => f.claim === 'again'), 'a shorter span of a rejected quote does not come back');
  assert.equal(previous.facts[2].status, 'rejected');
});

test('fact details must come from the quote', () => {
  const f = { ...sampleBank().facts[0], numbers: [{ value: 2000, unit: 'features', estimate: false, atLeast: false }], tools: ['Docker'], verbCeiling: 3 };
  const m = metadataProblems(f);
  assert.equal(m.problems.length, 2);
  assert.equal(m.ceiling, 2, 'an upper bound: the strongest verb anywhere in the quote ("migrated")');
  const b = sampleBank();
  b.facts[0].status = 'proposed';
  b.facts[0].verbCeiling = 3;
  assert.throws(() => setStatus(b, 'F1', 'confirmed', SOURCES), /level 2/);
});

test('the cap counts large inputs', async () => {
  const client = { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }], usage: {} }) }) } };
  const c = createClaude({ client, capUsd: 2.5 });
  await assert.rejects(c.call('extract', { skill: '', bank: '', user: 'x'.repeat(1200000), schema: {}, maxTokens: 64000 }), BudgetError);
});

test('the bank file: non-bank JSON is refused, and ten backups are kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-bank2-'));
  fs.mkdirSync(path.join(dir, 'resume'));
  for (const bad of ['[]', 'null', '{"facts": {}}']) {
    fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), bad);
    assert.throws(() => loadBank(dir), /not a fact bank/, bad);
  }
  fs.rmSync(path.join(dir, 'resume', 'bank.json'));
  for (let i = 0; i < BACKUPS_KEPT + 3; i++) saveBank(dir, sampleBank());
  assert.equal(fs.readdirSync(path.join(dir, 'resume')).filter((n) => n.includes('.bak-')).length, BACKUPS_KEPT);
});
