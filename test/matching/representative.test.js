import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFrom } from '../../server/config.js';
import { matchingContext } from '../../server/matching/context.js';
import { runMatching } from '../../server/matching/run.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { openStore } from '../../server/sourcing/store.js';
import { jobBoard, jobByKey } from '../../server/sourcing/reads.js';

const now = '2026-11-21T12:00:00.000Z';
const at = (day) => `2026-11-${day}T09:00:00.000Z`;
const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], totalYears: 4, gaps: [],
  skills: { sql: { level: 'verified', evidence: 'Checked results with SQL queries.' } } };
const settings = settingsFrom({ matching: { showAt: 0 } }, {});

function fixture(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const employer = store.upsertEmployer({ slug: 'example', name: 'Example' });
  const write = (ats, day, changes = {}) => store.syncBoardJobs(employer, ats, 'example', [makeJob({
    ats, boardKey: 'example', externalId: '1', company: 'Example', title: 'QA Analyst', location: 'Dallas, TX',
    url: `https://example.invalid/${ats}/1`, description: 'Requirements\n- SQL experience', ...changes,
  })], at(day));
  function score() {
    const pool = store.openJobs({ asOf: now, maxAgeDays: 90, allCopies: true });
    const run = runMatching(pool, profile, { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt });
    store.saveMatchRun(run.runDate, run.rows, { at: now, context: matchingContext(settings, profile) });
    return run;
  }
  return { store, write, score };
}

test('an older eligible copy survives a newer same-group senior copy in matching, Jobs, detail and Today', (t) => {
  const { store, write, score } = fixture(t);
  write('greenhouse', 17);
  write('lever', 18);
  write('lever', 19, { title: 'Senior QA Analyst' });
  const run = score();
  const [result] = run.rows;
  assert.equal(run.rows.length, 1);
  assert.equal(result.status, 'shown');
  const board = jobBoard(store.db, run.runDate, { now });
  assert.equal(board.runContext.revision, matchingContext(settings, profile).revision);
  assert.deepEqual([board.rows[0].ats, board.rows[0].job_id, board.rows[0].fitNeedsRecheck], ['greenhouse', result.jobId, false]);
  const detail = jobByKey(store.db, result.dedupeKey, { now });
  assert.equal(detail.job.url, board.rows[0].url);
  assert.equal(detail.job.content_revision, result.sourceRevision);
  const [today] = store.matchResults(run.runDate);
  assert.equal(today.presented_job_id, result.jobId);
  assert.equal(today.fitNeedsRecheck, false);
});

test('choose the newest eligible source, and keep a real rejection when all ready copies fail screening', (t) => {
  const { store, write, score } = fixture(t);
  write('greenhouse', 16);
  write('lever', 17);
  write('ashby', 18);
  write('ashby', 19, { title: 'Senior QA Analyst' });
  assert.equal(jobByKey(store.db, score().rows[0].dedupeKey, { now }).job.ats, 'lever');
  write('greenhouse', 19, { title: 'Senior QA Analyst' });
  write('lever', 20, { title: 'Senior QA Analyst' });
  const [hidden] = score().rows;
  assert.equal(hidden.status, 'hidden');
  assert.ok(hidden.rejectedBy.includes('seniority'));
  assert.equal(jobByKey(store.db, hidden.dedupeKey, { now }).job.ats, 'lever');
});

test('a recent sighting of a source outside the scoring window cannot displace the scored source during reads', (t) => {
  const { store, write, score } = fixture(t);
  write('greenhouse', 16, { postedAt: at(14) });
  write('lever', 20, { postedAt: '2026-01-01T00:00:00.000Z' });
  const [result] = score().rows;
  assert.equal(result.status, 'shown');
  assert.equal(jobBoard(store.db, null, { now }).rows[0].ats, 'greenhouse');
  assert.equal(jobByKey(store.db, result.dedupeKey, { now }).job.ats, 'greenhouse');
  assert.equal(store.matchResults()[0].presented_job_id, result.jobId);
});
