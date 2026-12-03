import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';

const job = (id, over = {}) =>
  makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title: 'QA Analyst', location: 'Dallas, TX', url: `https://x/${id}`, postedAt: new Date().toISOString(), ...over });

function setup() {
  const store = openStore(':memory:');
  const employerId = store.upsertEmployer({ slug: 'acme', name: 'Acme', domain: 'acme.test', provenance: { source: 'test' } });
  return { store, employerId };
}

test('employer upsert is idempotent and keeps provenance', () => {
  const { store, employerId } = setup();
  const again = store.upsertEmployer({ slug: 'acme', name: 'Acme Inc', domain: 'acme.test', provenance: { source: 'test2' } });
  assert.equal(again, employerId);
  const row = store.db.prepare('SELECT name, provenance FROM employers').get();
  assert.equal(row.name, 'Acme Inc');
  assert.equal(JSON.parse(row.provenance).source, 'test2');
});

const at = (d, h = 14) => `2026-11-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;
const row = (store, id) => store.db.prepare('SELECT closed_at, closed_reason, missing_since, first_seen_at FROM sourced_jobs WHERE external_id = ?').get(id);

test('sync inserts and refreshes; a job missing once is only marked, and closes on the next day\'s read', () => {
  const { store, employerId } = setup();
  let r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(1));
  assert.deepEqual(r, { inserted: 2, updated: 0, closed: 0, filtered: 0, missing: 0, held: false });

  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(2));
  assert.deepEqual([r.closed, r.missing], [0, 1], 'missing once: still open');
  assert.deepEqual([row(store, '2').closed_at, row(store, '2').missing_since], [null, at(2)]);
  // A second read the same day (a retry) does not close it either.
  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(2, 18));
  assert.equal(r.closed, 0);

  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(3));
  assert.equal(r.closed, 1);
  assert.deepEqual([row(store, '2').closed_at, row(store, '2').closed_reason], [at(3), null]);

  // A job that comes back is reopened, and first_seen is preserved.
  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(4));
  assert.deepEqual([r.updated, r.closed], [2, 0]);
  assert.deepEqual([row(store, '2').closed_at, row(store, '2').first_seen_at], [null, at(1)]);
});

test('a job that shows up again before closing just clears its missing mark', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(2));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(3));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(4));
  assert.deepEqual([row(store, '2').closed_at, row(store, '2').missing_since], [null, at(4)], 'the clock starts again');
  const events = store.db.prepare("SELECT event FROM job_events j JOIN sourced_jobs s ON s.id = j.job_id WHERE s.external_id = '2'").all().map((e) => e.event);
  assert.deepEqual(events, ['opened'], 'a blip is not a close and reopen');
});

test('a job still listed but set aside by the title rules is filtered, never closed or reopened', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(1));
  // Job 2 is still on the board (it is in `seen`) but no longer relevant.
  const r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(2), { seen: ['1', '2'] });
  assert.deepEqual([r.closed, r.filtered, r.missing], [0, 1, 0]);
  assert.deepEqual([row(store, '2').closed_at, row(store, '2').closed_reason], [at(2), 'filtered']);
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(3));
  assert.equal(row(store, '2').closed_reason, null);
  const events = store.db.prepare("SELECT event FROM job_events j JOIN sourced_jobs s ON s.id = j.job_id WHERE s.external_id = '2'").all().map((e) => e.event);
  assert.deepEqual(events, ['opened', 'filtered'], 'coming back after a filter is not a reopen');
  // A filtered copy does not make a new ID for the same role count as a repost.
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(4), { seen: ['1', '2'] });
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('9', { title: 'SRE' })], at(5), { seen: ['1', '2', '9'] });
  const nine = store.db.prepare("SELECT event FROM job_events j JOIN sourced_jobs s ON s.id = j.job_id WHERE s.external_id = '9'").get().event;
  assert.equal(nine, 'opened');
});

test('a partial read only closes after 5 missed reads over a week', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], at(1));
  const partial = { complete: false };
  const read = (d) => store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(d), partial).closed;
  assert.deepEqual([2, 3, 4, 5].map(read), [0, 0, 0, 0]);
  assert.equal(read(8), 0, '5 missed reads, but only 6 days');
  assert.equal(read(9), 1, '6 missed reads over 7 days');
});

test('two partial reads a week apart close nothing: a gap in Clearlist\'s reading is not a closure', () => {
  const { store, employerId } = setup();
  const all = ['QA Analyst', 'SRE', 'Support Engineer'].map((t, i) => job(String(i), { title: t }));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', all, at(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], at(2), { complete: false });
  assert.equal(store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], at(10), { complete: false }).closed, 0);
});

test('a role taken down and posted again under a new ID before the old copy closed is a repost', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], at(2));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('2')], at(3));
  const events = store.db.prepare('SELECT s.external_id, j.event FROM job_events j JOIN sourced_jobs s ON s.id = j.job_id ORDER BY j.rowid').all().map((e) => `${e.external_id}:${e.event}`);
  assert.deepEqual(events, ['1:opened', '2:reposted', '1:closed']);
});

test('a job read under another of its IDs (aliases) updates the stored row, and a filtered alias is not a closure', () => {
  const { store, employerId } = setup();
  const wd = (id, over = {}) => job(id, { ats: 'workday', boardKey: 'acme|wd1|Ext', ...over });
  store.syncBoardJobs(employerId, 'workday', 'acme|wd1|Ext', [wd('REQ_25_27687')], at(1));
  // Next day the sitemap names it 27687 and lists the detail id as an alias.
  const r = store.syncBoardJobs(employerId, 'workday', 'acme|wd1|Ext', [{ ...wd('27687'), aliases: ['REQ_25_27687', '27687'] }], at(2));
  assert.deepEqual([r.inserted, r.updated, r.missing], [0, 1, 0]);
  // Then its title is set aside: the rejection carries the alias in seen.
  const f = store.syncBoardJobs(employerId, 'workday', 'acme|wd1|Ext', [], at(3), { seen: ['27687', 'REQ_25_27687'] });
  assert.deepEqual([f.filtered, f.closed], [1, 0]);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs').get().n, 1);
});

test('a read that would close half a board (5 or more) closes nothing that day', () => {
  const { store, employerId } = setup();
  const titles = ['QA Analyst', 'SRE', 'Support Engineer', 'Data Analyst', 'Systems Administrator', 'Network Engineer', 'DevOps Engineer', 'Cloud Engineer', 'Help Desk Technician', 'Database Administrator'];
  const all = titles.map((t, i) => job(String(i), { title: t }));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', all, at(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', all.slice(0, 4), at(2));
  const r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', all.slice(0, 4), at(3));
  assert.deepEqual([r.closed, r.held, r.missing], [0, true, 6]);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL').get().n, 10);
  // Four of ten is under half: those close normally.
  const { store: s2, employerId: e2 } = setup();
  s2.syncBoardJobs(e2, 'greenhouse', 'acme', all, at(1));
  s2.syncBoardJobs(e2, 'greenhouse', 'acme', all.slice(0, 6), at(2));
  assert.deepEqual([s2.syncBoardJobs(e2, 'greenhouse', 'acme', all.slice(0, 6), at(3)).closed], [4]);
  // Held again each day; after 5 missed reads over a week they close: no longer one bad read.
  for (const d of [4, 5, 6]) assert.equal(store.syncBoardJobs(employerId, 'greenhouse', 'acme', all.slice(0, 4), at(d)).held, true);
  assert.equal(store.syncBoardJobs(employerId, 'greenhouse', 'acme', all.slice(0, 4), at(9)).closed, 6);
});

test('sync on one board never closes another board\'s jobs', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], '2026-11-01T00:00:00.000Z');
  store.syncBoardJobs(employerId, 'lever', 'acme', [], '2026-11-02T00:00:00.000Z');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE closed_at IS NULL').get().n, 1);
});

test('openJobs filters by location class and age, and returns one row per dedupe key', () => {
  const { store, employerId } = setup();
  const old = new Date(Date.now() - 90 * 86400000).toISOString();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [
    job('1'),
    job('2', { location: 'Chicago, IL' }),
    job('3', { title: 'SRE', postedAt: old }),
    job('4', { title: 'Support Engineer', location: 'Remote - US' }),
  ]);
  // Same req cross-posted on a second board: same company/title/location.
  store.syncBoardJobs(employerId, 'workday', 'acme|wd1|Ext', [job('JR1', { ats: 'workday', boardKey: 'acme|wd1|Ext' })]);

  const open = store.openJobs({ maxAgeDays: 45 });
  const titles = open.map((j) => `${j.ats}:${j.title}`).sort();
  assert.deepEqual(titles, ['greenhouse:QA Analyst', 'greenhouse:Support Engineer']);
});

test('board upsert and status tracking', () => {
  const { store, employerId } = setup();
  const b = store.upsertBoard(employerId, { ats: 'workday', boardKey: 'acme|wd1|Ext', supported: true, discoveredVia: 'seed-hint' });
  store.markBoard(b.id, { status: 'error', error: 'HTTP 401' });
  store.upsertBoard(employerId, { ats: 'icims', boardKey: 'careers-acme', supported: false, discoveredVia: 'discovery' });
  const boards = store.boardsFor(employerId);
  assert.equal(boards.length, 2);
  assert.equal(boards[0].status, 'error');
  assert.equal(boards[1].status, 'unsupported');
});

test('a board whose ATS gains an adapter becomes fetchable on the next upsert', () => {
  const { store, employerId } = setup();
  store.upsertBoard(employerId, { ats: 'jobvite', boardKey: 'acme', supported: false, discoveredVia: 'discovery' });
  const b = store.upsertBoard(employerId, { ats: 'jobvite', boardKey: 'acme', supported: true, discoveredVia: 'discovery' });
  assert.equal(b.supported, 1);
  assert.equal(b.status, 'new');
});

test('rejections: upserted per posting; non-near-misses expire after 30 days, near-misses stay', () => {
  const { store, employerId } = setup();
  const rej = (id, nearMiss) => ({ externalId: id, title: `T${id}`, location: 'Dallas, TX', url: `https://x/${id}`, reason: 'no target role family', nearMiss });
  store.syncBoardRejections(employerId, 'greenhouse', 'acme', [rej('1', false), rej('2', true)], '2026-10-01T00:00:00.000Z');
  const again = store.syncBoardRejections(employerId, 'greenhouse', 'acme', [rej('3', false)], '2026-11-15T00:00:00.000Z');
  assert.deepEqual(again, { stored: 1, expired: 1 });
  const rows = store.db.prepare('SELECT external_id, near_miss FROM rejections ORDER BY external_id').all();
  assert.deepEqual(rows.map((r) => r.external_id), ['2', '3']);
});

