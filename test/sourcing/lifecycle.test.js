import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { migrate } from '../../server/db/migrations.js';
import { MIGRATIONS, openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import { fakeHttp, jsonFixture } from './helpers.js';
import { runPipeline } from '../../server/sourcing/pipeline.js';

const day = (number) => `2026-11-${String(number).padStart(2, '0')}T00:00:00.000Z`;
const job = (externalId, change = {}) => makeJob({ ats: 'greenhouse', boardKey: 'example', externalId,
  company: 'Example', title: 'QA Analyst', location: 'Dallas, TX', url: 'https://example.test/' + externalId,
  description: 'Validate databases with SQL.', ...change });
function fixture(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const employer = store.upsertEmployer({ name: 'Example', slug: 'example' });
  const board = store.upsertBoard(employer, { ats: 'greenhouse', boardKey: 'example', supported: true, discoveredVia: 'fixture' });
  const get = (id) => store.db.prepare('SELECT * FROM sourced_jobs WHERE external_id = ?').get(id);
  const sync = (jobs, at, options) => store.syncBoardJobs(employer, board.ats, board.board_key, jobs, at, options);
  return { store, board, sync, get };
}

test('an omitted listing keeps its open state and positive timestamp until an authoritative complete check', (t) => {
  const { sync, get } = fixture(t);
  sync([job('a'), job('b')], day(1));
  sync([job('a')], day(2));
  assert.equal(get('b').closed_at, null);
  assert.equal(get('b').last_seen_at, day(1));
  sync([job('a')], day(3), { coverage: 'partial' });
  assert.equal(get('b').closed_at, null);
  sync([], day(4), { coverage: 'complete' });
  assert.equal(get('b').closed_at, day(4));
  assert.ok(get('b').removal_attempt_id);
  assert.equal(get('b').last_seen_at, day(1));
});

test('later committed attempt wins even if an older success or failure finishes last', (t) => {
  const { store, board, get } = fixture(t);
  const older = store.beginBoardAttempt(board.id, day(1));
  const middle = store.beginBoardAttempt(board.id, day(1));
  const newer = store.beginBoardAttempt(board.id, day(2));
  store.commitBoardAttempt(newer, { jobs: [job('b')], observedIds: ['b'], coverage: 'complete', seenAt: day(2) });
  for (const [attemptId, extra] of [[older, { coverage: 'complete', observedIds: [] }], [middle, { status: 'error', error: 'timeout' }]]) {
    assert.equal(store.commitBoardAttempt(attemptId, { seenAt: day(3), ...extra }).ignored, true);
  }
  assert.equal(store.commitBoardAttempt(newer, { coverage: 'complete', observedIds: [], seenAt: day(4) }).ignored, true);
  const latest = store.boardsFor(board.employer_id)[0];
  assert.deepEqual([get('b').closed_at, get('b').last_seen_at, latest.last_attempt_id, latest.last_checked_at, latest.last_coverage],
    [null, day(2), newer, day(2), 'complete']);
  const failed = store.beginBoardAttempt(board.id, day(4));
  store.commitBoardAttempt(failed, { status: 'error', seenAt: day(4), error: 'timeout' });
  assert.equal(get('b').last_seen_at, day(2));
  assert.equal(store.boardsFor(board.employer_id)[0].last_coverage, 'unknown');
  store.commitBoardAttempt(store.beginBoardAttempt(board.id, day(5)), { status: 'deferred', seenAt: day(5) });
  assert.equal(store.boardsFor(board.employer_id)[0].last_checked_at, day(4), 'a deferral makes no source request');
});

test('inconsistent complete inventories cannot remove a listing or attach a different board’s content', (t) => {
  const { store, board, sync, get } = fixture(t);
  sync([job('a')], day(1));
  const attempt = store.beginBoardAttempt(board.id);
  for (const change of [{ observedIds: [null] }, { observedIds: ['b','b'] }, { observedIds: [], total: 2 },
    { observedIds: [], jobs: [job('b')] }, { observedIds: ['b'], jobs: [job('b', { boardKey: 'other' })] }]) {
    assert.throws(() => store.commitBoardAttempt(attempt, { coverage: 'complete', seenAt: day(2), ...change }), /inventory|checked source board/);
    assert.equal(get('a').closed_at, null);
    assert.equal(get('b'), undefined);
  }
});

test('a bare sighting preserves previously dated content while a renamed stub or updated body invalidates its revision', (t) => {
  const { store, board, sync, get } = fixture(t);
  sync([job('a')], day(1));
  const first = get('a');
  const commit = (dayNum, change) => store.commitBoardAttempt(store.beginBoardAttempt(board.id), {
    seenAt: day(dayNum), observedIds: ['a'], coverage: 'partial', ...change });
  commit(2, {});
  assert.deepEqual([get('a').last_seen_at, get('a').content_observed_at, get('a').content_revision, get('a').source_fit_ready],
    [day(2), day(1), first.content_revision, 1]);
  commit(3, { observedStubs: [{ externalId: 'a', title: 'QA Engineer' }] });
  const stub = get('a');
  assert.deepEqual([stub.last_seen_at, stub.content_observed_at, stub.source_fit_ready, stub.title, stub.description, stub.dedupe_key],
    [day(3), day(1), 0, 'QA Engineer', first.description, first.dedupe_key]);
  assert.ok(stub.content_revision > first.content_revision);
  sync([job('a', { title: 'QA Engineer', description: 'Selenium required', location: 'Plano, TX' })], day(4));
  const updated = get('a');
  assert.ok(updated.content_revision > stub.content_revision);
  assert.deepEqual([updated.id, updated.dedupe_key, updated.source_fit_ready, updated.content_observed_at],
    [first.id, first.dedupe_key, 1, day(4)]);
  sync([job('a', { title: 'QA Engineer', description: 'Selenium required', location: 'Plano, TX' })], day(5));
  assert.equal(get('a').content_revision, updated.content_revision, 'a newer sighting with unchanged content keeps the revision');
});

test('a failed transaction rolls back job, rejection, closure, events and board metadata together', (t) => {
  const { store, board, sync, get } = fixture(t);
  sync([job('a')], day(1));
  const attempt = store.beginBoardAttempt(board.id);
  const oldBoard = store.boardsFor(board.employer_id)[0];
  const payload = { coverage: 'complete', observedIds: ['b'], jobs: [job('b')], seenAt: day(2) };
  assert.throws(() => store.commitBoardAttempt(attempt, { ...payload, observedIds: ['b','x'], rejections: [{ externalId: 'x', title: null, location: '', url: null, reason: 'test', nearMiss: false }] }), /NOT NULL/);
  assert.equal(get('a').closed_at, null);
  assert.equal(get('b'), undefined);
  assert.equal(store.boardsFor(board.employer_id)[0].last_attempt_id, oldBoard.last_attempt_id);
  assert.equal(store.db.prepare('SELECT status FROM board_attempts WHERE id=?').get(attempt).status, 'pending');
  store.commitBoardAttempt(attempt, payload);
  assert.equal(get('a').removal_attempt_id, attempt);
});

test('older writers cannot change sightings, close a managed listing, or attach an old check to the new coverage', (t) => {
  const { store, board, sync, get } = fixture(t);
  sync([job('a')], day(1), { coverage: 'complete' });
  assert.throws(() => store.db.prepare('UPDATE sourced_jobs SET closed_at=? WHERE id=?').run(day(2), get('a').id), /ordered crawl/);
  assert.throws(() => store.db.prepare('UPDATE sourced_jobs SET last_seen_at=? WHERE id=?').run(day(2), get('a').id), /ordered crawl/);
  assert.throws(() => store.db.prepare("UPDATE employer_boards SET last_checked_at=?,status='ok' WHERE id=?").run(day(2), board.id), /ordered crawl/);
  assert.equal(get('a').closed_at, null);
  assert.equal(get('a').last_seen_at, day(1));
});

test('upgrading preserves older closure records and decisions without assigning them new source provenance', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'clearlist-lifecycle-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'store.sqlite');
  const old = new DatabaseSync(file);
  migrate(old, MIGRATIONS.filter((m) => m.version <= 4));
  old.exec(`INSERT INTO employers(id,slug,name,provenance,updated_at) VALUES(1,'example','Example','{}','old');
    INSERT INTO employer_boards(id,employer_id,ats,board_key,supported,discovered_via,status) VALUES(1,1,'greenhouse','example',1,'seed','ok');`);
  old.prepare(`INSERT INTO sourced_jobs(id,employer_id,ats,board_key,external_id,title,company,url,dedupe_key,first_seen_at,last_seen_at,closed_at)
    VALUES(1,1,'greenhouse','example','a','QA Analyst','Example','https://example.test/a',?,?,?,?)`)
    .run(job('a').dedupeKey, day(1), day(1), day(2));
  old.prepare("INSERT INTO job_events(job_id,event,at) VALUES (1,'reposted',?)").run(day(2));
  old.prepare("INSERT INTO user_actions(dedupe_key,job_id,action,at) VALUES(?,1,'saved',?)").run(job('a').dedupeKey,day(1));
  old.close();
  const store = openStore(file);
  try {
    const get = () => store.db.prepare('SELECT * FROM sourced_jobs WHERE id=1').get();
    assert.equal(get().closed_at, day(2));
    assert.equal(get().removal_attempt_id, null);
    assert.throws(() => store.db.prepare('UPDATE sourced_jobs SET closed_at=NULL,last_seen_at=? WHERE id=1').run(day(3)), /ordered crawl/);
    assert.equal(store.postingHistory(job('a').dedupeKey, { asOf: day(3) }).reposts, 0);
    store.syncBoardJobs(1, 'greenhouse', 'example', [job('a')], day(3));
    assert.equal(get().closed_at, null);
    assert.equal(get().first_seen_at, day(1));
    assert.equal(store.latestActions().get(job('a').dedupeKey).job_id, 1);
    assert.equal(store.postingHistory(job('a').dedupeKey, { asOf: day(3) }).reposts, 0);
  } finally { store.close(); }
});

