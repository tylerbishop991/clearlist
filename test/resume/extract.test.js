import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeFacts } from '../../server/resume/extract.js';
import { SOURCES, sampleBank } from './sample-bank.js';

const proposal = {
  identity: { name: 'Sam Sample', headlineDefault: 'QA Analyst' },
  roles: [{ id: 'qa', employer: 'Acme Telecom', title: 'QA Analyst', start: '2022-03', end: '2026-04', location: 'Frisco, TX', kind: 'job' },
    { id: 'qa', employer: 'Renamed Co', title: 'Boss', start: '2020-01', end: null, location: '', kind: 'job' },
    { id: 'new', employer: 'Next Co', title: 'Tester', start: '2019', end: '2020', location: '', kind: 'job' },
    { id: 'bad', employer: 'X', title: 'Y', start: 'March 2022', end: null, location: '', kind: 'job' }],
  facts: [
    { file: 'notes.md', quote: 'Verified that each deployment request was approved before release.', roleId: 'qa', claim: 'Verified approvals', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
    { file: 'notes.md', quote: 'Approved 200+ deployment requests.', roleId: 'qa', claim: 'Approved requests', kind: 'work', verbCeiling: 3, numbers: [{ value: 200, unit: 'requests', estimate: false, atLeast: true }], tools: [], forbid: [], variants: [] },
    { file: 'notes.md', quote: 'Never used Playwright,  Docker or MySQL at work.', roleId: null, claim: 'No Playwright', kind: 'exclusion', verbCeiling: 1, numbers: [], tools: ['Playwright'], forbid: [], variants: [] },
    { file: 'More.md', quote: 'Never touched Kubernetes networking at all.', roleId: 'nope', claim: 'No Kubernetes networking', kind: 'exclusion', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
    { file: 'more.md', quote: 'Ran smoke tests on every release candidate build.', roleId: 'new', claim: 'Ran smoke tests', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
  ],
  conflicts: ['Playwright is listed as a skill in one note and excluded in another'],
};

test('proposed facts: only word-for-word quotes survive, all start as proposed, and earlier decisions are kept', async () => {
  const calls = [];
  const llm = { async call(step, req) { calls.push({ step, ...req }); return { value: proposal, usage: {} }; } };
  const previous = sampleBank();
  const out = await proposeFacts({ sources: { ...SOURCES, 'more.md': 'Never touched Kubernetes networking at all.\nRan smoke tests on every release candidate build.' }, llm, previous });
  assert.ok(calls[0].schema.properties.facts.items.properties.tools.items.enum.includes('Jenkins'), 'tools limited to the user vocabulary');
  assert.match(calls[0].skill, /Skill: building a fact bank/);
  assert.match(calls[0].user, /=== FILE: notes.md ===/);
  assert.deepEqual(out.dropped.map((d) => d.quote), ['role X', 'Approved 200+ deployment requests.'], 'a role with unreadable dates and a quote not in the notes are dropped');
  assert.deepEqual(out.bank.roles.map((r) => r.id), ['qa', 'edu', 'qa-2', 'new'], 'roles you have are kept; new ones join (a reused id gets its own); one with unreadable dates is not added');
  assert.equal(out.bank.roles[2].employer, 'Renamed Co');
  assert.match(out.dropped.find((d) => d.quote.startsWith('Approved')).problem, /two jobs/, 'a fact under an id the model gave two jobs is dropped');
  assert.equal(out.bank.roles[0].employer, 'Acme Telecom', 'a re-run never changes a role you have');
  assert.equal(out.bank.roles[3].status, 'proposed', 'a new role waits for you');
  assert.equal(out.bank.facts.filter((f) => f.source.quote.includes('Playwright')).length, 1, 'the same quote with different spacing is not added again');
  assert.equal(previous.facts.length, 8, 'the bank you passed in is not changed');
  const kept = out.bank.facts.find((f) => f.source.quote.startsWith('Verified'));
  assert.equal(kept.id, 'F4');
  assert.equal(kept.status, 'confirmed', 'a fact you already confirmed keeps its id and status');
  const ex = out.bank.facts.find((f) => f.kind === 'exclusion' && f.status === 'proposed');
  assert.equal(ex.id, 'F9', 'new facts are numbered after the existing ones');
  assert.equal(ex.roleId, null, 'an unknown role becomes no role');
  assert.deepEqual(out.conflicts, proposal.conflicts);
  assert.deepEqual(out.bank.identity.contact, previous.identity.contact, 'contact details are never sent for or taken from the model');
});