test('job history: opened, closed, reopened, and reposted under a new ID', () => {
  const { store, employerId } = setup();
  const day = (d) => `2026-11-${String(d).padStart(2, '0')}T00:00:00.000Z`;
  // Each disappearance spans two reads: the first marks the job missing, the next day's closes it.
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], day(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], day(2));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], day(3));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], day(4));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], day(5));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [], day(6));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('2')], day(7)); // same title and city, new ID

  const { events, reposts } = store.postingHistory(job('1').dedupeKey, { asOf: day(8) });
  assert.deepEqual(events.map((e) => `${e.external_id}:${e.event}`), ['1:opened', '1:closed', '1:reopened', '1:closed', '2:reposted']);
  assert.equal(reposts, 2);
  assert.equal(store.postingHistory(job('1').dedupeKey, { asOf: day(9), days: 1 }).reposts, 0, 'older than the window');
});

test('a read is complete only from a full feed (or an adapter that says so) and not much shorter than the last one', async () => {
  const { readIsComplete } = await import('../../server/sourcing/pipeline.js');
  assert.equal(readIsComplete('greenhouse', { total: 50 }, 50), true);
  assert.equal(readIsComplete('eightfold', { total: 50 }, 50), false, 'search adapters are partial unless they say otherwise');
  assert.equal(readIsComplete('workday', { total: 50, complete: true }, 50), true);
  assert.equal(readIsComplete('workday', { total: 120, complete: false }, 304), false);
  assert.equal(readIsComplete('greenhouse', { total: 120 }, 304), false, 'Citi: 304 to 120 in one read');
  assert.equal(readIsComplete('greenhouse', { total: 10 }, 19), true, 'small boards swing; no short-read rule under 20');
  assert.equal(readIsComplete('greenhouse', { total: 50 }, null), true);
  // A board that really shrank: the smaller size repeats, so it is complete (and the new baseline).
  assert.equal(readIsComplete('greenhouse', { total: 60 }, 100, 100), false, 'first short read');
  assert.equal(readIsComplete('greenhouse', { total: 62 }, 100, 60), true, 'the same size again');
  assert.equal(readIsComplete('greenhouse', { total: 30 }, 100, 60), false, 'a different short size');
});

