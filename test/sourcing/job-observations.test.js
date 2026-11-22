import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { jobBoard, jobByKey } from '../../server/sourcing/reads.js';

const firstSeen = '2026-10-01T10:00:00.000Z';
const secondSeen = '2026-10-02T12:00:00.000Z';
const lastSeen = '2026-10-04T12:00:00.000Z';
const scoredAt = '2026-10-05T07:00:00.000Z';
const runDate = scoredAt.slice(0, 10);

function fixture(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const employer = store.upsertEmployer({ slug: 'example', name: 'Example' });
  function addCopy(ats, boardKey, externalId, seenAt) {
    const source = 'https://example.test/' + ats;
    const board = store.upsertBoard(employer, { ats, boardKey, url: source, discoveredVia: 'discovery', supported: true });
    const job = makeJob({ ats, boardKey, externalId, company: 'Example', title: 'Support Analyst', location: 'Dallas, TX',
      url: source + '/' + externalId, description: 'Requirements\n- SQL experience' });
    store.syncBoardJobs(employer, ats, boardKey, [job], seenAt);
    const id = store.db.prepare('SELECT id FROM sourced_jobs WHERE ats = ? AND board_key = ? AND external_id = ?').get(ats, boardKey, externalId).id;
    return { id, job, board };
  }
  // Same group key and board key for two different ATSs. Each has its own URL and clock.
  const first = addCopy('lever', 'team', '101', firstSeen);
  const second = addCopy('greenhouse', 'team', '202', secondSeen);
  store.syncBoardJobs(employer, second.job.ats, second.job.boardKey, [second.job], lastSeen);
  const match = { dedupeKey: second.job.dedupeKey, jobId: second.id, engineVersion: 3, status: 'shown', score: 82,
    confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: ['SQL experience: you have validated SQL data'], creditedSkills: ['sql'], watchOut: [] };
  store.saveMatchRun(runDate, [match], { at: scoredAt });
  return { store, employer, first, second, match };
}

test('Jobs list and detail use the scored open copy, including its own sighting and board attempt', (t) => {
  const { store, first, second, match } = fixture(t);
  const otherEmployer = store.upsertEmployer({ slug: 'other', name: 'Other' });
  store.upsertBoard(otherEmployer, { ats: second.job.ats, boardKey: second.job.boardKey, url: 'https://other.test', discoveredVia: 'discovery', supported: true });
  store.markBoard(first.board.id, { status: 'ok' });
  store.markBoard(second.board.id, { status: 'error', error: 'latest attempt failed' });
  const attemptedAt = store.db.prepare('SELECT last_checked_at FROM employer_boards WHERE id = ?').get(second.board.id).last_checked_at;
  const list = jobBoard(store.db);
  assert.equal(list.rows.length, 1);
  const row = list.rows[0];
  const detail = jobByKey(store.db, match.dedupeKey);
  assert.equal(row.job_id, second.id);
  assert.equal(detail.job.id, second.id);
  for (const copy of [row, detail.job]) {
    assert.deepEqual([copy.ats, copy.board_key, copy.external_id, copy.url, copy.first_seen_at, copy.last_seen_at],
      ['greenhouse', 'team', '202', second.job.url, secondSeen, lastSeen]);
    assert.deepEqual([copy.board_url, copy.board_status, copy.board_last_checked_at], [second.board.board_url, 'error', attemptedAt]);
  }
  assert.equal(list.scoredAt, scoredAt);
  assert.deepEqual([row.run_date, row.created_at, row.fitNeedsRecheck, detail.fitNeedsRecheck], [runDate, scoredAt, false, false]);
  assert.deepEqual([detail.matches[0].job_id, detail.matches[0].created_at], [second.id, scoredAt]);
  const rescoredAt = '2026-10-05T12:00:00.000Z';
  store.saveMatchRun(runDate, [match], { at: rescoredAt });
  const rescored = jobBoard(store.db);
  assert.equal(rescored.scoredAt, rescoredAt);
  assert.deepEqual(rescored.rows.map((r) => [r.job_id, r.dedupe_key, r.url, r.last_seen_at, r.score, r.status]),
    list.rows.map((r) => [r.job_id, r.dedupe_key, r.url, r.last_seen_at, r.score, r.status]));
});

test('a replacement copy keeps the group visible without borrowing fit or source observations', (t) => {
  const { store, employer, first, second, match } = fixture(t);
  store.recordAction({ dedupeKey: match.dedupeKey, jobId: second.id, action: 'saved', at: scoredAt });
  store.syncBoardJobs(employer, second.job.ats, second.job.boardKey, [], scoredAt, { coverage: 'complete' });
  const list = jobBoard(store.db);
  const [row] = list.rows;
  const detail = jobByKey(store.db, match.dedupeKey);
  assert.deepEqual([list.rows.length, row.dedupe_key, row.status, row.action], [1, match.dedupeKey, 'shown', 'saved']);
  assert.deepEqual([row.job_id, row.scored_job_id, row.url, row.last_seen_at, row.fitNeedsRecheck],
    [first.id, second.id, first.job.url, firstSeen, true]);
  assert.deepEqual([row.shown_because, row.credited_skills, row.watch_out], [[], null, []]);
  assert.deepEqual([detail.job.id, detail.job.url, detail.job.last_seen_at, detail.fitNeedsRecheck], [first.id, first.job.url, firstSeen, true]);
  assert.deepEqual([detail.matches[0].job_id, detail.matches[0].score, detail.actions[0].action], [second.id, 82, 'saved']);
  store.syncBoardJobs(employer, first.job.ats, first.job.boardKey, [], scoredAt, { coverage: 'complete' });
  assert.deepEqual(jobBoard(store.db), { runDate, scoredAt, rows: [], runContext: null });
  const closed = jobByKey(store.db, match.dedupeKey);
  assert.equal(closed.job.id, second.id);
  assert.equal(closed.job.closed_at, scoredAt);
});
