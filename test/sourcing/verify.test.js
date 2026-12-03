// Re-checking postings before they are shown (server/sourcing/verify.js) and what the store does with
// each verdict. Saved pages and a fake client only: no live network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { verifyPostings, checkTargets } from '../../server/sourcing/verify.js';
import { fetchJobs } from '../../server/sourcing/ats/sitemap.js';
import { fixture, fakeHttp } from './helpers.js';

const NOW = '2026-11-24T14:30:00.000Z';
const job = (id, over = {}) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title: `Support Analyst ${id}`,
  location: 'Dallas, TX', url: `https://jobs.acme.com/jobs/${id}000`, postedAt: '2026-11-22T00:00:00.000Z', description: 'x', ...over });
const live = (title) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>Apply now</p></body></html>`;

function storeWith(ids, shown = ids) {
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', ids.map((id) => job(id)), '2026-11-24T14:00:00.000Z');
  const rows = store.db.prepare('SELECT id, dedupe_key FROM sourced_jobs ORDER BY id').all();
  store.saveMatchRun('2026-11-24', rows.map((r, i) => ({ dedupeKey: r.dedupe_key, jobId: r.id, engineVersion: 2, status: shown.includes(ids[i]) ? 'shown' : 'hidden', score: 90 - i, confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] })), { at: NOW });
  return { store, emp, rows };
}

test('a dead posting closes as removed; live and unverified ones only record the check', async () => {
  const { store, rows } = storeWith(['1', '2', '3']);
  const http = fakeHttp({
    'https://jobs.acme.com/jobs/1000': { text: fixture('liveness/uhg-removed.html') }, // the UHG soft 404, served with 200
    'https://jobs.acme.com/jobs/2000': live('Support Analyst 2'),
    'https://jobs.acme.com/jobs/3000': new TypeError('fetch failed'),
  });
  const r = await verifyPostings({ store, http, now: () => NOW });
  assert.deepEqual([r.checked, r.live, r.dead, r.unverified], [3, 1, 1, 1]);
  const get = (id) => ({ ...store.db.prepare('SELECT closed_at, closed_reason, check_state, checked_at FROM sourced_jobs WHERE id = ?').get(id) });
  assert.deepEqual(get(rows[0].id), { closed_at: NOW, closed_reason: 'removed', check_state: 'dead', checked_at: NOW });
  assert.deepEqual(get(rows[1].id), { closed_at: null, closed_reason: null, check_state: 'live', checked_at: NOW });
  assert.deepEqual(get(rows[2].id), { closed_at: null, closed_reason: null, check_state: 'unverified', checked_at: NOW }, 'a network error never closes a job');
  assert.deepEqual(store.db.prepare("SELECT job_id FROM job_events WHERE event = 'closed'").all().map((e) => e.job_id), [rows[0].id]);
  // Checked within the last few hours: the next run does not fetch them again.
  assert.equal(checkTargets(store.db, { asOf: NOW }).length, 0);
  store.close();
});

test('an applied job found dead is marked closed and keeps its application', async () => {
  const { store, rows } = storeWith(['1']);
  store.recordAction({ dedupeKey: rows[0].dedupe_key, jobId: rows[0].id, action: 'applied', at: '2026-11-24T14:10:00.000Z' });
  await verifyPostings({ store, http: fakeHttp({}), now: () => NOW }); // 404
  const apps = store.applications.list();
  assert.equal(apps.length, 1);
  assert.ok(apps[0].closed_at, 'the application shows the job as closed');
  store.close();
});

test('a removed posting relisted by a board read stays off the pages until a check finds it live', async () => {
  const { store, emp, rows } = storeWith(['1']);
  store.recordCheck(rows[0].id, { state: 'dead', reason: 'Employer removed the posting' }, NOW);
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('1')], '2026-11-25T14:00:00.000Z');
  const row = { ...store.db.prepare('SELECT closed_at, check_state FROM sourced_jobs WHERE id = ?').get(rows[0].id) };
  assert.deepEqual(row, { closed_at: null, check_state: 'dead' });
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM job_events WHERE event = 'reopened'").get().n, 0, 'our own check is not the employer reposting it');
  // It is on the list, so the next run checks it again; live this time.
  const http = fakeHttp({ 'https://jobs.acme.com/jobs/1000': live('Support Analyst 1') });
  await verifyPostings({ store, http, now: () => '2026-11-25T15:00:00.000Z' });
  assert.equal(store.db.prepare('SELECT check_state FROM sourced_jobs WHERE id = ?').get(rows[0].id).check_state, 'live');
  store.close();
});

test('today\'s list is checked first; the rest of the board waits for the budget', async () => {
  const { store } = storeWith(['1', '2', '3'], ['3']);
  const http = fakeHttp({ 'https://jobs.acme.com/jobs/3000': live('Support Analyst 3'), 'https://jobs.acme.com/jobs/1000': live('Support Analyst 1'), 'https://jobs.acme.com/jobs/2000': live('Support Analyst 2') });
  let t = 0;
  const r = await verifyPostings({ store, http, now: () => NOW, budgetMs: 5, clock: () => (t += 10), concurrency: 1 });
  assert.deepEqual(http.calls.map((c) => c.url), ['https://jobs.acme.com/jobs/3000']);
  assert.deepEqual([r.checked, r.skipped], [1, 2]);
  store.close();
});

test('when the shown copy is dead, the next open copy of the same job is checked in the same run', async () => {
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  // Two copies of one job (same company, title, city) under different ids.
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('1', { title: 'Support Analyst' }), job('2', { title: 'Support Analyst' })], '2026-11-24T14:00:00.000Z');
  const [a, b] = store.db.prepare('SELECT id, dedupe_key FROM sourced_jobs ORDER BY id').all();
  assert.equal(a.dedupe_key, b.dedupe_key);
  store.saveMatchRun('2026-11-24', [{ dedupeKey: a.dedupe_key, jobId: a.id, engineVersion: 2, status: 'shown', score: 90, confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] }], { at: NOW });
  const http = fakeHttp({ 'https://jobs.acme.com/jobs/2000': live('Support Analyst') });
  const r = await verifyPostings({ store, http, now: () => NOW });
  assert.deepEqual([r.dead, r.live], [1, 1]);
  assert.equal(store.matchResults()[0].check_state, 'live', 'Today now shows the live copy');
  store.close();
});

test('the sitemap reader counts a 404 or soft-404 job page as gone, so the read stays complete', async () => {
  const origin = 'https://careers.acme.com';
  const urls = ['application-support-analyst/111111', 'qa-analyst/222222', 'help-desk-technician/333333'].map((p) => `${origin}/job/dallas/${p}`);
  const sitemap = `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
  const posting = (title) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title, identifier: title })}</script>`;
  const http = fakeHttp({
    [`${origin}/sitemap.xml`]: sitemap,
    [urls[0]]: posting('Application Support Analyst'),
    [urls[1]]: { text: fixture('liveness/uhg-removed.html') },
    // urls[2]: not routed, so a 404
  });
  const r = await fetchJobs(origin, { http, company: 'Acme' });
  assert.deepEqual(r.jobs.map((j) => j.title), ['Application Support Analyst']);
  assert.equal(r.complete, true, 'gone pages are not a bad read');
  const blocked = fakeHttp({ [`${origin}/sitemap.xml`]: sitemap, [urls[0]]: posting('Application Support Analyst'), [urls[1]]: '<p>Checking your browser</p>', [urls[2]]: new TypeError('fetch failed') });
  assert.equal((await fetchJobs(origin, { http: blocked, company: 'Acme' })).complete, false, 'a bot wall or network error still makes the read partial');
});

test('applications older than 60 days are not must-checks; skipped jobs count once', async () => {
  const { store, rows } = storeWith(['1', '2'], []);
  store.recordAction({ dedupeKey: rows[0].dedupe_key, jobId: rows[0].id, action: 'applied', at: '2026-08-01T00:00:00.000Z' });
  store.recordAction({ dedupeKey: rows[1].dedupe_key, jobId: rows[1].id, action: 'applied', at: '2026-11-20T00:00:00.000Z' });
  const must = checkTargets(store.db, { asOf: NOW }).filter((t) => t.must).map((t) => t.id);
  assert.deepEqual(must, [rows[1].id]);
  let t = 0;
  const r = await verifyPostings({ store, http: fakeHttp({ 'https://jobs.acme.com/jobs/2000': live('Support Analyst 2') }), now: () => NOW, budgetMs: 0, clock: () => (t += 10), concurrency: 1 });
  assert.deepEqual([r.checked, r.skipped], [1, 1]);
  store.close();
});

test('optional checks cover only jobs in an eligible location; must-checks cover every location', () => {
  const { store, emp } = storeWith(['1']);
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('1'), job('2', { location: 'Chicago, IL' }), job('3', { location: 'Remote - US' })], '2026-11-24T14:00:00.000Z');
  const rows = store.db.prepare('SELECT id, dedupe_key, loc_class FROM sourced_jobs ORDER BY id').all();
  store.saveMatchRun('2026-11-24', rows.map((r) => ({ dedupeKey: r.dedupe_key, jobId: r.id, engineVersion: 2, status: 'hidden', score: 50, confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] })), { at: NOW });
  const chicago = rows.find((r) => r.loc_class === 'us_other');
  assert.deepEqual(checkTargets(store.db, { asOf: NOW }).map((t) => t.id).sort(), rows.filter((r) => r !== chicago).map((r) => r.id).sort());
  store.recordAction({ dedupeKey: chicago.dedupe_key, action: 'saved', at: NOW });
  assert.ok(checkTargets(store.db, { asOf: NOW }).some((t) => t.id === chicago.id && t.must), 'a saved job is checked wherever it is');
});