test('migration 4 marks earlier closures of still-listed jobs as filtered and keeps the last good board size', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate } = await import('../../server/db/migrations.js');
  const { MIGRATIONS } = await import('../../server/sourcing/store.js');
  const db = new DatabaseSync(':memory:');
  migrate(db, MIGRATIONS.slice(0, 3));
  db.exec("INSERT INTO employers (id, slug, name, provenance, updated_at) VALUES (1, 'a', 'A', '{}', 'x')");
  db.exec("INSERT INTO employer_boards (employer_id, ats, board_key, supported, status, last_job_count, discovered_via) VALUES (1, 'greenhouse', 'a', 1, 'ok', 40, 'seed')");
  const ins = db.prepare("INSERT INTO sourced_jobs (ats, board_key, external_id, title, url, dedupe_key, first_seen_at, last_seen_at, closed_at) VALUES ('greenhouse', 'a', ?, 'T', 'u', ?, 'x', 'x', ?)");
  ins.run('kept', 'k1', '2026-11-21T14:00:00Z');
  ins.run('gone', 'k2', '2026-11-21T14:00:00Z');
  db.exec("INSERT INTO rejections (ats, board_key, external_id, title, reason, near_miss, first_seen_at, last_seen_at) VALUES ('greenhouse', 'a', 'kept', 'T', 'r', 0, '2026-11-21T14:00:00Z', '2026-11-22T14:00:00Z')");
  migrate(db, MIGRATIONS);
  const reasons = db.prepare('SELECT external_id, closed_reason FROM sourced_jobs ORDER BY external_id').all().map((r) => `${r.external_id}:${r.closed_reason}`);
  assert.deepEqual(reasons, ['gone:null', 'kept:filtered']);
  assert.equal(db.prepare('SELECT good_total FROM employer_boards').get().good_total, 40);
});

