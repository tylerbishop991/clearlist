import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFrom, effectiveProfile } from '../../server/config.js';
import { matchingContext, candidateBaseline } from '../../server/matching/context.js';
import { runMatching } from '../../server/matching/run.js';

test('search overrides preserve ordered targets and explicit empty filters without changing the profile', () => {
  const profile = { targetFamilies: ['app_support', 'qa_test'], eligibleLocations: ['dfw'], dealBreakers: ['weekends'], skills: {} };
  const settings = settingsFrom({ search: { targetFamilies: ['qa_test', 'app_support'], eligibleLocations: [], dealBreakers: [] } }, {});
  const effective = effectiveProfile(settings, profile);
  assert.deepEqual(effective.targetFamilies, ['qa_test', 'app_support']);
  assert.deepEqual(effective.eligibleLocations, []);
  assert.deepEqual(effective.dealBreakers, []);
  assert.deepEqual(profile.eligibleLocations, ['dfw']);
  assert.deepEqual(effectiveProfile(settingsFrom({}, {}), profile), profile);
});

test('matching scores the most recently observed ready copy and records its content revision', () => {
  const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], skills: {}, gaps: [], totalYears: 3 };
  const first = { id: 1, dedupe_key: 'same', title: 'QA Analyst', company: 'Example', loc_class: 'dfw', description: 'SQL experience', first_seen_at: '2026-11-20T00:00:00Z', last_seen_at: '2026-11-20T00:00:00Z', content_revision: 1 };
  const second = { ...first, id: 2, content_revision: 3, last_seen_at: '2026-11-21T10:00:00Z' };
  const run = runMatching([first, second], profile, { now: '2026-11-21T20:00:00Z' });
  assert.equal(run.rows.length, 1);
  assert.equal(run.rows[0].jobId, 2);
  assert.equal(run.rows[0].sourceRevision, 3);
});

test('match context records effective controls and hashes proof without storing private profile fields', () => {
  const settings = settingsFrom({}, {});
  const profile = { name: 'Fictional Person', email: 'sample@example.invalid', targetFamilies: ['app_support'], eligibleLocations: ['dfw'],
    skills: { sql: { evidence: 'Investigated SQL transactions.', years: 2 } }, gaps: [], totalYears: 2 };
  const first = matchingContext(settings, profile);
  assert.deepEqual(first.settings.eligibleLocations, ['dfw']);
  assert.ok(!JSON.stringify(first).includes('sample@example.invalid'));
  assert.ok(!JSON.stringify(first).includes('Investigated SQL'));
  assert.equal(matchingContext(settings, { ...profile, name: 'Different Name' }).revision, first.revision);
  assert.notEqual(matchingContext(settings, { ...profile, gaps: ['sql'] }).profileHash, first.profileHash);
  assert.notEqual(candidateBaseline([{ id: 1, content_revision: 1 }], first), candidateBaseline([{ id: 1, content_revision: 2 }], first));
});
