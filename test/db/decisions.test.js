import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, MIGRATIONS } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { runMatching, reasonGroup, localDate, groupLabel } from '../../server/matching/run.js';
import { loadSettings, saveSettings, loadProfile } from '../../server/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-decisions-'));
const PROFILE = {
  targetFamilies: ['app_support', 'qa_test'], skills: { sql: { level: 'intermediate', years: 4 } }, gaps: [],
  totalYears: 4, hasDegree: true, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};
const NOW = '2026-11-21T12:00:00.000Z';
const job = (id, over = {}) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title: 'Application Support Analyst',
  location: 'Dallas, TX', url: `https://x/${id}`, postedAt: '2026-11-18T00:00:00.000Z',
  description: 'Requirements\n- 3+ years supporting production applications with SQL\n- Experience with SQL queries\n- SQL reporting', ...over });

function seeded() {
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [
    job('1'), job('2', { title: 'Senior Application Support Analyst' }), job('3', { title: 'QA Analyst', location: 'Seattle, WA' }),
  ], '2026-11-20T00:00:00.000Z');
  return { store, emp };
}
const allJobs = (store) => store.openJobs({ locClasses: ['dfw', 'remote_us', 'us_other', 'unknown'], maxAgeDays: 90 });

test('later migrations upgrade a version-1 store with its data intact', () => {
  const dir = tmp();
  const file = path.join(dir, 's.db');
  const v1 = new DatabaseSync(file);
  v1.exec(MIGRATIONS[0].sql);
  v1.exec('PRAGMA user_version = 1');
  v1.prepare("INSERT INTO employers (slug, name, provenance, updated_at) VALUES ('acme', 'Acme', '{}', 'x')").run();
  v1.close();
  const store = openStore(file);
  assert.deepEqual(store.schema.applied, ['2 decisions', '3 applications', '4 careful closing', '5 resume used', '6 posting checks', '7 job feeds']);
  assert.equal(store.db.prepare('SELECT count(*) n FROM employers').get().n, 1);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runMatching gives every job a row and every hidden job exactly one group', () => {
  const { store } = seeded();
  const run = runMatching(allJobs(store), PROFILE, { now: NOW });
  assert.equal(run.rows.length, 3);
  const byTitle = Object.fromEntries(run.rows.map((r) => [store.db.prepare('SELECT title FROM sourced_jobs WHERE id = ?').get(r.jobId).title, r]));
  assert.equal(byTitle['Senior Application Support Analyst'].reasonGroup, 'rule:seniority');
  assert.equal(byTitle['QA Analyst'].reasonGroup, 'location');
  for (const r of run.rows) assert.equal(r.status === 'hidden', Boolean(r.reasonGroup));
  assert.equal(run.counts.hidden, Object.values(run.counts.byGroup).reduce((a, b) => a + b, 0));
  assert.equal(groupLabel('rule:seniority'), 'Seniority');
  assert.equal(reasonGroup({ status: 'hidden', reasons: ['score 40 is below 60'], rejectedBy: [] }).id, 'low-score');
  store.close();
});

test('showAt moves the line', () => {
  const { store } = seeded();
  const strict = runMatching(allJobs(store), PROFILE, { now: NOW, showAt: 100 });
  assert.equal(strict.counts.shown, 0);
  assert.ok(strict.counts.byGroup['low-score'] >= 1);
  store.close();
});

test('saveMatchRun replaces the same day, keeps other days and prunes old ones', () => {
  const { store } = seeded();
  const run = runMatching(allJobs(store), PROFILE, { now: NOW });
  store.saveMatchRun('2026-11-21', run.rows);
  store.saveMatchRun('2026-11-21', run.rows);
  store.saveMatchRun('2026-11-20', run.rows);
  store.saveMatchRun('2026-07-01', run.rows);
  const n = (d) => store.db.prepare('SELECT count(*) n FROM match_results WHERE run_date = ?').get(d).n;
  assert.equal(n('2026-11-21'), 3);
  store.saveMatchRun('2026-11-22', run.rows); // prunes anything older than 90 days before it
  assert.equal(n('2026-07-01'), 0);
  assert.equal(n('2026-11-20'), 3);
  assert.equal(store.latestRunDate(), '2026-11-22');
  const results = store.matchResults();
  assert.equal(results[0].status, 'shown');
  assert.ok(Array.isArray(results[0].reasons) && results[0].title);
  store.close();
});

test('actions: latest wins, cleared undoes, unknown is refused, and they follow a repost', () => {
  const { store, emp } = seeded();
  const key = allJobs(store).find((j) => j.title === 'Application Support Analyst').dedupe_key;
  store.recordAction({ dedupeKey: key, action: 'saved', at: '2026-11-21T10:00:00Z' });
  store.recordAction({ dedupeKey: key, action: 'not_for_me', reason: 'pay', at: '2026-11-21T10:01:00Z' });
  assert.equal(store.latestActions().get(key).action, 'not_for_me');
  store.recordAction({ dedupeKey: key, action: 'cleared' });
  assert.equal(store.latestActions().has(key), false);
  assert.equal(store.actionHistory(key).length, 3);
  assert.throws(() => store.recordAction({ dedupeKey: key, action: 'deleted' }), /unknown action/);
  store.recordAction({ dedupeKey: key, action: 'applied' });
  // The posting closes and comes back under a new id: same key, so the action still applies.
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('2', { title: 'Senior Application Support Analyst' })], '2026-11-21T00:00:00.000Z');
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('2', { title: 'Senior Application Support Analyst' })], '2026-11-22T00:00:00.000Z');
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('9')], '2026-11-23T00:00:00.000Z');
  const reposted = allJobs(store).find((j) => j.dedupe_key === key);
  assert.ok(reposted);
  assert.equal(store.latestActions([key]).get(key).action, 'applied');
  assert.ok(store.postingHistoryMany([key]).get(key).reposts >= 1);
  store.close();
});

