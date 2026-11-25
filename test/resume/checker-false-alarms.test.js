import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';
import { checkLine } from '../../server/resume/lines.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const errs = (b, text, factIds = ['F1']) => checkLine(b, { kind: 'bullet', roleId: 'qa', factIds, text }, NOW).errors.join(' | ');

test('a strong word used the way the cited fact uses it is not an ownership claim; leading with it still is', () => {
  const b = bankWithFinalTrack(NOW);
  b.facts[0].claim = 'Validated about 1,000 network features across legacy C# and migrated Java systems';
  assert.doesNotMatch(errs(b, 'Validated about 1,000 network features across legacy C# and migrated Java systems.'), /claims more ownership/);
  assert.match(errs(b, 'Migrated Java systems for about 1,000 network features.'), /"migrated" claims more ownership/);
});

test('someone else\'s role is not a role claim: "with a team lead" passes, "as the team lead" does not', () => {
  const b = bankWithFinalTrack(NOW);
  assert.doesNotMatch(errs(b, 'Validated about 1,000 network features migrated from C# to Java, reviewing coverage with a team lead.'), /claims more ownership/);
  assert.match(errs(b, 'Validated about 1,000 network features migrated from C# to Java as the team lead.'), /claims more ownership/);
});

test('a tool the fact\'s own words name counts even when it was never tagged on the fact', () => {
  const b = bankWithFinalTrack(NOW);
  b.facts[3].claim = 'Verified that each deployment request was approved before release, tracking them in Jira';
  assert.deepEqual(b.facts[3].tools, []);
  assert.doesNotMatch(errs(b, 'Verified that each deployment request was approved before release, tracking them in Jira.', ['F4']), /Jira is not in the cited facts/);
  assert.match(errs(b, 'Verified that each deployment request was approved before release, tracking them in Splunk.', ['F4']), /Splunk is not in the cited facts/);
});

test('bullets and summary sentences end with a period; header and skills lines have none', async () => {
  const { addLine } = await import('../../server/resume/lines.js');
  const b = bankWithFinalTrack(NOW);
  assert.equal(addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: 'Logged defects in Jira and tracked them to closure' }, NOW).line.text.endsWith('closure.'), true);
  assert.equal(addLine(b, { kind: 'skills', text: 'Tools: Jira, Jenkins.' }, NOW).line.text, 'Tools: Jira, Jenkins');
});