test('listing signals: reposts in 90 days, reopenings only after a week away, and the board state', async () => {
  const { listingSignals } = await import('../../server/sourcing/reads.js');
  const { store, employerId } = setup();
  const b = store.upsertBoard(employerId, { ats: 'greenhouse', boardKey: 'acme', supported: true, discoveredVia: 'seed-hint' });
  // Job 1: missing on the 2nd, closed on the 3rd, back on the 12th (9 days away): a long reopening.
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('5', { title: 'SRE' })], at(1));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('5', { title: 'SRE' })], at(2));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('5', { title: 'SRE' })], at(3));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('5', { title: 'SRE' })], at(12));
  // Job 5: closed on the 14th, back on the 16th (2 days away): not counted. Then reposted under a new ID.
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(13));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(14));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('5', { title: 'SRE' })], at(16));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(17));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], at(18));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('6', { title: 'SRE' })], at(19));
  store.markBoard(b.id, { status: 'error', error: 'HTTP 404' });
  const k1 = job('1').dedupeKey, k5 = job('5', { title: 'SRE' }).dedupeKey;
  const s = listingSignals(store.db, [k1, k5, 'nope'], at(20));
  assert.deepEqual([s.get(k1).long_reopens, s.get(k1).reposts], [1, 0]);
  assert.deepEqual([s.get(k5).long_reopens, s.get(k5).reposts], [0, 1]);
  assert.equal(s.get(k5).last_seen_at, at(19), 'the open copy (the repost)');
  assert.equal(s.get(k1).board_status, 'error');
  assert.equal(s.get('nope').last_seen_at, null);
  assert.equal(listingSignals(store.db, [k5], '2027-03-01T00:00:00.000Z').get(k5).reposts, 0, 'older than 90 days');
});

