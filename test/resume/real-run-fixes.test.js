// From the first real run on real notes: three checks dropped honest facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteProblems, roleProblem } from '../../server/resume/facts.js';
import { proposeFacts } from '../../server/resume/extract.js';
import { sampleBank } from './sample-bank.js';

const notes = {
  'notes.md': [
    'Result: cut the regression workflow from 8+ hours to about 3 hours (more than 60%). This is an operational estimate, not benchmarked.',
    'Test case creation: created test scenarios for uncommon network element combinations not represented in historical test data.',
    'Checking running processes and PIDs.',
    'Docker, AWS EC2, CloudWatch: not verified. Do not claim.',
    'Postman: no confirmed professional use.',
  ].join('\n'),
};
const fact = (quote, kind = 'work') => ({ id: 'F1', kind, source: { file: 'notes.md', quote } });

test('"not" in an honest sentence is not a do-not-claim note', () => {
  assert.deepEqual(quoteProblems({ facts: [fact('cut the regression workflow from 8+ hours to about 3 hours')] }, notes), []);
  assert.deepEqual(quoteProblems({ facts: [fact('created test scenarios for uncommon network element combinations not represented')] }, notes), []);
  assert.match(quoteProblems({ facts: [fact('Docker, AWS EC2, CloudWatch: not verified.')] }, notes)[0].problem, /says not to claim/);
  assert.match(quoteProblems({ facts: [fact('Postman: no confirmed professional use.')] }, notes)[0].problem, /says not to claim/);
});

test('a degree may have only its end date; a job still needs its start', () => {
  assert.equal(roleProblem({ id: 'snhu', employer: 'SNHU', title: 'B.S.', start: null, end: '2026-12', kind: 'education' }), null);
  assert.match(roleProblem({ id: 'job', employer: 'X', title: 'Y', start: null, end: '2026-04', kind: 'job' }), /start must be/);
});

test('a tool the quote does not name comes off the fact; the fact stays', async () => {
  const value = { roles: [], headlines: [], conflicts: [], unknownTools: [], facts: [
    { file: 'notes.md', quote: 'Checking running processes and PIDs.', roleId: 'qa', claim: 'Checked running processes and PIDs', kind: 'work', verbCeiling: 1, numbers: [], tools: ['Linux'], forbid: [], variants: [] },
  ] };
  const out = await proposeFacts({ sources: notes, llm: { call: async () => ({ value, usage: {} }) }, previous: sampleBank() });
  const f = out.bank.facts.find((x) => x.source.quote.startsWith('Checking running'));
  assert.ok(f, 'the fact is kept');
  assert.deepEqual(f.tools, []);
  assert.match(out.dropped.map((d) => d.problem).join(), /took off Linux/);
});

test('a do-not-claim phrase matches whole words only ("production SRE" is not inside "preproduction SRE")', async () => {
  const { checkBullet } = await import('../../server/resume/checks.js');
  const facts = new Map([['F1', { id: 'F1', claim: 'Covered SRE duties for preproduction environments', verbCeiling: 1, numbers: [], tools: [], source: { quote: 'x' } }]]);
  const opts = { excludedPhrases: ['production SRE'], summary: true, maxWords: 30 };
  assert.doesNotMatch(checkBullet({ text: 'QA Analyst with Preproduction SRE Coverage', factIds: ['F1'] }, facts, opts).errors.join(), /production SRE/);
  assert.match(checkBullet({ text: 'QA Analyst with production SRE coverage', factIds: ['F1'] }, facts, opts).errors.join(), /production SRE/);
  assert.match(checkBullet({ text: 'QA Analyst with Production-SRE coverage', factIds: ['F1'] }, facts, opts).errors.join(), /production SRE/, 'punctuation between the words still counts');
});
