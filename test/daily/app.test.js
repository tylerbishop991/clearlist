import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { runStatus } from '../../server/daily/status.js';
import { esc, safeUrl } from '../../server/daily/render.js';
import { loadSettings } from '../../server/config.js';

const PROFILE = {
  targetFamilies: ['app_support', 'qa_test', 'tech_support'],
  skills: { sql: { level: 'intermediate', years: 4, evidence: 'SQL every day' }, linux: { level: 'intermediate', years: 3 } },
  gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};
let NOW = new Date().toISOString();
const DESC = 'Requirements\n- 3+ years supporting production applications with SQL\n- Experience with Linux\n- SQL query skills required';
const job = (id, over = {}) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title: 'Application Support Analyst',
  location: 'Dallas, TX', url: `https://jobs.example/${id}`, postedAt: new Date(Date.now() - 2 * 86400000).toISOString(), description: DESC, ...over });

let dir;
let store;
let server;
let base;
let port;

async function call(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}
const post = (p, body, extra = {}) => call('POST', p, { body, headers: { origin: base, 'content-type': 'application/json', ...extra } });

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-daily-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json') }));
  store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [
    job('1'),
    job('2', { title: 'QA Analyst <script>alert(1)</script>', url: 'javascript:alert(1)' }),
    job('3', { title: 'Senior Application Support Analyst' }),
    job('4', { title: 'Help Desk Technician', location: 'Seattle, WA' }),
  ]);
  rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
  server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  app = createApp({ store, dir, port, now: () => NOW });
});
let app;
after(() => { server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Today lists shown jobs with reasons and buttons, escaped, with a strict CSP', async () => {
  const r = await call('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-security-policy'], /default-src 'none'; script-src 'nonce-/);
  assert.match(r.text, /Application Support Analyst/);
  assert.match(r.text, /data-act="applied"/);
  assert.doesNotMatch(r.text, /<script>alert/);
  assert.doesNotMatch(r.text, /href="javascript:/);
  assert.doesNotMatch(r.text, /Senior Application Support Analyst/);
});

test('Filtered out puts every hidden job under one group with its reason', async () => {
  const r = await call('GET', '/filtered');
  assert.equal(r.status, 200);
  assert.match(r.text, /Seniority <span>1<\/span>/);
  assert.match(r.text, /Location <span>1<\/span>/);
  assert.match(r.text, /Seniority: title says &quot;Senior&quot;/);
});

test('requests from another host or origin are refused', async () => {
  assert.equal((await call('GET', '/', { headers: { host: `evil.example:${port}` } })).status, 403);
  assert.equal((await post('/api/action', { key: 'x', action: 'saved' }, { origin: 'http://evil.example' })).status, 403);
  const noOrigin = await call('POST', '/api/action', { body: { key: 'x', action: 'saved' }, headers: { 'content-type': 'application/json' } });
  assert.equal(noOrigin.status, 403);
  assert.equal((await post('/api/action', 'key=x', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await post('/api/action', 'x'.repeat(30000))).status, 413);
  assert.equal((await post('/api/action', '{bad')).status, 400);
});

test('actions: validated, recorded, move the job to Done, and Undo brings it back', async () => {
  const key = store.matchResults().find((r) => r.title === 'Application Support Analyst').dedupe_key;
  assert.equal((await post('/api/action', { key: 'nope', action: 'saved' })).status, 400);
  assert.equal((await post('/api/action', { key, action: 'delete' })).status, 400);
  assert.equal((await post('/api/action', { key, action: 'not_for_me', reason: 'boredom' })).status, 400);
  const ok = await post('/api/action', { key, action: 'not_for_me', reason: 'pay', note: 'too low' });
  assert.equal(ok.status, 200);
  const a = store.latestActions([key]).get(key);
  assert.equal(a.action, 'not_for_me');
  assert.equal(a.reason, 'pay');
  assert.ok(a.score > 0 && a.job_id);
  let page = (await call('GET', '/')).text;
  assert.match(page, /<h2>Done<\/h2>[\s\S]*Not for me · pay/);
  assert.equal((await post('/api/action', { key, action: 'cleared' })).status, 200);
  page = (await call('GET', '/')).text;
  assert.doesNotMatch(page, /<h2>Done<\/h2>/);
});

test('settings: a valid change saves and re-checks at once; a bad one changes nothing', async () => {
  const file = path.join(dir, 'settings.json');
  const r = await post('/api/settings', { rejectRules: { seniority: { enabled: false } }, showAt: 60 });
  assert.equal(r.status, 200);
  assert.ok(r.json().shown >= 2);
  assert.match((await call('GET', '/')).text, /Senior Application Support Analyst/);
  const before = fs.readFileSync(file, 'utf8');
  const bad = await post('/api/settings', { rejectRules: { yearsAbove: { max: 'lots' } } });
  assert.equal(bad.status, 400);
  assert.match(bad.json().error, /yearsAbove\.max/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.match((await call('GET', '/settings')).text, /Save and re-check/);
  await post('/api/settings', { rejectRules: { seniority: { enabled: true } } });
});

test('status: stale banner after 26 hours, failed update shown, missing files tolerated', () => {
  const at = store.db.prepare('SELECT MAX(created_at) t FROM match_results').get().t;
  const plus = (h) => new Date(Date.parse(at) + h * 3600000).toISOString();
  assert.equal(runStatus({ dir, store, now: plus(25) }).stale, false);
  const late = runStatus({ dir, store, now: plus(27) });
  assert.equal(late.stale, true);
  assert.match(late.problems[0], /27 hours ago/);
  fs.writeFileSync(path.join(dir, 'update-status.json'), '﻿' + JSON.stringify({ result: 'failed', failedStep: 'smoke', error: 'boom', current: 'v0.1.0' }));
  assert.match(runStatus({ dir, store, now: plus(1) }).problems.join(), /update failed at "smoke": boom/);
  fs.rmSync(path.join(dir, 'update-status.json'));
  assert.deepEqual(runStatus({ dir: path.join(dir, 'missing'), now: NOW }).problems, ['No run has finished yet.']);
});

test('escaping helpers', () => {
  assert.equal(esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(safeUrl('javascript:alert(1)'), '#');
  assert.equal(safeUrl('https://ok.example/a?b=1'), 'https://ok.example/a?b=1');
});
