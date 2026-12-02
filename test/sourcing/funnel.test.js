import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { funnelReport, funnelMarkdown, provenanceSource } from '../../server/sourcing/funnel.js';

const T = '2026-12-02T14:00:00.000Z';

function seed() {
  const store = openStore(':memory:');
  const wiki = store.upsertEmployer({ slug: 'acme', name: 'Acme', provenance: [{ source: 'wikipedia' }, { source: 'sec-edgar-submissions' }] });
  const nat = store.upsertEmployer({ slug: 'remoteco', name: 'RemoteCo', provenance: { source: 'legacy-board-list' } });
  const b1 = store.upsertBoard(wiki, { ats: 'workday', boardKey: 'acme|wd1|ext', supported: true, discoveredVia: 'seed-hint' });
  const b2 = store.upsertBoard(nat, { ats: 'greenhouse', boardKey: 'remoteco', supported: true, discoveredVia: 'seed-hint' });
  store.upsertBoard(nat, { ats: 'lever', boardKey: 'old', supported: true, discoveredVia: 'seed-hint' }); // status 'new': not counted
  store.markBoard(b1.id, { status: 'ok', jobCount: 300 });
  store.markBoard(b2.id, { status: 'ok', jobCount: 40 });
  const j = (ats, key, id, title, location) => makeJob({ ats, boardKey: key, externalId: id, company: 'x', title, location, url: `https://x/${id}`, postedAt: T });
  store.syncBoardJobs(wiki, 'workday', 'acme|wd1|ext', [
    j('workday', 'acme|wd1|ext', 'a1', 'QA Analyst', 'Dallas, TX'),
    j('workday', 'acme|wd1|ext', 'a2', 'Senior SRE', 'Irving, TX'),
    j('workday', 'acme|wd1|ext', 'a3', 'DevOps Engineer', 'Bangalore, India'),
  ], T);
  store.syncBoardJobs(nat, 'greenhouse', 'remoteco', [
    j('greenhouse', 'remoteco', 'g1', 'Support Engineer', 'Remote - US'),
    j('greenhouse', 'remoteco', 'g2', 'Site Reliability Engineer', 'Seattle, WA'),
  ], T);
  const id = (ext) => store.db.prepare('SELECT id, dedupe_key FROM sourced_jobs WHERE external_id = ?').get(ext);
  const match = store.db.prepare(`INSERT INTO match_results (run_date, dedupe_key, job_id, engine_version, status, score, confidence, reason_group, reasons, rejected_by, shown_because, watch_out, created_at)
    VALUES (?, ?, ?, 1, ?, 70, 'high', ?, '[]', '[]', '[]', '[]', ?)`);
  const m = (date, ext, status, group = null) => { const r = id(ext); match.run(date, r.dedupe_key, r.id, status, group, T); };
  // a1 shown on 11-30 and again on 12-02 (counts as new only on 11-30); g1 first shown 12-02.
  m('2026-11-30', 'a1', 'shown');
  m('2026-12-02', 'a1', 'shown');
  m('2026-12-02', 'g1', 'shown');
  m('2026-12-02', 'a2', 'hidden', 'rule:seniority');
  m('2026-12-02', 'a3', 'hidden', 'location');
  m('2026-12-02', 'g2', 'hidden', 'location');
  store.db.prepare("UPDATE sourced_jobs SET check_state = 'live' WHERE external_id = 'a1'").run();
  store.db.prepare("UPDATE sourced_jobs SET check_state = 'dead' WHERE external_id = 'g1'").run();
  store.db.prepare("INSERT INTO sourcing_runs (run_id, started_at, finished_at, stats) VALUES ('r1', '2026-12-02T14:00:00.000Z', '2026-12-02T14:40:00.000Z', ?)").run(
    JSON.stringify({ totals: { employers: 2, boards: { ok: 2 }, fetched: 340, relevant: 5, eligible: 3 }, http: { requests: 12 } })
  );
  store.db.prepare("INSERT INTO sourcing_runs (run_id, started_at) VALUES ('r2', '2026-12-02T15:00:00.000Z')").run();
  return store;
}

test('provenanceSource reads the first source of an array or object, and survives junk', () => {
  assert.equal(provenanceSource('[{"source":"wikipedia"},{"source":"x"}]'), 'wikipedia');
  assert.equal(provenanceSource('{"source":"legacy-board-list"}'), 'legacy-board-list');
  assert.equal(provenanceSource('{}'), 'unknown');
  assert.equal(provenanceSource('not json'), 'unknown');
  assert.equal(provenanceSource(null), 'unknown');
});

