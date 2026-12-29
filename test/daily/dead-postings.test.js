// Today never shows a removed posting, never puts an unchecked one first, and says why one left.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp } from '../../server/daily/app.js';

const NOW = '2026-11-24T16:00:00.000Z';
const job = (id, title) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title, location: 'Dallas, TX',
  url: `https://jobs.acme.com/jobs/${id}000`, postedAt: '2026-11-23T00:00:00.000Z', description: 'Requirements\n- SQL' });

let dir; let store; let server; let port; let ids; let realApp; const checks = [];
let verdict = { state: 'live', reason: 'The posting page shows the job' };
const get = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, text }));
  }).on('error', reject);
});
const post = (p, body, headers = {}) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = http.request({
    host: '127.0.0.1', port, path: p, method: 'POST',
    headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json', ...realApp.csrfHeaders(), ...headers },
  }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
  });
  req.on('error', reject);
  req.write(data);
  req.end();
});

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-dead-'));
  store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('1', 'Removed Systems Analyst'), job('2', 'Unchecked Support Analyst'), job('3', 'Checked QA Analyst'), job('4', 'Saved Removed Analyst')], '2026-11-24T14:00:00.000Z');
  ids = Object.fromEntries(store.db.prepare('SELECT external_id, id, dedupe_key FROM sourced_jobs').all().map((r) => [r.external_id, r]));
  // The removed one scored highest: before this fix it was the top pick.
  const score = { 1: 91, 2: 88, 3: 70, 4: 80 };
  store.saveMatchRun('2026-11-24', Object.entries(ids).map(([x, r]) => ({ dedupeKey: r.dedupe_key, jobId: r.id, engineVersion: 2, status: 'shown', score: score[x], confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] })), { at: NOW });
  store.recordCheck(ids[1].id, { state: 'dead', reason: 'Employer removed the posting' }, '2026-11-24T15:00:00.000Z');
  store.recordCheck(ids[3].id, { state: 'live', reason: 'The posting page shows the job' }, '2026-11-24T15:30:00.000Z');
  store.recordAction({ dedupeKey: ids[4].dedupe_key, jobId: ids[4].id, action: 'saved', at: '2026-11-24T14:30:00.000Z' });
  store.recordCheck(ids[4].id, { state: 'dead', reason: 'Employer removed the posting' }, '2026-11-24T15:00:00.000Z');
  const checkJob = async (j) => { checks.push(j.id); return verdict; };
  const app = createApp({ store, dir, port: 0, now: () => NOW, checkJob });
  server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  // The app checks Host against its port: rebuild it with the real one.
  realApp = createApp({ store, dir, port, now: () => NOW, checkJob });
  server.removeAllListeners('request');
  server.on('request', (req, res) => realApp(req, res));
});
after(() => { server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Today leaves out removed postings, saved or not, and puts the checked one first', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /Removed Systems Analyst/);
  assert.doesNotMatch(r.text, /Saved Removed Analyst/);
  const checked = r.text.indexOf('Checked QA Analyst');
  const unchecked = r.text.indexOf('Unchecked Support Analyst');
  assert.ok(checked > 0 && unchecked > 0, 'both are listed');
  assert.ok(checked < unchecked, 'the verified job is the top pick, though it scores lower');
  assert.match(r.text, /Check before applying/);
  assert.match(r.text, /the posting has not been checked yet/);
});

test('Filtered out lists the removed postings with a plain reason', async () => {
  const r = await get('/filtered');
  assert.match(r.text, /Employer removed the posting/);
  assert.match(r.text, /Removed Systems Analyst/);
  assert.match(r.text, /Saved Removed Analyst/);
});

test('Jobs leaves out removed postings', async () => {
  const r = await get('/jobs?tab=all');
  assert.doesNotMatch(r.text, /Removed Systems Analyst/);
  assert.match(r.text, /Checked QA Analyst/);
});

test('opening a job re-checks its posting at most once an hour and records what it found', async () => {
  checks.length = 0;
  await get(`/job/${encodeURIComponent(ids[3].dedupe_key)}`);
  assert.deepEqual(checks, [], 'checked half an hour ago: no new check');
  verdict = { state: 'dead', reason: 'Employer removed the posting' };
  const r = await get(`/job/${encodeURIComponent(ids[2].dedupe_key)}`);
  assert.deepEqual(checks, [ids[2].id]);
  assert.match(r.text, /Closed/, 'the page shows what the check found');
  assert.equal(store.db.prepare('SELECT closed_reason FROM sourced_jobs WHERE id = ?').get(ids[2].id).closed_reason, 'removed');
  assert.doesNotMatch((await get('/')).text, /Unchecked Support Analyst/, 'and it is gone from Today');
});

test('user can manually report a dead posting (Posting gone) and undo it without polluting user_actions', async () => {
  const key = ids[3].dedupe_key;
  const actionsBefore = store.db.prepare('SELECT COUNT(*) AS n FROM user_actions').get().n;

  // CSRF required
  const unauth = await post('/api/job/gone', { key, gone: true }, { cookie: '', 'x-clearlist-csrf': '' });
  assert.equal(unauth.status, 403);

  // Unknown key -> 404
  assert.equal((await post('/api/job/gone', { key: 'missing:job', gone: true })).status, 404);

  // Report Checked QA Analyst gone
  const goneRes = await post('/api/job/gone', { key, gone: true });
  assert.equal(goneRes.status, 200);
  assert.equal(goneRes.json().ok, true);
  assert.equal(goneRes.json().gone, true);

  // Zero user_actions added (does not train not_for_me learned filters)
  const actionsAfter = store.db.prepare('SELECT COUNT(*) AS n FROM user_actions').get().n;
  assert.equal(actionsAfter, actionsBefore, 'never pollutes user_actions or learned filters');

  // Removed from Today & Jobs, listed on Filtered out as Reported gone by you, shown as Closed with Reopen on /job/:key
  assert.doesNotMatch((await get('/')).text, /Checked QA Analyst/);
  assert.doesNotMatch((await get('/jobs?tab=all')).text, /Checked QA Analyst/);
  const filt = await get('/filtered');
  assert.match(filt.text, /Checked QA Analyst/);
  assert.match(filt.text, /Reported gone by you/);
  const jobPage = await get(`/job/${encodeURIComponent(key)}`);
  assert.match(jobPage.text, /Reopen posting/);

  // Undo (gone: false) restores it to Today and Jobs
  const undoRes = await post('/api/job/gone', { key, gone: false });
  assert.equal(undoRes.status, 200);
  assert.equal(undoRes.json().gone, false);
  const backToday = await get('/');
  assert.match(backToday.text, /Checked QA Analyst/, 'restored to Today after Undo');
  assert.match(backToday.text, /Posting gone/, 'Today card renders Posting gone button');
});

