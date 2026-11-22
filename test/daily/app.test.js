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
import { esc, safeUrl, evidence, reasonText, when, monogram } from '../../server/daily/render.js';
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
  // The CSP allows only the nonced <style>: no style="" attribute may appear on any page.
  for (const page of ['/', '/done', '/filtered', '/settings']) assert.doesNotMatch((await call('GET', page)).text, /\sstyle="/, page);
  assert.match(r.text, /role="listbox"[\s\S]*role="option"/);
  assert.match(r.text, /<section class="job paper first" id="job-0"[^>]*>/);
  // Six sections plus a Settings gear; Done and Filtered out are tabs under Today.
  assert.match(r.text, /<nav class="tabs" aria-label="Sections">[\s\S]*href="\/applications"[\s\S]*href="\/jobs"[\s\S]*href="\/companies"[\s\S]*href="\/profile"[\s\S]*href="\/insights"/);
  assert.match(r.text, /<a class="gear" href="\/settings" aria-label="Settings"/);
  assert.match(r.text, /<nav class="subtabs" aria-label="Today">[\s\S]*href="\/filtered">Filtered out <span class="num" data-count="hidden">2<\/span>/);
  // Layout: the sidebar with today's run, the up-next strip, the focus card with its dock.
  // The Docket: a top bar, a deck (top card plus the cards beneath), a stamp on every card.
  assert.match(r.text, /<header class="top">[\s\S]*<nav class="tabs"/);
  assert.match(r.text, /<div class="deck" id="deck"><div class="under u1 paper" aria-hidden="true">/);
  assert.match(r.text, /<section class="job paper first" id="job-0"[^>]*>\s*<div class="stamp" aria-hidden="true"><\/div>/);
  // Phones get one decision bar outside the cards.
  assert.match(r.text, /<div class="actions phonebar" aria-label="Decide" role="group">/);
  assert.match(r.text, /<div class="score (strong|good|fair)" role="img" aria-label="Match \d+ of 100/);
  assert.match(r.text, /class="list queue" role="listbox" aria-orientation="horizontal"/);
  assert.match(r.text, /<div class="actions dock">[\s\S]*?data-nav="1"/);
  assert.match(r.text, /<div role="progressbar" aria-labelledby="prog-l" aria-valuemin="0" aria-valuemax="[1-9]/);
});

test('Filtered out puts every hidden job under one group with its reason', async () => {
  const r = await call('GET', '/filtered');
  assert.equal(r.status, 200);
  assert.match(r.text, /Seniority <span class="pill num">1<\/span><a href="\/settings#rule-seniority">/);
  assert.match(r.text, /Location <span class="pill num">1<\/span><\/summary>/);
  assert.match((await call('GET', '/settings')).text, /id="rule-seniority"[\s\S]*?Hides 1 today/);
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
  let page = (await call('GET', '/done')).text;
  assert.match(page, /data-chg="[^"]+"[^>]*>Not for me · Pay ▾/);
  // Changing the reason on Done is a new not_for_me action; the newest one wins.
  assert.equal((await post('/api/action', { key, action: 'not_for_me', reason: 'company' })).status, 200);
  assert.match((await call('GET', '/done')).text, /Not for me · Company ▾/);
  assert.equal((await post('/api/action', { key, action: 'cleared' })).status, 200);
  page = (await call('GET', '/done')).text;
  assert.doesNotMatch(page, /Not for me ·/);
  assert.match(page, /Nothing decided yet today/);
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

test('status: freshness needs both a sourcing run and a matching run within 26 hours', () => {
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-status-'));
  const logs = path.join(sdir, 'logs');
  fs.mkdirSync(logs);
  const at = Date.parse('2026-11-21T06:00:00Z');
  const log = (name, t) => { const f = path.join(logs, name); fs.writeFileSync(f, '{}'); fs.utimesSync(f, t / 1000, t / 1000); };
  const plus = (h) => new Date(at + h * 3600000).toISOString();
  assert.deepEqual(runStatus({ dir: sdir, now: plus(1) }).problems, ['No run has finished yet.']);
  log('sourcing-run-a.json', at);
  assert.match(runStatus({ dir: sdir, now: plus(1) }).problems[0], /never matched/);
  log('match-run-2026-11-21.json', at);
  assert.equal(runStatus({ dir: sdir, now: plus(25) }).stale, false);
  const late = runStatus({ dir: sdir, now: plus(27) });
  assert.equal(late.stale, true);
  assert.match(late.problems[0], /27 hours ago/);
  // Matching again (as a Settings re-check would through the store) does not count; only logs do.
  log('match-run-2026-11-22.json', at + 26 * 3600000);
  assert.match(runStatus({ dir: sdir, now: plus(28) }).problems[0], /last collected 28 hours ago/);
  fs.writeFileSync(path.join(logs, 'daily-run-2026-11-21.json'), JSON.stringify({ at: plus(0), steps: [{ name: 'update', exit: 2, ok: true, note: 'deferred' }, { name: 'backup', exit: 1, ok: false, note: 'exited with 1' }] }));
  const named = runStatus({ dir: sdir, now: plus(1) }).problems.join(' ');
  assert.match(named, /the backup step did not finish: exited with 1/);
  assert.doesNotMatch(named, /update step/);
  fs.writeFileSync(path.join(sdir, 'update-status.json'), '﻿' + JSON.stringify({ result: 'failed', failedStep: 'smoke', error: 'boom', current: 'v0.1.0' }));
  assert.match(runStatus({ dir: sdir, now: plus(1) }).problems.join(), /update failed at "smoke": boom/);
  fs.rmSync(sdir, { recursive: true, force: true });
});

test('review cases: bad bodies, hidden jobs, Unsave, Done is today only, warnings and a broken settings file', async () => {
  assert.equal((await post('/api/action', 'null')).status, 400);
  assert.equal((await post('/api/action', '[1]')).status, 400);
  const results = store.matchResults();
  const hidden = results.find((r) => r.status === 'hidden');
  assert.equal((await post('/api/action', { key: hidden.dedupe_key, action: 'applied' })).status, 400);
  const key = results.find((r) => r.status === 'shown').dedupe_key;
  assert.equal((await post('/api/action', { key, action: 'saved', note: { x: 1 } })).status, 400);
  await post('/api/action', { key, action: 'saved' });
  assert.match((await call('GET', '/')).text, /data-act="cleared"[^>]*>Unsave/);
  assert.match((await call('GET', '/done')).text, /<span class="status sv">Saved<\/span>/);
  await post('/api/action', { key, action: 'cleared' });
  // A decision from an earlier day is not listed under Done.
  store.recordAction({ dedupeKey: key, jobId: results.find((r) => r.dedupe_key === key).job_id, action: 'applied', at: '2020-01-01T12:00:00Z' });
  const page = (await call('GET', '/done')).text;
  assert.doesNotMatch(page, /<span class="status ap">/);
  store.recordAction({ dedupeKey: key, action: 'cleared' });
  // Missing profile: saved, with a warning instead of a count.
  const file = path.join(dir, 'settings.json');
  const saved = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, JSON.stringify({ profilePath: path.join(dir, 'nope.json') }));
  const w = (await post('/api/settings', { showAt: 60 })).json();
  assert.equal(w.shown, null);
  assert.match(w.warning, /profile not found/);
  // A broken settings file still renders the Settings page with the problem.
  fs.writeFileSync(file, '{ broken');
  const s = await call('GET', '/settings');
  assert.equal(s.status, 200);
  assert.match(s.text, /could not be read/);
  fs.writeFileSync(file, saved);
});

test('status API, unknown paths and methods, and the earlier-decisions count', async () => {
  const s = await call('GET', '/api/status');
  assert.equal(s.status, 200);
  assert.ok(Array.isArray(s.json().problems));
  assert.equal((await call('GET', '/nope')).status, 404);
  assert.equal((await call('DELETE', '/')).status, 405);
  assert.equal((await post('/api/nope', {})).status, 404);
  const key = store.matchResults().find((r) => r.status === 'shown').dedupe_key;
  store.recordAction({ dedupeKey: key, action: 'applied', at: '2020-01-01T12:00:00Z' });
  assert.match((await call('GET', '/done')).text, /1 you decided on before today is not listed/);
  assert.match((await call('GET', '/')).text, /<dt><kbd>u<\/kbd><\/dt><dd>Undo the last decision/);
  store.recordAction({ dedupeKey: key, action: 'cleared' });
});

test('an empty store re-check says so instead of reporting zero jobs', async () => {
  const empty = openStore(':memory:');
  const emptyApp = createApp({ store: empty, dir, port, now: () => NOW });
  const prev = app;
  app = emptyApp;
  try {
    // Every page renders with nothing in the store.
    for (const page of ['/', '/done', '/filtered', '/settings']) assert.equal((await call('GET', page)).status, 200, page);
    assert.match((await call('GET', '/')).text, /No results yet/);
    const r = (await post('/api/settings', { showAt: 60 })).json();
    assert.match(r.warning, /no open jobs/);
    // A failing store takes down Today, not Settings (where the problem may need fixing).
    const broken = { matchResults() { throw new Error('disk gone'); } };
    app = createApp({ store: broken, dir, port, now: () => NOW });
    assert.equal((await call('GET', '/')).status, 500);
    const s = await call('GET', '/settings');
    assert.equal(s.status, 200);
    assert.match(s.text, /Save and re-check/);
  } finally {
    app = prev;
    empty.close();
  }
});

test('Today list groups: options sit in groups, saved ones under a labelled Saved group', async () => {
  const key = store.matchResults().find((r) => r.status === 'shown').dedupe_key;
  await post('/api/action', { key, action: 'saved' });
  const page = (await call('GET', '/')).text;
  assert.match(page, /role="listbox"[^>]*><div role="group" aria-label="To review">/);
  assert.match(page, /<div role="group" aria-labelledby="saved-l"><div class="label sub" id="saved-l">Saved<\/div><button[^>]*role="option"/);
  assert.doesNotMatch(page, /role="presentation"/);
  await post('/api/action', { key, action: 'cleared' });
});

test('self-hosted fonts: allow-listed, woff2, cacheable; the CSP allows only this server', async () => {
  for (const f of ['fraunces', 'geist', 'geist-mono']) {
    const r = await call('GET', `/fonts/${f}.woff2`);
    assert.equal(r.status, 200, f);
    assert.equal(r.headers['content-type'], 'font/woff2');
    assert.match(r.headers['cache-control'], /immutable/);
  }
  assert.equal((await call('GET', '/fonts/../app.js')).status, 404);
  assert.equal((await call('GET', '/fonts/other.woff2')).status, 404);
  assert.match((await call('GET', '/')).headers['content-security-policy'], /font-src 'self'/);
});

test('product pages: every section renders, escapes store text, and refuses unknown ids', async () => {
  const shown = store.matchResults().find((r) => r.status === 'shown');
  const pages = ['/jobs', '/jobs?q=support&loc=dfw&min=55&status=all', '/companies', '/company/acme', `/job/${encodeURIComponent(shown.dedupe_key)}`, '/profile', '/insights', '/applications', '/resumes', '/welcome'];
  for (const p of pages) {
    const r = await call('GET', p);
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(r.text, /<script>alert/, p);
    assert.doesNotMatch(r.text, /\sstyle="/, p);
  }
  const job = (await call('GET', `/job/${encodeURIComponent(shown.dedupe_key)}`)).text;
  assert.match(job, /<h1 class="title">Application Support Analyst<\/h1>/);
  assert.match(job, /The posting<\/div><div class="posting">/);
  const search = (await call('GET', '/jobs?q=Support')).text;
  assert.match(search, /<table class="register">[\s\S]*Application Support Analyst/);
  assert.match((await call('GET', '/jobs?q=QA')).text, /QA Analyst &lt;script&gt;/);
  // Odd query values fall back to safe defaults instead of reaching SQL.
  assert.equal((await call('GET', '/jobs?loc=%27%3BDROP&min=abc&status=nope&offset=-5')).status, 200);
  assert.match((await call('GET', '/companies')).text, /<a href="\/company\/acme">Acme<\/a>/);
  assert.match((await call('GET', '/profile')).text, /Skills and evidence/);
  assert.match((await call('GET', '/insights')).text, /Most asked-for skills/);
  assert.equal((await call('GET', '/job/nope')).status, 404);
  assert.equal((await call('GET', '/company/nope')).status, 404);
});

test('escaping helpers', () => {
  assert.equal(esc('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(safeUrl('javascript:alert(1)'), '#');
  assert.equal(safeUrl('https://ok.example/a?b=1'), 'https://ok.example/a?b=1');
});

test('company monograms: two letters, Unicode-safe, stable colour per company', () => {
  assert.equal(monogram('Capital One Financial Corporation').letters, 'CO');
  assert.equal(monogram('7-Eleven, Inc.').letters, '7E');
  assert.equal(monogram('Banco Ofício').letters, 'BO');
  assert.equal(monogram('ßeta').letters, 'SS');
  assert.equal(monogram('𝔸cme Labs').letters, '𝔸L');
  assert.equal(monogram('The Company').letters, '?');
  assert.equal(monogram(null).letters, '?');
  assert.equal(monogram('Acme').hue, monogram('Acme Inc').hue);
  for (const n of ['a', 'Zeta', 'Ünïcode']) assert.ok(monogram(n).hue >= 0 && monogram(n).hue < 8);
});

test('display helpers: evidence labels, readable reasons, local times', () => {
  const e = evidence('3+ years of experience with SQL and data analysis: you have SQL validation at Verizon');
  assert.equal(e.label, 'SQL data analysis · 3+ yrs');
  assert.equal(e.ev, 'SQL validation at Verizon');
  assert.match(e.ask, /^3\+ years of experience with SQL/);
  assert.deepEqual(evidence('Remote role in the US'), { label: null, ev: 'Remote role in the US', ask: 'Remote role in the US' });
  assert.equal(reasonText('location: Toronto (non_us)'), 'Toronto (outside the US)');
  assert.equal(reasonText('Seniority: title says "Senior"'), 'Seniority: title says "Senior"');
  assert.equal(reasonText(undefined), '');
  assert.equal(when(null, NOW), '');
  assert.match(when(NOW, NOW), /^\d{1,2}:\d{2} [AP]M$/);
  assert.match(when('2020-01-01T12:00:00Z', NOW), /^(Jan|Dec) \d{1,2}, /);
});

test('pay text reads as one annual figure, and doubtful amounts are dropped', async () => {
  const { annualPay } = await import('../../server/daily/pay.js');
  const cases = [
    ['$25 - $32 per hour', 59280], ['$72,000 - $95,000', 83500], ['$100-$120k', 110000], ['$100-120k', 110000], ['$65-85k', 75000],
    ['$80,000 to 100,000', 90000], ['$100k - $120k', 110000], ['$30/hr', 62400], ['$8,000 per month', 96000],
    ['$180', null], ['$10', null], ['', null], [null, null], ['competitive', null], ['$2,000,000', null],
  ];
  for (const [text, want] of cases) assert.equal(annualPay(text), want, String(text));
});

test('product pages: review cases (copies, bad links, odd profiles, foreign databases, fresh insights)', async () => {
  // A job posted on two boards is one row, and the total agrees.
  const other = store.upsertEmployer({ slug: 'acme-2', name: 'Acme' });
  store.syncBoardJobs(other, 'lever', 'acme', [job('1', { ats: 'lever' })]);
  const all = (await call('GET', '/jobs?status=all')).text;
  const hrefs = [...all.matchAll(/href="(\/job\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(hrefs).size, hrefs.length, 'each job once');
  // Malformed escapes and fractional paging are handled, not 500s.
  assert.equal((await call('GET', '/job/%')).status, 404);
  assert.equal((await call('GET', '/company/%ZZ')).status, 404);
  assert.equal((await call('GET', '/jobs?offset=1.5')).status, 200);
  assert.equal((await call('GET', '/jobs?q=%25_%5C')).status, 200);
  // Resume Copilot's database: unreadable or odd ones show a problem; foreign values are escaped.
  const copilot = path.join(dir, 'copilot.db');
  fs.writeFileSync(copilot, 'not a database');
  let r = await call('GET', '/resumes');
  assert.equal(r.status, 200);
  assert.match(r.text, /could not be read/);
  fs.rmSync(copilot);
  const { DatabaseSync } = await import('node:sqlite');
  let cdb = new DatabaseSync(copilot);
  cdb.exec('CREATE TABLE other (x)');
  cdb.close();
  assert.match((await call('GET', '/resumes')).text, /could not be read/);
  fs.rmSync(copilot);
  cdb = new DatabaseSync(copilot);
  cdb.exec('CREATE TABLE jobs (id INTEGER, created_at TEXT, company TEXT, title TEXT, url TEXT, ats_score, status TEXT)');
  cdb.prepare('INSERT INTO jobs VALUES (1, ?, ?, ?, ?, ?, ?)').run(NOW, 'Co <b>', 'Role', 'javascript:alert(1)', '<img src=x onerror=alert(1)>', 'applied');
  cdb.close();
  r = await call('GET', '/resumes');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /<img src=x/);
  assert.doesNotMatch(r.text, /Co <b>/);
  fs.rmSync(copilot);
  // A loadable profile with odd shapes still renders.
  const odd = createApp({ store, dir, port, now: () => NOW, loadProfile: () => ({ skills: { sql: null, linux: 'yes' }, targetFamilies: 'app_support', dealBreakers: 'none', eligibleLocations: null }) });
  const prev = app;
  app = odd;
  try {
    r = await call('GET', '/profile');
    assert.equal(r.status, 200);
    assert.match(r.text, /Skills and evidence/);
  } finally { app = prev; }
  // Insights follow a changed posting even when the count and run are the same.
  const before = (await call('GET', '/insights')).text;
  const open = store.db.prepare('SELECT id FROM sourced_jobs WHERE closed_at IS NULL ORDER BY id LIMIT 1').get();
  store.db.prepare('UPDATE sourced_jobs SET description = ? WHERE id = ?').run(`${DESC}\nPay: $90,000 - $110,000 per year`, open.id);
  assert.notEqual((await call('GET', '/insights')).text, before);
});

test('Jobs rack: every open job once as a slip, safe data, and a search shows the list alone', async () => {
  const r = await call('GET', '/jobs');
  assert.equal(r.status, 200);
  assert.match(r.text, /<section class="rack"/);
  const data = JSON.parse(/<script type="application\/json" id="rack-data">([\s\S]*?)<\/script>/.exec(r.text)[1]);
  const keys = data.rows.map((row) => row[0]);
  assert.equal(new Set(keys).size, keys.length, 'one row per job');
  const open = store.db.prepare("SELECT COUNT(DISTINCT m.dedupe_key) AS n FROM match_results m JOIN sourced_jobs j ON j.dedupe_key = m.dedupe_key AND j.closed_at IS NULL WHERE m.run_date = (SELECT MAX(run_date) FROM match_results)").get().n;
  assert.equal(keys.length, open);
  // Store text is escaped in the SVG and cannot end the data script.
  assert.doesNotMatch(r.text, /<script>alert/);
  assert.ok(data.rows.some((row) => row[1].includes('<script>')), 'the title survives as data');
  assert.doesNotMatch(/id="rack-data">([\s\S]*?)<\/script>/.exec(r.text)[1], /</);
  assert.equal((r.text.match(/<rect class="s /g) || []).length >= keys.length, true, 'every job is drawn (desktop and phone)');
  assert.match(r.text, /id="rack-line" type="range" min="0" max="100" step="1" value="\d+"/);
  assert.doesNotMatch((await call('GET', '/jobs?q=support')).text, /class="rack"/);
  assert.doesNotMatch((await call('GET', '/jobs?offset=50')).text, /class="rack"/);
});
