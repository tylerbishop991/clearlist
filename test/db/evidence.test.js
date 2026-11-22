import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { jobBoard, jobByKey } from '../../server/sourcing/reads.js';
import { makeJob } from '../../server/sourcing/normalize.js';

const NOW = '2026-11-21T12:00:00.000Z';

function setup() {
  const store = openStore(':memory:');
  const employer = store.upsertEmployer({ slug: 'sample', name: 'Sample' });
  const job = makeJob({ ats: 'greenhouse', boardKey: 'sample', externalId: '1', company: 'Sample',
    title: 'Application Support Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1',
    description: 'Requirements\n- SQL and Linux experience', postedAt: NOW });
  store.syncBoardJobs(employer, 'greenhouse', 'sample', [job], NOW);
  const savedJob = store.openJobs({ locClasses: ['dfw'], maxAgeDays: 90 })[0];
  return { store, row: { dedupeKey: savedJob.dedupe_key, jobId: savedJob.id, engineVersion: 3,
    status: 'shown', score: 85, confidence: 'high', reasonGroup: null, reasons: [], rejectedBy: [],
    shownBecause: ['SQL: you have SQL query evidence'], watchOut: [], creditedSkills: ['sql', 'linux'] } };
}

test('explicit credited skill IDs survive saving and every job evidence read path', () => {
  const { store, row } = setup();
  try {
    store.saveMatchRun('2026-11-21', [row], { at: NOW });
    assert.deepEqual(store.matchResults()[0].credited_skills, ['sql', 'linux']);
    assert.deepEqual(jobBoard(store.db).rows[0].credited_skills, ['sql', 'linux']);
    assert.deepEqual(jobByKey(store.db, row.dedupeKey).matches[0].credited_skills, ['sql', 'linux']);
  } finally { store.close(); }
});

test('legacy stored explanations cannot claim profile skills before they are rechecked', () => {
  const { store, row } = setup();
  try {
    const oldClaim = 'Postman required: you have XML testing';
    store.saveMatchRun('2026-11-21', [{ ...row, engineVersion: 2,
      shownBecause: [oldClaim], creditedSkills: undefined }], { at: NOW });
    const records = [store.matchResults()[0], jobBoard(store.db).rows[0],
      jobByKey(store.db, row.dedupeKey).matches[0]];
    for (const record of records) {
      assert.deepEqual(record.shown_because, []);
      assert.equal(record.credited_skills, null);
      assert.ok(record.watch_out.includes('Match evidence needs re-checking.'));
    }
    assert.deepEqual(JSON.parse(store.db.prepare('SELECT shown_because FROM match_results').get().shown_because), [oldClaim],
      'reading must not rewrite historical evidence');
  } finally { store.close(); }
});

test('invalid credited metadata is treated as unknown and an empty verified list stays empty', () => {
  const { store, row } = setup();
  try {
    store.saveMatchRun('2026-11-21', [{ ...row, shownBecause: [], creditedSkills: [] }], { at: NOW });
    assert.deepEqual(store.matchResults()[0].credited_skills, []);
    assert.ok(!store.matchResults()[0].watch_out.includes('Match evidence needs re-checking.'));
    for (const invalid of ['not JSON', '{}', '[42]', 'null']) {
      store.db.prepare('UPDATE match_results SET credited_skills = ?').run(invalid);
      for (const record of [store.matchResults()[0], jobBoard(store.db).rows[0],
        jobByKey(store.db, row.dedupeKey).matches[0]]) {
        assert.equal(record.credited_skills, null);
        assert.deepEqual(record.shown_because, []);
        assert.ok(record.watch_out.includes('Match evidence needs re-checking.'));
      }
    }
  } finally { store.close(); }
});

test('a material edit to the same source ID withholds its old positive evidence on every current view', () => {
  const { store, row } = setup();
  try {
    store.saveMatchRun('2026-11-21', [row], { at: NOW });
    const before = store.db.prepare('SELECT * FROM sourced_jobs WHERE id = ?').get(row.jobId);
    store.syncBoardJobs(before.employer_id, 'greenhouse', 'sample', [makeJob({ ats: 'greenhouse', boardKey: 'sample', externalId: '1', company: 'Sample',
      title: before.title, location: before.location, url: before.url, postedAt: NOW, description: 'Requirements\n- Postman and mobile application testing' })], '2026-11-21T13:00:00.000Z');
    const records = [store.matchResults()[0], jobBoard(store.db).rows[0], jobByKey(store.db, row.dedupeKey).matches[0]];
    for (const record of records) {
      assert.deepEqual(record.shown_because, []);
      assert.equal(record.credited_skills, null);
    }
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM match_results').get().n, 1, 'historical score stays on disk');
  } finally { store.close(); }
});

test('an older match run finishing late cannot replace newer results on the same date', () => {
  const { store, row } = setup();
  try {
    store.saveMatchRun('2026-11-21', [{ ...row, score: 90 }], { at: '2026-11-21T14:00:00.000Z' });
    const result = store.saveMatchRun('2026-11-21', [{ ...row, score: 10 }], { at: '2026-11-21T13:00:00.000Z' });
    assert.equal(result.skipped, true);
    assert.equal(store.matchResults()[0].score, 90);
  } finally { store.close(); }
});
