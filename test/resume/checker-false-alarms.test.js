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

// Overclaims the false-alarm fixes must not let through (review repros).
test('a claim\'s phrase licenses a verb only from the main fact, before a content word, and never "led"', () => {
  const b = bankWithFinalTrack(NOW);
  b.facts[0].claim = 'Ran regression tests under the QA manager who led the release sign-off';
  assert.match(errs(b, 'Ran regression tests, then led the regression effort for each release.'), /claims more ownership/);
  b.facts[0].claim = 'Tested releases for the team that migrated Java systems to the cloud';
  assert.match(errs(b, 'Tested releases, and migrated Java systems to the cloud.'), /claims more ownership/);
  b.facts[0].source = { ...(b.facts[0].source || {}), quote: 'I watched the team that migrated systems' };
  assert.match(errs(b, 'Tested releases, and migrated systems for the team.'), /claims more ownership/);
});

test('a line with C++ after a strong verb is checked, not a crash', () => {
  const b = bankWithFinalTrack(NOW);
  assert.doesNotThrow(() => errs(b, 'Tested releases, and built C++ tooling.'));
  assert.match(errs(b, 'Tested releases, and built C++ tooling.'), /claims more ownership|not in the cited facts/);
});

test('the person\'s own lead role is still a claim: shift lead, promoted to team lead, a later match', () => {
  const b = bankWithFinalTrack(NOW);
  assert.match(errs(b, 'Validated about 1,000 network features migrated from C# to Java as shift lead.'), /claims more ownership/);
  assert.match(errs(b, 'Validated about 1,000 network features migrated from C# to Java and was promoted to team lead.'), /claims more ownership/);
  assert.match(errs(b, 'Reported to the manager as the sole owner of about 1,000 network feature tests migrated from C# to Java.'), /claims more ownership/);
});

test('a tool in the fact\'s quote counts; one the person says they did not use does not', () => {
  const b = bankWithFinalTrack(NOW);
  b.facts[3].source = { ...(b.facts[3].source || {}), quote: 'checked every deployment request in Jira before release' };
  assert.doesNotMatch(errs(b, 'Verified that each deployment request was approved in Jira before release.', ['F4']), /Jira is not in the cited facts/);
  b.facts[3].source.quote = 'checked every deployment request by hand; the team had not adopted Jira yet';
  assert.match(errs(b, 'Verified that each deployment request was approved in Jira before release.', ['F4']), /Jira is not in the cited facts/);
});

test('your own wording keeps its punctuation; only the writer\'s lines are normalized, abbreviations kept', async () => {
  const { addLine } = await import('../../server/resume/lines.js');
  const b = bankWithFinalTrack(NOW);
  assert.equal(addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: 'Logged defects in Jira, tracked to closure', origin: 'you' }, NOW).line.text, 'Logged defects in Jira, tracked to closure');
  assert.equal(addLine(b, { kind: 'headline', text: 'QA Analyst, Acme Inc.' }, NOW).line.text, 'QA Analyst, Acme Inc.');
});
