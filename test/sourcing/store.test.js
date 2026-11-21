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

test('sync inserts, refreshes, and closes jobs that disappeared from the board', () => {
  const { store, employerId } = setup();
  let r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], '2026-11-01T00:00:00.000Z');
  assert.deepEqual(r, { inserted: 2, updated: 0, closed: 0 });

  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1')], '2026-11-02T00:00:00.000Z');
  assert.deepEqual(r, { inserted: 0, updated: 1, closed: 1 });
  const closed = store.db.prepare("SELECT closed_at FROM sourced_jobs WHERE external_id = '2'").get();
  assert.equal(closed.closed_at, '2026-11-02T00:00:00.000Z');

  // A job that comes back is reopened, and first_seen is preserved.
  r = store.syncBoardJobs(employerId, 'greenhouse', 'acme', [job('1'), job('2', { title: 'SRE' })], '2026-11-03T00:00:00.000Z');
  assert.deepEqual(r, { inserted: 0, updated: 2, closed: 0 });
  const back = store.db.prepare("SELECT closed_at, first_seen_at FROM sourced_jobs WHERE external_id = '2'").get();
  assert.equal(back.closed_at, null);
  assert.equal(back.first_seen_at, '2026-11-01T00:00:00.000Z');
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
