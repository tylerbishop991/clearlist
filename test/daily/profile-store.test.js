import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { profileStore, validateDraft } from '../../server/profile-store.js';
import { loadSettings, loadProfile } from '../../server/config.js';

const PROFILE = {
  _comment: 'kept', targetFamilies: ['app_support', 'qa_test'], eligibleLocations: ['dfw', 'remote_us'], totalYears: 4, hasDegree: false, hasClearance: false,
  gaps: ['x'], dealBreakers: ['night shift'], maxAgeDays: 45,
  skills: { sql: { level: 'intermediate', years: 4, evidence: 'SQL at a telecom' }, linux: { level: 'basic' } },
};
const draftOf = (p, over = {}) => ({ skills: p.skills, totalYears: p.totalYears, hasDegree: p.hasDegree, hasClearance: p.hasClearance, targetFamilies: p.targetFamilies, eligibleLocations: p.eligibleLocations, ...over });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-profile-'));
  const dir = path.join(root, 'data');
  const src = path.join(root, 'copilot', 'match-profile.json');
  fs.mkdirSync(path.dirname(src), { recursive: true });
  fs.writeFileSync(src, JSON.stringify(PROFILE));
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: src, matching: { showAt: 55 } }));
  return { root, dir, src, ps: profileStore({ dir, env: {} }), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('make it Clearlist\'s own: copies the file as version 1, points settings at it, leaves the source alone, is idempotent', () => {
  const { dir, src, ps, done } = setup();
  try {
    assert.equal(ps.status().owned, false);
    assert.throws(() => ps.save(draftOf(PROFILE)), /Clearlist's own/);
    const before = fs.readFileSync(src, 'utf8');
    const s = ps.adopt({ at: '2026-11-23T15:00:00.000Z' });
    assert.equal(s.owned, true);
    assert.equal(s.versions, 1);
    assert.equal(fs.readFileSync(src, 'utf8'), before, 'the original is only read');
    const settings = loadSettings({ dir, env: {} });
    assert.equal(path.resolve(settings.profilePath), path.resolve(path.join(dir, 'profile.json')));
    assert.equal(settings.matching.showAt, 55, 'other settings are kept');
    assert.deepEqual(loadProfile(settings), PROFILE, 'the daily run reads the same profile from its new home');
    assert.equal(ps.adopt().versions, 1, 'a second press does nothing');
    assert.match(ps.versions()[0].note, /Copied from/);
  } finally { done(); }
});

test('save: validated, keeps fields it does not edit, adds a version; restore adds a version too', () => {
  const { ps, done } = setup();
  try {
    ps.adopt();
    const r = ps.save(draftOf(PROFILE, { skills: { ...PROFILE.skills, networking: { level: 'basic', years: '1.25', evidence: '  VLANs in the lab  ' } }, totalYears: '4.5' }), { note: 'Added networking' });
    assert.equal(r.version, 2);
    assert.deepEqual(r.profile.skills.networking, { level: 'basic', years: 1.3, evidence: 'VLANs in the lab' });
    assert.equal(r.profile.totalYears, 4.5);
    assert.deepEqual([r.profile._comment, r.profile.gaps, r.profile.dealBreakers, r.profile.maxAgeDays], ['kept', ['x'], ['night shift'], 45]);
    assert.deepEqual(ps.current(), r.profile);
    const back = ps.restore(1);
    assert.equal(back.version, 3);
    assert.equal(ps.current().skills.networking, undefined);
    assert.deepEqual(ps.versions().map((v) => [v.version, v.note]), [[3, 'Restored version 1'], [2, 'Added networking'], [1, ps.versions()[2].note]]);
    assert.throws(() => ps.restore(9), /no version 9/);
    assert.throws(() => ps.restore('1'), /which version/);
  } finally { done(); }
});

test('apply previews a draft without writing anything', () => {
  const { dir, ps, done } = setup();
  try {
    ps.adopt();
    const before = fs.readFileSync(path.join(dir, 'profile.json'), 'utf8');
    const p = ps.apply(draftOf(PROFILE, { skills: { terraform: { level: 'basic' } } }));
    assert.deepEqual(Object.keys(p.skills), ['terraform']);
    assert.equal(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'), before);
    assert.equal(ps.versions().length, 1);
  } finally { done(); }
});

test('validation refuses what matching cannot use, with a reason', () => {
  const ok = draftOf(PROFILE);
  assert.doesNotThrow(() => validateDraft(ok));
  for (const [over, msg] of [
    [{ skills: [] }, /skills must be an object/],
    [{ skills: { cobol: { level: 'basic' } } }, /unknown skill "cobol"/],
    [{ skills: { __proto__: null, constructor: { level: 'basic' } } }, /unknown skill/],
    [{ skills: { sql: { level: 'expert' } } }, /level is basic/],
    [{ skills: { sql: { level: 'basic', years: -1 } } }, /years is a number/],
    [{ skills: { sql: { level: 'basic', years: true } } }, /years is a number/],
    [{ skills: { sql: { level: 'basic', years: 'four' } } }, /years is a number/],
    [{ skills: { sql: { level: 'basic', evidence: 5 } } }, /evidence must be text/],
    [{ totalYears: '' }, /years of work/], [{ totalYears: 99 }, /years of work/],
    [{ hasDegree: 'no' }, /degree is yes or no/],
    [{ targetFamilies: [] }, /at least one role/], [{ targetFamilies: ['astronaut'] }, /unknown role/],
    [{ eligibleLocations: ['mars'] }, /unknown place/],
  ]) assert.throws(() => validateDraft({ ...ok, ...over }), msg, JSON.stringify(over));
  assert.throws(() => validateDraft(null), /must be an object/);
  const long = validateDraft({ ...ok, skills: { sql: { level: 'basic', evidence: `${'x'.repeat(600)}\0` } } });
  assert.equal(long.skills.sql.evidence.length, 500);
  assert.deepEqual(validateDraft({ ...ok, targetFamilies: ['qa_test', 'qa_test'] }).targetFamilies, ['qa_test']);
});

test('adopt refuses a missing or broken source and an existing file it did not write', () => {
  const { dir, src, ps, done } = setup();
  try {
    fs.writeFileSync(src, '{not json');
    assert.throws(() => ps.adopt(), /not valid JSON/);
    fs.writeFileSync(src, JSON.stringify(PROFILE));
    fs.writeFileSync(path.join(dir, 'profile.json'), '{}');
    assert.throws(() => ps.adopt(), /already exists/);
    fs.rmSync(path.join(dir, 'profile.json'));
    fs.rmSync(src);
    assert.throws(() => ps.adopt(), /not found/);
  } finally { done(); }
});

test('review: Resume Copilot stays found after the copy; a crash mid-copy can be retried; gaps in versions are skipped', () => {
  const { dir, src, ps, done } = setup();
  try {
    fs.writeFileSync(path.join(path.dirname(src), 'copilot.db'), '');
    // A copy that stopped after writing profile.json: pressing again finishes it.
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
    const s = ps.adopt();
    assert.equal(s.owned, true);
    assert.equal(loadSettings({ dir, env: {} }).copilotDb, path.join(path.dirname(src), 'copilot.db'));
    // A missing version in the middle: the next one follows the highest.
    ps.save(draftOf(PROFILE));
    fs.rmSync(path.join(dir, 'profile-versions', '0001.json'));
    assert.equal(ps.save(draftOf(PROFILE, { totalYears: 5 })).version, 3);
    // A version with no profile in it is refused, and nothing changes.
    fs.writeFileSync(path.join(dir, 'profile-versions', '0002.json'), JSON.stringify({ version: 2 }));
    const before = fs.readFileSync(path.join(dir, 'profile.json'), 'utf8');
    assert.throws(() => ps.restore(2), /no profile in it/);
    assert.equal(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'), before);
  } finally { done(); }
});

test('review: adopt refuses when CLEARLIST_PROFILE chooses the file, and when a different profile.json is already there', () => {
  const { dir, root, ps, done } = setup();
  try {
    assert.throws(() => profileStore({ dir, env: { CLEARLIST_PROFILE: path.join(root, 'x.json') } }).adopt(), /CLEARLIST_PROFILE/);
    fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ other: true }));
    assert.throws(() => ps.adopt(), /already exists and differs/);
  } finally { done(); }
});

test('review: a failed version write leaves the current profile as it was; numbers must be plain', () => {
  const { dir, ps, done } = setup();
  try {
    ps.adopt();
    const before = fs.readFileSync(path.join(dir, 'profile.json'), 'utf8');
    fs.rmSync(path.join(dir, 'profile-versions'), { recursive: true }); fs.writeFileSync(path.join(dir, 'profile-versions'), 'not a folder'); // versions cannot be written
    assert.throws(() => ps.save(draftOf(PROFILE, { totalYears: 9 })));
    assert.equal(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'), before);
    assert.equal(fs.existsSync(path.join(dir, 'profile.json.next')), false);
    for (const y of [[], ' ', [7], '0x10', '1e2']) assert.throws(() => validateDraft(draftOf(PROFILE, { totalYears: y })), /years of work/, JSON.stringify(y));
    assert.equal(validateDraft(draftOf(PROFILE, { totalYears: ' 4.5 ' })).totalYears, 4.5);
  } finally { done(); }
});