test('coverage: each employer counted once; the unread ones get one plain reason and a place to look', async () => {
  const { coverage } = await import('../../server/sourcing/reads.js');
  const store = openStore(':memory:');
  const emp = (slug, domain = `${slug}.test`) => store.upsertEmployer({ slug, name: slug.toUpperCase(), domain, provenance: { source: 'test' } });
  const board = (e, ats, key, status, error = null, url = null) => {
    const b = store.upsertBoard(e, { ats, boardKey: key, supported: true, discoveredVia: 'seed-hint', url });
    store.markBoard(b.id, { status, error });
  };
  const read = emp('read'); board(read, 'greenhouse', 'read', 'ok'); board(read, 'lever', 'read', 'error', 'HttpError: HTTP 404 for x');
  board(emp('blocked'), 'workday', 'b', 'error', 'HttpError: HTTP 401 for x');
  board(emp('busy'), 'workday', 'c', 'error', 'HttpError: HTTP 429 for x');
  board(emp('moved'), 'greenhouse', 'd', 'error', 'HttpError: HTTP 404 for x');
  board(emp('sitemap'), 'sitemap', 'https://sitemap.test', 'empty', 'no sitemap URLs found');
  emp('nothing', null);
  const c = coverage(store.db);
  assert.deepEqual([c.total, c.read], [6, 1], 'an employer with one working board is read, whatever its other boards say');
  assert.deepEqual(Object.fromEntries(c.notRead.map((x) => [x.slug, x.reason])), { blocked: 'blocked', busy: 'refused', moved: 'address', nothing: 'none', sitemap: 'nocareers' });
  assert.equal(c.notRead.find((x) => x.slug === 'moved').url, 'https://moved.test');
  assert.equal(c.notRead.find((x) => x.slug === 'nothing').url, null);
});

test('coverage: a known job system outranks the site-wide fallback, links prefer a jobs page, duplicates count once', async () => {
  const { coverage } = await import('../../server/sourcing/reads.js');
  const store = openStore(':memory:');
  const emp = (slug, name) => store.upsertEmployer({ slug, name, domain: `${slug}.test`, provenance: { source: 'test' } });
  const board = (e, ats, key, status, url = null, supported = true) => { const b = store.upsertBoard(e, { ats, boardKey: key, supported, discoveredVia: 'discovery', url }); store.markBoard(b.id, { status }); };
  const brick = emp('brick', 'Acme Brick Company');
  board(brick, 'sitemap', 'https://brick.test', 'empty', 'https://brick.test');
  board(brick, 'taleo', 'brick', 'unsupported', 'https://brick.taleo.test/careers', false);
  const s1 = emp('schwab', 'Charles Schwab'); board(s1, 'workday', 'schwab|wd5|S', 'error');
  emp('natl-schwab', 'The Charles Schwab Corporation');
  const sw = emp('southwest', 'Southwest Airlines'); board(sw, 'greenhouse', 'sw', 'ok');
  const sw2 = emp('natl-southwest', 'Southwest Airlines Co.'); board(sw2, 'workday', 'sw|wd5|X', 'error');
  const c = coverage(store.db);
  const brickRow = c.notRead.find((x) => x.slug === 'brick');
  assert.deepEqual([brickRow.reason, brickRow.url, brickRow.careers], ['unsupported', 'https://brick.taleo.test/careers', true]);
  assert.deepEqual(c.notRead.map((x) => x.slug).sort(), ['brick', 'schwab'], 'Schwab once; Southwest is read through its other entry');
  assert.deepEqual([c.total, c.read], [3, 1]);
  assert.equal(c.notRead.find((x) => x.slug === 'schwab').careers, false, 'a bare website is not called a careers page');
});

test('coverage: a careers page with no readable job list is told apart from a site with no careers page', async () => {
  const { coverage } = await import('../../server/sourcing/reads.js');
  const store = openStore(':memory:');
  const emp = (slug) => store.upsertEmployer({ slug, name: slug, domain: `${slug}.test`, provenance: { source: 'test' } });
  const visited = (urls) => ({ status: 'sitemap_fallback', visited: urls.map((u) => ({ url: u, finalUrl: u, status: 200 })), boards: [] });
  store.recordDiscovery(emp('own'), 'r1', visited(['https://own.test/', 'https://own.test/careers']));
  store.recordDiscovery(emp('bare'), 'r1', visited(['https://bare.test/']));
  emp('fresh');
  const c = coverage(store.db);
  assert.deepEqual(Object.fromEntries(c.notRead.map((x) => [x.slug, x.reason])), { bare: 'nocareers', fresh: 'none', own: 'ownsite' });
});

