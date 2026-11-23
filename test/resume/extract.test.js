import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeFacts, EXTRACT_SCHEMA } from '../../server/resume/extract.js';
import { SOURCES, sampleBank } from './sample-bank.js';

const proposal = {
  identity: { name: 'Sam Sample', headlineDefault: 'QA Analyst' },
  roles: [{ id: 'qa', employer: 'Acme Telecom', title: 'QA Analyst', start: '2022-03', end: '2026-04', location: 'Frisco, TX', kind: 'job' },
    { id: 'bad', employer: 'X', title: 'Y', start: 'March 2022', end: null, location: '', kind: 'job' }],
  facts: [
    { file: 'notes.md', quote: 'Verified that each deployment request was approved before release.', roleId: 'qa', claim: 'Verified approvals', kind: 'work', verbCeiling: 1, numbers: [], tools: [], forbid: [], variants: [] },
    { file: 'notes.md', quote: 'Approved 200+ deployment requests.', roleId: 'qa', claim: 'Approved requests', kind: 'work', verbCeiling: 3, numbers: [{ value: 200, unit: 'requests', estimate: false, atLeast: true }], tools: [], forbid: [], variants: [] },
    { file: 'notes.md', quote: 'Never used Playwright,  Docker or MySQL at work.', roleId: 'nope', claim: 'No Playwright', kind: 'exclusion', verbCeiling: 1, numbers: [], tools: ['Playwright'], forbid: [], variants: [] },
  ],
  conflicts: ['Playwright is listed as a skill in one note and excluded in another'],
};

test('proposed facts: only word-for-word quotes survive, all start as proposed, and earlier decisions are kept', async () => {
  const calls = [];
  const llm = { async call(step, req) { calls.push({ step, ...req }); return { value: proposal, usage: {} }; } };
  const previous = sampleBank();
  const out = await proposeFacts({ sources: SOURCES, llm, previous });
  assert.equal(calls[0].schema, EXTRACT_SCHEMA);
  assert.match(calls[0].skill, /Skill: building a fact bank/);
  assert.match(calls[0].user, /=== FILE: notes.md ===/);
  assert.deepEqual(out.dropped.map((d) => d.quote), ['Approved 200+ deployment requests.'], 'a quote not in the notes is dropped');
  assert.deepEqual(out.bank.roles.map((r) => r.id), ['qa'], 'a role with unreadable dates is dropped');
  const kept = out.bank.facts.find((f) => f.source.quote.startsWith('Verified'));
  assert.equal(kept.id, 'F4');
  assert.equal(kept.status, 'confirmed', 'a fact you already confirmed keeps its id and status');
  const ex = out.bank.facts.find((f) => f.kind === 'exclusion' && f.status === 'proposed');
  assert.equal(ex.id, 'F9', 'new facts are numbered after the existing ones');
  assert.equal(ex.roleId, null, 'an unknown role becomes no role');
  assert.deepEqual(out.conflicts, proposal.conflicts);
  assert.deepEqual(out.bank.identity.contact, previous.identity.contact, 'contact details are never sent for or taken from the model');
});
