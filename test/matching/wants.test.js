import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateWants, applyWants, seedWants } from '../../server/matching/wants.js';
import { wantsStore } from '../../server/wants-store.js';
import { hardFilterReasons } from '../../server/matching/engine.js';
import { annualPayRange, annualPay } from '../../server/matching/pay.js';

const good = { targetFamilies: ['qa_test', 'app_support'], eligibleLocations: ['dfw'], hasClearance: false, payFloor: '60,000', avoidTitles: 'Help Desk\nhelp desk\n', dealBreakers: ['24/7 on-call'], maxAgeDays: '30', skillLevels: { sql: 'intermediate' } };

test('What you want is checked strictly, cleaned and deduplicated', () => {
  const w = validateWants(good);
  assert.deepEqual(w.targetFamilies, ['qa_test', 'app_support'], 'order kept');
  assert.equal(w.payFloor, 60000);
  assert.deepEqual(w.avoidTitles, ['Help Desk'], 'one per line, duplicates ignoring case dropped');
  assert.equal(w.maxAgeDays, 30);
  assert.equal(validateWants({ ...good, payFloor: '' }).payFloor, null);
  for (const [k, v, msg] of [['targetFamilies', [], /at least one role type/], ['targetFamilies', ['astronaut'], /unknown role type/], ['eligibleLocations', ['mars'], /unknown place/],
    ['hasClearance', 'no', /yes or no/], ['payFloor', 5, /20,000/], ['payFloor', 'lots', /20,000/], ['dealBreakers', ['x'], /2 to 80/], ['maxAgeDays', 400, /1 to 90/],
    ['skillLevels', { sql: 'guru' }, /basic, intermediate or advanced/], ['skillLevels', { cobol: 'basic' }, /unknown skill/]]) {
    assert.throws(() => validateWants({ ...good, [k]: v }), msg, `${k}=${JSON.stringify(v)}`);
  }
});

test('applyWants sets levels only where your résumé states none, and never adds a skill', () => {
  const profile = { skills: { sql: { level: 'basic' }, linux: { level: 'basic' } }, gaps: [], targetFamilies: ['app_support'], eligibleLocations: ['dfw'], totalYears: 4, hasDegree: false, hasClearance: false, dealBreakers: [] };
  const rows = [{ id: 'sql', levelFrom: 'not stated' }, { id: 'linux', levelFrom: 'your words' }];
  const w = validateWants({ ...good, skillLevels: { sql: 'advanced', linux: 'advanced', python: 'advanced' } });
  const out = applyWants(profile, rows, w);
  assert.equal(out.skills.sql.level, 'advanced');
  assert.equal(out.skills.linux.level, 'basic', 'your own words win');
  assert.equal(out.skills.python, undefined, 'a level never adds a skill');
  assert.deepEqual(out.targetFamilies, ['qa_test', 'app_support']);
  assert.equal(out.payFloor, 60000);
  assert.equal(profile.skills.sql.level, 'basic', 'the input is not changed');
});

test('a first draft comes from your versions and the old profile, and passes the check once places are set', () => {
  const built = { families: [{ family: 'app_support' }, { family: 'qa_test' }], skills: [{ id: 'sql', levelFrom: 'not stated' }, { id: 'linux', levelFrom: 'your words' }] };
  const seed = seedWants(built, { targetFamilies: ['qa_test'], eligibleLocations: ['dfw', 'remote_us'], skills: { sql: { level: 'intermediate' }, linux: { level: 'advanced' } }, dealBreakers: ['clearance required'], maxAgeDays: 45 });
  assert.deepEqual(seed.targetFamilies, ['qa_test', 'app_support']);
  assert.deepEqual(seed.skillLevels, { sql: 'intermediate' });
  assert.doesNotThrow(() => validateWants(seed));
  assert.doesNotThrow(() => validateWants(seedWants(built, null)), 'a new person gets a usable draft too');
});