test('detection: careers-page links to Paylocity, Dayforce, Breezy, Rippling, Workstream and JobAppNetwork are known systems', async () => {
  const { detectFromUrl } = await import('../../server/sourcing/ats/detect.js');
  const d = (u) => { const r = detectFromUrl(u); return r && [r.ats, r.boardKey, r.supported]; };
  // Real link shapes from DFW careers pages (Nov 2026).
  assert.deepEqual(d('https://recruiting.paylocity.com/Recruiting/Jobs/All/1a2b3c4d-0000-1111-2222-333344445555'), ['paylocity', '1a2b3c4d-0000-1111-2222-333344445555', false]);
  assert.deepEqual(d('https://jobs.dayforcehcm.com/en-US/moneygram/CANDIDATEPORTAL'), ['dayforce', 'moneygram', false]);
  assert.deepEqual(d('https://jobs.dayforcehcm.com/moneygram/candidateportal'), ['dayforce', 'moneygram', false], 'one board, one key, with or without the locale');
  assert.deepEqual(d('https://us58.dayforcehcm.com/CandidatePortal/en-US/acme'), ['dayforce', 'acme', false]);
  assert.deepEqual(d('https://compass-datacenters.breezy.hr/'), ['breezy', 'compass-datacenters', true]);
  assert.deepEqual(d('https://ats.rippling.com/en-GB/netwrix-corporation/jobs'), ['rippling', 'netwrix-corporation', true]);
  assert.deepEqual(d('https://www.workstream.us/j/abc/blh'), ['workstream', null, false]);
  assert.deepEqual(d('https://secure.jobappnetwork.com/apply/c_x/abc'), ['jobappnetwork', 'c_x', false]);
  // Vendor pages, assets and marketing are not boards.
  for (const u of ['https://www.dayforcehcm.com/', 'https://assets-cdn.breezy.hr/x.png', 'https://www.workstream.us/', 'https://www.workstream.us/job-description', 'https://www.jobappnetwork.com/']) assert.equal(d(u), null, u);
});

test('coverage: sites that refuse Clearlist say so, and only careers pages on the employer\'s own site count', async () => {
  const { coverage } = await import('../../server/sourcing/reads.js');
  const store = openStore(':memory:');
  const emp = (slug) => store.upsertEmployer({ slug, name: slug, domain: `${slug}.test`, provenance: { source: 'test' } });
  const v = (url, status, extra = {}) => ({ url, finalUrl: url, status, ...extra });
  store.recordDiscovery(emp('walled'), 'r', { status: 'blocked', visited: [v('https://walled.test/', 403)], boards: [] });
  store.recordDiscovery(emp('refused'), 'r', { status: 'sitemap_fallback', visited: [v('https://refused.test/', 200), v('https://refused.test/careers', 403)], boards: [] });
  store.recordDiscovery(emp('franchise'), 'r', { status: 'sitemap_fallback', visited: [v('https://franchise.test/', 200), v('https://franchise.test/franchise-opportunity/', 200)], boards: [] });
  store.recordDiscovery(emp('offsite'), 'r', { status: 'sitemap_fallback', visited: [v('https://offsite.test/', 200), v('https://archive.org/about/jobs', 200)], boards: [] });
  store.recordDiscovery(emp('linked'), 'r', { status: 'sitemap_fallback', visited: [v('https://linked.test/', 200), v('https://linked.test/work-with-us/', 200, { via: 'link:Careers' })], boards: [] });
  const c = coverage(store.db);
  const by = Object.fromEntries(c.notRead.map((x) => [x.slug, x.reason]));
  assert.deepEqual(by, { franchise: 'nocareers', linked: 'ownsite', offsite: 'nocareers', refused: 'blocked', walled: 'blocked' });
  assert.equal(c.notRead.find((x) => x.slug === 'linked').url, 'https://linked.test/work-with-us/', 'the careers page Clearlist found');
});