test('Greenhouse complete inventory requires the documented full-list shape, unique post IDs and agreeing total', async () => {
  const raw = jsonFixture('ats/greenhouse.json');
  async function inventory(raw) {
    return greenhouse.fetchJobs('example', { http: fakeHttp({ [greenhouse.feedUrl('example')]: raw }), company: 'Example' });
  }
  const valid = await inventory({ jobs: raw.jobs, meta: { total: 3 } });
  assert.equal(valid.coverage, 'complete');
  assert.deepEqual(valid.observedIds, raw.jobs.map((j) => String(j.id)));
  assert.equal((await inventory({ jobs: [], meta: { total: 0 } })).coverage, 'complete');
  for (const ambiguous of [raw, { jobs: [], meta: { total: 9 } },
    { jobs: [raw.jobs[0], raw.jobs[0]], meta: { total: 2 } },
    { jobs: [{ title: 'No source ID' }], meta: { total: 1 } },
    { jobs: raw.jobs, meta: { total: 3, next_page: 2 } }]) {
    assert.notEqual((await inventory(ambiguous)).coverage, 'complete');
  }
  await assert.rejects(inventory({ error: 'bad response' }), /inventory|jobs/i);
});

test('pipeline uses pre-filter source IDs and atomic authority, including an observed but newly rejected role', async (t) => {
  const { store, get } = fixture(t);
  const raw = jsonFixture('ats/greenhouse.json');
  const seed = { name: 'Example', slug: 'example', boardHints: [{ ats: 'greenhouse', boardKey: 'example' }] };
  const crawl = (payload, seq) => runPipeline({ employers: [seed], store, http: fakeHttp({ [greenhouse.feedUrl('example')]: payload }),
    runId: 'crawl-' + seq, now: () => day(seq) });
  await crawl({ jobs: raw.jobs, meta: { total: 3 } }, 1);
  const previous = get(String(raw.jobs[0].id));
  store.recordAction({ dedupeKey: previous.dedupe_key, jobId: previous.id, action: 'saved' });
  const relabeled = { ...raw.jobs[0], title: 'Marketing Manager' };
  await crawl({ jobs: [relabeled], meta: { total: 4 } }, 2);
  const changed = get(String(relabeled.id));
  assert.deepEqual([changed.id, changed.dedupe_key, changed.title, changed.source_fit_ready, changed.closed_at, changed.last_seen_at],
    [previous.id, previous.dedupe_key, 'Marketing Manager', 0, null, day(2)]);
  assert.ok(changed.content_revision > previous.content_revision);
  assert.equal(store.latestActions().get(previous.dedupe_key).action, 'saved');
  assert.equal(get('7003').closed_at, null);
  assert.equal(get('7003').last_seen_at, day(1));
  await crawl({ jobs: [], meta: { total: 0 } }, 3);
  assert.equal(get('7003').closed_at, day(3));
  assert.ok(get('7003').removal_attempt_id);
});