test('the wants file: missing is null, damaged throws, saves keep ten backups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-wants-'));
  const s = wantsStore({ dir });
  assert.equal(s.load(), null);
  for (let i = 0; i < 13; i++) s.save(good, { at: `2026-11-27T10:00:${String(i).padStart(2, '0')}.000Z` });
  assert.equal(s.load().payFloor, 60000);
  assert.equal(fs.readdirSync(dir).filter((n) => n.startsWith('wants.json.bak-')).length, 10);
  assert.throws(() => s.save({ ...good, maxAgeDays: 0 }), /1 to 90/);
  assert.equal(s.load().maxAgeDays, 30, 'a refused save changes nothing');
  fs.writeFileSync(s.path, '{ nope');
  assert.throws(() => s.load(), /not valid JSON/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('titles you avoid hide by the title only, as a whole phrase; the pay floor hides only listed pay below it', () => {
  const profile = { eligibleLocations: ['dfw'], targetFamilies: ['app_support', 'tech_support'], dealBreakers: [], gaps: [], avoidTitles: ['Help Desk'], payFloor: 60000 };
  const job = (title, description = '') => ({ title, description, loc_class: 'dfw', posted_at: '2026-11-26T00:00:00Z', company: 'Acme' });
  const now = '2026-11-27T00:00:00Z';
  assert.ok(hardFilterReasons(job('Help Desk Analyst'), profile, now).some((r) => /a title you avoid$/.test(r)));
  assert.ok(!hardFilterReasons(job('Application Support Analyst', 'Our help desk team...'), profile, now).some((r) => /avoid/.test(r)), 'the description does not count');
  assert.ok(!hardFilterReasons(job('Helpdesking Support Engineer'), profile, now).some((r) => /avoid/.test(r)), 'whole phrase only');
  assert.ok(hardFilterReasons(job('Application Support Analyst', 'Pay: $40,000 - $50,000 per year'), profile, now).some((r) => /below your pay floor$/.test(r)));
  assert.ok(!hardFilterReasons(job('Application Support Analyst', 'Pay: $50,000 - $70,000 per year'), profile, now).some((r) => /pay floor/.test(r)), 'the top of the range clears it');
  assert.ok(!hardFilterReasons(job('Application Support Analyst', 'Competitive pay'), profile, now).some((r) => /pay floor/.test(r)), 'unlisted pay never hides');
  const plain = { ...profile }; delete plain.avoidTitles; delete plain.payFloor;
  assert.deepEqual(hardFilterReasons(job('Help Desk Analyst', '$20 per hour'), plain, now).filter((r) => /avoid|pay floor/.test(r)), [], 'a profile without them is unchanged');
});

test('pay ranges read both ends; the old single figure is unchanged', () => {
  assert.deepEqual(annualPayRange('$25 - $32 per hour'), { lo: 52000, hi: 66560, mid: 59280 });
  assert.equal(annualPay('$72,000 - $95,000'), 83500);
  assert.equal(annualPay('$65-85k'), 75000);
  assert.equal(annualPayRange('$12'), null);
});

test('the pay floor reads every pay figure, skips bonuses, and never hides open-ended pay (review cases)', () => {
  const profile = { eligibleLocations: ['dfw'], targetFamilies: ['app_support'], dealBreakers: [], gaps: [], payFloor: 60000 };
  const now = '2026-11-27T00:00:00Z';
  const hidden = (d) => hardFilterReasons({ title: 'Application Support Analyst', description: d, loc_class: 'dfw', posted_at: '2026-11-26T00:00:00Z', company: 'Acme' }, profile, now).some((r) => /pay floor/.test(r));
  for (const d of ['We offer a $50,000 sign-on bonus. Salary range: $90,000 - $110,000 per year.', 'Up to $25,000 in tuition assistance. Salary $85,000 - $95,000.',
    '$20,000 sign-on bonus! Pay $70,000-$80,000', 'Salary $50K+', '$50,000+ DOE', 'Starting from $50,000 per year', '$28.85/hour - $33/hour']) assert.equal(hidden(d), false, d);
  for (const d of ['Pay: $40,000 - $50,000 per year', '$25 - $26 an hour', 'Salary $45,000 - $52,000. $5,000 relocation bonus.']) assert.equal(hidden(d), true, d);
  assert.equal(hidden('Pay $20.00 per hour. Annual salary range $90,000 - $100,000.'), false, 'one figure above the floor keeps it');
});

test('pay floor and short phrases a person would type are accepted; the first draft always saves', () => {
  for (const v of ['$60k', '60k', '60000.00', '60 000', '60,000/yr', 60000]) assert.equal(validateWants({ ...good, payFloor: v }).payFloor, 60000, String(v));
  assert.deepEqual(validateWants({ ...good, avoidTitles: ['QA', 'IT'], dealBreakers: ['C2C'] }).dealBreakers, ['C2C']);
  const seed = seedWants({ families: [{ family: 'app_support' }], skills: [] }, { dealBreakers: ['C2C', 'x'.repeat(120)], eligibleLocations: ['dfw'] });
  assert.doesNotThrow(() => validateWants(seed));
});