test('a list-only read keeps the details an earlier full read stored, and still counts as seen', () => {
  const { store, employerId } = setup();
  const full = job('9', { ats: 'workday', location: 'McLean, VA; Plano, TX; Richmond, VA', description: 'Run the tests' });
  store.syncBoardJobs(employerId, 'workday', 'acme', [full], at(1));
  const before = store.db.prepare('SELECT title, location, loc_class, description, dedupe_key FROM sourced_jobs WHERE external_id = ?').get('9');
  assert.equal(before.loc_class, 'dfw');
  // The sitemap names only the first city, and there is no description without the detail.
  const listOnly = { ...job('9', { ats: 'workday', title: 'QA Analyst', location: 'McLean VA' }), listOnly: true };
  const r = store.syncBoardJobs(employerId, 'workday', 'acme', [listOnly], at(2));
  assert.equal(r.updated, 1);
  const after = store.db.prepare('SELECT title, location, loc_class, description, dedupe_key, last_seen_at FROM sourced_jobs WHERE external_id = ?').get('9');
  assert.deepEqual({ ...after, last_seen_at: undefined }, { ...before, last_seen_at: undefined });
  assert.equal(after.last_seen_at, at(2));
});

test('a list-only read fills in a row that never had details', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'workday', 'acme', [{ ...job('8', { ats: 'workday', location: 'Plano TX' }), listOnly: true }], at(1));
  store.syncBoardJobs(employerId, 'workday', 'acme', [{ ...job('8', { ats: 'workday', location: 'Irving TX' }), listOnly: true }], at(2));
  assert.equal(store.db.prepare('SELECT location FROM sourced_jobs WHERE external_id = ?').get('8').location, 'Irving TX');
});

test('a list-only read keeps the stored URL and date, re-derives what comes from the stored fields, and reopens a closed row', () => {
  const { store, employerId } = setup();
  const full = job('7', { ats: 'workday', title: 'Senior QA Analyst', location: 'McLean, VA; Plano, TX', url: 'https://x/full/7', postedAt: '2026-10-01', description: '' });
  store.syncBoardJobs(employerId, 'workday', 'acme', [full], at(1));
  const get = () => store.db.prepare('SELECT * FROM sourced_jobs WHERE external_id = ?').get('7');
  store.db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'missing', role_family = 'stale', seniority = 'stale', loc_class = 'us_other' WHERE external_id = '7'").run(at(2));
  const stub = { ...job('7', { ats: 'workday', company: 'Acme Corp', title: 'Senior QA Analyst', location: 'McLean VA', url: 'https://x/stub/7', postedAt: '2026-11-20' }), listOnly: true };
  store.syncBoardJobs(employerId, 'workday', 'acme', [stub], at(3));
  const r = get();
  assert.equal(r.closed_at, null);
  assert.equal(r.location, 'McLean, VA; Plano, TX', 'a multi-city location counts as a detail read even without a description');
  assert.equal(r.url, 'https://x/full/7');
  assert.equal(r.posted_at, full.postedAt);
  assert.equal(r.loc_class, 'dfw');
  assert.equal(r.role_family, full.roleFamily);
  assert.equal(r.seniority, full.seniority);
  assert.equal(r.company, 'Acme Corp');
  assert.equal(r.dedupe_key, job('7', { company: 'Acme Corp', title: 'Senior QA Analyst', location: 'McLean, VA; Plano, TX' }).dedupeKey);
  assert.ok(store.db.prepare("SELECT 1 FROM job_events WHERE job_id = ? AND event = 'reopened'").get(r.id));
});

test('openJobs leaves out jobs from ATSs it cannot confirm when no board read has listed them for 3 days', () => {
  const { store, employerId } = setup();
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const wd = (id, title) => job(id, { ats: 'workday', boardKey: 'acme|wd1|Ext', title });
  store.syncBoardJobs(employerId, 'workday', 'acme|wd1|Ext', [wd('W4', 'Support Engineer'), wd('W5', 'SRE')], daysAgo(4));
  store.syncBoardJobs(employerId, 'workday', 'acme|wd2|Ext', [job('W2', { ats: 'workday', boardKey: 'acme|wd2|Ext', title: 'QA Engineer' })], daysAgo(2));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('G4', { title: 'DevOps Engineer' })], daysAgo(4));
  // A job whose stale Workday copy is the first one seen still shows while a fresh copy elsewhere lists it.
  store.syncBoardJobs(employerId, 'workday', 'acme|wd3|Ext', [job('W6', { ats: 'workday', boardKey: 'acme|wd3|Ext', title: 'NOC Analyst' })], daysAgo(5));
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('G4', { title: 'DevOps Engineer' }), job('G6', { title: 'NOC Analyst' })], daysAgo(1));
  // A saved job stays, so the Saved list never loses it.
  const sre = store.db.prepare("SELECT dedupe_key FROM sourced_jobs WHERE external_id = 'W5'").get().dedupe_key;
  store.recordAction({ dedupeKey: sre, action: 'saved' });

  const titles = store.openJobs({ maxAgeDays: 45 }).map((j) => `${j.ats}:${j.title}`).sort();
  assert.deepEqual(titles, ['greenhouse:DevOps Engineer', 'workday:NOC Analyst', 'workday:QA Engineer', 'workday:SRE']);
  // The window is an option; 0 turns the guard off.
  assert.equal(store.openJobs({ maxAgeDays: 45, staleDays: 0 }).length, 5);
});