test('funnel report counts each stage by employer source and by ATS', () => {
  const store = seed();
  const r = funnelReport(store.db, { days: 12 });
  assert.equal(r.runDate, '2026-12-02');
  assert.equal(r.window.since, '2026-11-21');
  assert.deepEqual(
    { ...r.totals, hidden: { ...r.totals.hidden }, newShownByDay: { ...r.totals.newShownByDay } },
    { employers: 2, boardsOk: 2, postings: 340, openRelevant: 5, openEligible: 3, shown: 2, shownNotGone: 1, hidden: { 'rule:seniority': 1, location: 2 }, distinctShown: 2, newShownByDay: { '2026-11-30': 1, '2026-12-02': 1 } }
  );
  const wiki = r.bySource.wikipedia;
  assert.deepEqual([wiki.boardsOk, wiki.postings, wiki.openRelevant, wiki.openEligible, wiki.shown], [1, 300, 3, 2, 1]);
  assert.deepEqual({ ...wiki.hidden }, { 'rule:seniority': 1, location: 1 });
  assert.equal(wiki.shownPerEligible, 0.5);
  assert.equal(wiki.shownPerBoard, 1);
  const gh = r.byAts.greenhouse;
  assert.deepEqual([gh.boardsOk, gh.openEligible, gh.shown], [1, 1, 1]);
  assert.equal(r.byAts.lever, undefined, 'a board never read ok is not counted');
  assert.deepEqual({ ...r.locations }, { dfw: 2, non_us: 1, remote_us: 1, us_other: 1 });
  assert.deepEqual({ ...r.checks }, { dead: 1, live: 1 });
  assert.deepEqual(r.runs.map((x) => [x.runId, x.minutes, x.fetched, x.requests]), [['r1', 40, 340, 12], ['r2', null, null, null]]);
  assert.equal(r.tables.sourced_jobs, 5);
});

test('a window that starts after a job was first shown does not count it as new', () => {
  const store = seed();
  const r = funnelReport(store.db, { days: 1 });
  assert.deepEqual({ ...r.totals.newShownByDay }, { '2026-12-02': 1 });
  assert.equal(r.totals.distinctShown, 2);
});

test('an empty store reports zeros instead of failing', () => {
  const store = openStore(':memory:');
  const r = funnelReport(store.db);
  assert.equal(r.runDate, null);
  assert.equal(r.totals.shown, 0);
  assert.deepEqual(r.runs, []);
  assert.match(funnelMarkdown(r), /no match run yet/);
});

test('markdown names every group and the store size', () => {
  const md = funnelMarkdown(funnelReport(seed().db), { dbBytes: 2 * 1048576 });
  for (const s of ['## By employer source', '| wikipedia | 1 | 300 |', '| legacy-board-list |', '| greenhouse |', 'File size 2.0 MB', 'rule:seniority 1', '| r2 | unfinished |']) assert.ok(md.includes(s), s);
});

test('a match whose copy closed but whose job is open on another board counts on the open copy, as the page does', () => {
  const store = openStore(':memory:');
  const e = store.upsertEmployer({ slug: 'acme', name: 'Acme', provenance: { source: 'wikipedia' } });
  const mk = (ats, id) => makeJob({ ats, boardKey: 'acme', externalId: id, company: 'Acme', title: 'QA Analyst', location: 'Dallas, TX', url: `https://x/${id}`, postedAt: T });
  store.syncBoardJobs(e, 'greenhouse', 'acme', [mk('greenhouse', 'c1')], T);
  store.syncBoardJobs(e, 'ashby', 'acme', [mk('ashby', 'c2')], T);
  const c1 = store.db.prepare("SELECT id, dedupe_key FROM sourced_jobs WHERE external_id = 'c1'").get();
  store.db.prepare("INSERT INTO match_results (run_date, dedupe_key, job_id, engine_version, status, score, confidence, reason_group, reasons, rejected_by, shown_because, watch_out, created_at) VALUES ('2026-12-02', ?, ?, 1, 'shown', 70, 'high', NULL, '[]', '[]', '[]', '[]', ?)").run(c1.dedupe_key, c1.id, T);
  let r = funnelReport(store.db);
  assert.equal(r.totals.openRelevant, 1, 'two open copies of one job count once');
  assert.equal(r.byAts.greenhouse.shown, 1, 'while both are open, the first copy carries it');
  store.db.prepare("UPDATE sourced_jobs SET closed_at = ? WHERE external_id = 'c1'").run(T);
  r = funnelReport(store.db);
  assert.equal(r.totals.shownNotGone, 1);
  assert.equal(r.byAts.ashby.shown, 1);
  assert.equal(r.byAts.greenhouse?.shown ?? 0, 0);
});

test('a store from before posting checks (no check_state column) still reports', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE employers (id INTEGER PRIMARY KEY, provenance TEXT);
    CREATE TABLE employer_boards (employer_id INTEGER, ats TEXT, status TEXT, last_job_count INTEGER);
    CREATE TABLE sourced_jobs (id INTEGER PRIMARY KEY, employer_id INTEGER, ats TEXT, loc_class TEXT, dedupe_key TEXT, closed_at TEXT);
    CREATE TABLE match_results (run_date TEXT, dedupe_key TEXT, job_id INTEGER, status TEXT, reason_group TEXT);
    INSERT INTO employers VALUES (1, '{"source":"wikipedia"}');
    INSERT INTO sourced_jobs VALUES (1, 1, 'lever', 'dfw', 'k', '2026-12-01');
    INSERT INTO match_results VALUES ('2026-12-02', 'k', 1, 'shown', NULL);`);
  const r = funnelReport(db);
  assert.equal(r.checks, null);
  assert.deepEqual([r.totals.shown, r.totals.shownNotGone], [1, 0]);
});
