import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFrom } from '../../server/config.js';
import { screeningModel } from '../../server/daily/screening.js';

const NOW = '2026-11-21T15:00:00.000Z';
const SCORED = '2026-11-21T14:00:00.000Z';

test('the current screening controls reflect effective settings, including disabled rules', () => {
  const settings = settingsFrom({ rejectRules: { seniority: { enabled: false }, yearsAbove: { max: 7 } }, matching: { showAt: 65 } }, {});
  const model = screeningModel({ settings, profile: { eligibleLocations: ['dfw', 'remote_us'] }, scoredAt: SCORED, now: NOW });
  assert.deepEqual(model.locations, ['dfw', 'remote_us']);
  assert.deepEqual(model.seniority, { enabled: false, levels: ['senior', 'lead', 'staff', 'principal'] });
  assert.deepEqual(model.years, { enabled: true, max: 7 });
  assert.equal(model.showAt, 65);
  assert.equal(model.scoredAt, SCORED);
  assert.equal(model.matchState, null);
});

test('changed filters are pending, a known failed recheck stays failed, and later results clear it', () => {
  const base = { settings: settingsFrom({}, {}), profile: { eligibleLocations: ['dfw'] }, scoredAt: SCORED, now: NOW };
  const changedAt = ['2026-11-21T14:15:00.000Z'];
  assert.equal(screeningModel({ ...base, changedAt }).matchState, 'pending');
  const attempt = { state: 'failed', at: '2026-11-21T14:20:00.000Z' };
  const failed = screeningModel({ ...base, changedAt, attempt });
  assert.equal(failed.matchState, 'failed');
  assert.match(failed.message, /not re-checked/);
  assert.equal(screeningModel({ ...base, changedAt, attempt, scoredAt: '2026-11-21T14:30:00.000Z' }).matchState, null);
  assert.equal(screeningModel({ ...base, changedAt: ['bad date', '2099-01-01T00:00:00Z'] }).matchState, null);
});
