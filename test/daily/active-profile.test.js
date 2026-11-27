import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activeProfile, profileHash, bankFolder } from '../../server/active-profile.js';
import { wantsStore } from '../../server/wants-store.js';
import { writeSampleBank } from '../tune/sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const FILE_PROFILE = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], skills: { sql: { level: 'advanced' } }, gaps: [], totalYears: 9, hasDegree: true, hasClearance: false };
const WANTS = { targetFamilies: ['app_support'], eligibleLocations: ['dfw', 'remote_us'], hasClearance: false, payFloor: null, avoidTitles: [], dealBreakers: [], maxAgeDays: 45, skillLevels: {} };

function setup({ bank = true, wants = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-active-'));
  const dir = path.join(root, 'data');
  fs.mkdirSync(dir);
  const profilePath = path.join(root, 'match-profile.json');
  fs.writeFileSync(profilePath, JSON.stringify(FILE_PROFILE));
  if (bank) writeSampleBank(dir, NOW);
  if (wants) wantsStore({ dir }).save(WANTS, { at: NOW.toISOString() });
  return { root, dir, profilePath, bytes: fs.readFileSync(profilePath) };
}

test('by default the profile file is in use, exactly as before', () => {
  const s = setup();
  const a = activeProfile({ dir: s.dir, settings: { profilePath: s.profilePath }, env: {}, now: NOW });
  assert.equal(a.source, 'file');
  assert.equal(a.fallback, null);
  assert.deepEqual(a.profile, FILE_PROFILE);
});

test('with profileSource resume: built from your résumé facts and What you want', () => {
  const s = setup();
  const a = activeProfile({ dir: s.dir, settings: { profilePath: s.profilePath, profileSource: 'resume' }, env: {}, now: NOW });
  assert.equal(a.source, 'resume', JSON.stringify(a.fallback));
  assert.deepEqual(a.profile.targetFamilies, ['app_support'], 'role types from What you want');
  assert.ok(Object.keys(a.profile.skills).length > 0);
  assert.notEqual(a.profile.totalYears, 9, 'years from your job dates, not the file');
  assert.deepEqual(fs.readFileSync(s.profilePath), s.bytes, 'the profile file is never written');
});

test('when the résumé profile cannot be built, the file is used and the reason is given', () => {
  for (const [opts, reason] of [[{ wants: false }, /What you want isn't saved yet/], [{ bank: false }, /no résumé yet/]]) {
    const s = setup(opts);
    const a = activeProfile({ dir: s.dir, settings: { profilePath: s.profilePath, profileSource: 'resume' }, env: {}, now: NOW });
    assert.equal(a.source, 'file');
    assert.match(a.fallback.reason, reason);
    assert.deepEqual(a.profile, FILE_PROFILE);
  }
  const s = setup();
  fs.writeFileSync(path.join(s.dir, 'wants.json'), '{ broken');
  const a = activeProfile({ dir: s.dir, settings: { profilePath: s.profilePath, profileSource: 'resume' }, env: {}, now: NOW });
  assert.equal(a.source, 'file');
  assert.match(a.fallback.reason, /not valid JSON/);
});

test('CLEARLIST_PROFILE forces the file; both failing says why each failed', () => {
  const s = setup();
  const a = activeProfile({ dir: s.dir, settings: { profilePath: s.profilePath, profileSource: 'resume' }, env: { CLEARLIST_PROFILE: s.profilePath }, now: NOW });
  assert.equal(a.source, 'file');
  assert.match(a.fallback.reason, /CLEARLIST_PROFILE/);
  const t = setup({ wants: false });
  const b = activeProfile({ dir: t.dir, settings: { profilePath: path.join(t.root, 'missing.json'), profileSource: 'resume' }, env: {}, now: NOW });
  assert.equal(b.profile, null);
  assert.match(b.problem, /What you want isn't saved yet; and the profile file: profile not found/);
});

test('a profile fingerprint ignores key order and sees any change', () => {
  assert.equal(profileHash({ a: 1, b: [1, { c: 2, d: 3 }] }), profileHash({ b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.notEqual(profileHash({ a: 1 }), profileHash({ a: 2 }));
});

test('the bank folder is the one the Résumés tab uses', () => {
  const s = setup();
  assert.equal(bankFolder({ dir: s.dir, settings: {}, env: {} }), s.dir);
  const t = setup({ bank: false });
  assert.equal(bankFolder({ dir: t.dir, settings: {}, env: {} }), t.dir, 'a new bank starts in the data folder');
});

test('settings refuse an unknown profile source', async () => {
  const { settingsFrom } = await import('../../server/config.js');
  assert.throws(() => settingsFrom({ profileSource: 'both' }, {}), /profileSource must be "file" or "resume"/);
  assert.equal(settingsFrom({ profileSource: 'resume' }, {}).profileSource, 'resume');
});