test('the stale guard keeps jobs whose board was read lately but lists only its newest jobs, and only saved or applied as the latest action exempts', () => {
  const { store, employerId } = setup();
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const wd = (id, title, boardKey) => job(id, { ats: 'oracle_hcm', boardKey, title });
  // An Oracle board read today that no longer lists W1 among its newest results: W1 stays.
  store.syncBoardJobs(employerId, 'oracle_hcm', 'acme-a', [wd('W1', 'Support Engineer', 'acme-a')], daysAgo(5));
  const a = store.upsertBoard(employerId, { ats: 'oracle_hcm', boardKey: 'acme-a', supported: true, discoveredVia: 'seed-hint' });
  store.markBoard(a.id, { status: 'ok', jobCount: 50 });
  // A board whose last read failed is not a read.
  store.syncBoardJobs(employerId, 'oracle_hcm', 'acme-b', [wd('W2', 'SRE', 'acme-b'), wd('W3', 'QA Engineer', 'acme-b'), wd('W4', 'NOC Analyst', 'acme-b')], daysAgo(5));
  const b = store.upsertBoard(employerId, { ats: 'oracle_hcm', boardKey: 'acme-b', supported: true, discoveredVia: 'seed-hint' });
  store.markBoard(b.id, { status: 'error', error: 'HTTP 503' });
  const key = (id) => store.db.prepare('SELECT dedupe_key FROM sourced_jobs WHERE external_id = ?').get(id).dedupe_key;
  store.recordAction({ dedupeKey: key('W2'), action: 'applied' });
  store.recordAction({ dedupeKey: key('W3'), action: 'saved' });
  store.recordAction({ dedupeKey: key('W3'), action: 'not_for_me' });
  const titles = store.openJobs({ maxAgeDays: 45 }).map((j) => j.title).sort();
  assert.deepEqual(titles, ['SRE', 'Support Engineer']);
});

test('reclassifyLocations brings stored classes up to the current classifier', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [
    job('1', { location: 'New York City', isRemote: true }),
    job('2', { location: 'Bucharest' }),
    job('3'),
  ], at(1));
  // As an older classifier stored them.
  store.db.prepare("UPDATE sourced_jobs SET loc_class = 'remote_us' WHERE external_id = '1'").run();
  store.db.prepare("UPDATE sourced_jobs SET loc_class = 'unknown' WHERE external_id = '2'").run();
  const cls = (id) => store.db.prepare('SELECT loc_class FROM sourced_jobs WHERE external_id = ?').get(id).loc_class;

  const preview = store.reclassifyLocations({ write: false });
  assert.deepEqual(preview.map((c) => [c.location, c.from, c.to]), [['New York City', 'remote_us', 'us_other'], ['Bucharest', 'unknown', 'non_us']]);
  assert.equal(cls('1'), 'remote_us', 'a preview saves nothing');

  assert.equal(store.reclassifyLocations().length, 2);
  assert.deepEqual([cls('1'), cls('2'), cls('3')], ['us_other', 'non_us', 'dfw']);
  assert.equal(store.reclassifyLocations().length, 0, 'nothing left to change');
});

test('reclassifyLocations leaves closed rows and country-code boards alone', () => {
  const { store, employerId } = setup();
  store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1', { location: 'New York City', isRemote: true }), job('2', { location: 'New York City', isRemote: true })], at(1));
  store.db.prepare("UPDATE sourced_jobs SET loc_class = 'remote_us'").run();
  store.db.prepare("UPDATE sourced_jobs SET closed_at = ? WHERE external_id = '1'").run(at(2));
  store.db.prepare("UPDATE sourced_jobs SET ats = 'workable' WHERE external_id = '2'").run();
  assert.equal(store.reclassifyLocations().length, 0);
});