test('settings: showAt and profilePath validated; saveSettings never writes a bad file', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ custom: { keep: 'me' }, rejectRules: { mainframe: { enabled: false } } }));
  const before = fs.readFileSync(file, 'utf8');
  assert.equal(loadSettings({ dir, env: {} }).matching.showAt, 60);
  assert.throws(() => saveSettings({ matching: { showAt: 101 } }, { dir, env: {} }), /showAt/);
  assert.throws(() => saveSettings({ rejectRules: { yearsAbove: { max: 'x' } } }, { dir, env: {} }), /yearsAbove/);
  assert.throws(() => saveSettings({ matching: { show: 50 } }, { dir, env: {} }), /matching\.show is not a setting/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  const saved = saveSettings({ matching: { showAt: 55 }, rejectRules: { yearsAbove: { max: 7 } } }, { dir, env: {} });
  assert.equal(saved.matching.showAt, 55);
  assert.equal(saved.rejectRules.mainframe.enabled, false); // merged, not replaced
  assert.equal(saved.rejectRules.yearsAbove.max, 7);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).custom, { keep: 'me' });
  assert.throws(() => loadProfile(loadSettings({ dir, env: {} })), /no profile/);
  const p = path.join(dir, 'profile.json');
  fs.writeFileSync(p, JSON.stringify(PROFILE));
  assert.equal(loadProfile(loadSettings({ dir, env: { CLEARLIST_PROFILE: p } })).totalYears, 4);
  fs.writeFileSync(p, '{}');
  assert.throws(() => loadProfile({ profilePath: p }), /missing targetFamilies/);
  assert.throws(() => saveSettings({ profilePath: '' }, { dir, env: {} }), /profilePath/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('localDate is the local calendar date', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    assert.equal(localDate('2026-11-21T05:30:00Z'), '2026-11-20'); // 11:30 PM in Dallas
    assert.equal(localDate('2026-11-21T06:30:00Z'), '2026-11-21');
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});

test('review cases: saveSettings validates the file without env overrides and merges per rule', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ rejectRules: { seniority: { enabled: false } } }));
  const env = { CLEARLIST_PROFILE: 'C:/p.json', CLEARLIST_BACKUP_COPY: 'D:/b' };
  assert.throws(() => saveSettings({ profilePath: '', backup: { copyTo: '' } }, { dir, env }), /profilePath|copyTo/);
  const saved = saveSettings({ rejectRules: { seniority: { levels: ['lead'] } } }, { dir, env: {} });
  assert.deepEqual(saved.rejectRules.seniority, { enabled: false, levels: ['lead'] });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rejectRules.seniority, { enabled: false, levels: ['lead'] });
  assert.throws(() => saveSettings({ backup: 'x' }, { dir, env: {} }), /backup must be an object/);
  fs.writeFileSync(file, 'null');
  assert.throws(() => loadSettings({ dir, env: {} }), /must be a JSON object/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('review cases: empty action lists, unknown job ids, duplicate keys and a closed copy after the run', () => {
  const { store, emp } = seeded();
  assert.equal(store.latestActions([]).size, 0);
  const key = allJobs(store)[0].dedupe_key;
  assert.throws(() => store.recordAction({ dedupeKey: key, jobId: 99999, action: 'saved' }), /FOREIGN KEY/);
  const jobs = allJobs(store);
  const run = runMatching([...jobs, jobs[0]], PROFILE, { now: NOW });
  assert.equal(run.rows.length, jobs.length);
  store.saveMatchRun('2026-11-21', run.rows);
  // The matched copy of job 1 closes and comes back under a new id: the page shows the open copy.
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('2', { title: 'Senior Application Support Analyst' }), job('3', { title: 'QA Analyst', location: 'Seattle, WA' })], '2026-11-21T00:00:00.000Z');
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('2', { title: 'Senior Application Support Analyst' }), job('3', { title: 'QA Analyst', location: 'Seattle, WA' })], '2026-11-22T00:00:00.000Z');
  store.syncBoardJobs(emp, 'greenhouse', 'lever', [], '2026-11-22T00:00:00.000Z');
  store.syncBoardJobs(emp, 'lever', 'acme', [makeJob({ ats: 'lever', boardKey: 'acme', externalId: 'x', company: 'Acme', title: 'Application Support Analyst', location: 'Dallas, TX', url: 'https://new/1', postedAt: '2026-11-22T00:00:00.000Z' })], '2026-11-22T00:00:00.000Z');
  const row = store.matchResults('2026-11-21').find((r) => r.title === 'Application Support Analyst');
  assert.equal(row.url, 'https://new/1');
  store.close();
});
