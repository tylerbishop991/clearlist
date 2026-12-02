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
import { esc, safeUrl, evidence, reasonText, when, monogram, pageLayout } from '../../server/daily/render.js';
const renderLayoutFor = (status, now) => pageLayout({ title: 't', active: '/', status, now, body: '', nonce: 'n' });
import { loadSettings } from '../../server/config.js';
import { localDate } from '../../server/matching/run.js';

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
const post = (p, body, extra = {}) => call('POST', p, { body, headers: { ...app.csrfHeaders(), origin: base, 'content-type': 'application/json', ...extra } });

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
  // Six sections plus a Settings gear.
  assert.match(r.text, /<nav class="tabs" aria-label="Sections">[\s\S]*href="\/applications"[\s\S]*href="\/jobs"[\s\S]*href="\/companies"[\s\S]*href="\/profile"[\s\S]*href="\/insights"/);
  assert.match(r.text, /<a class="gear" href="\/settings" aria-label="Settings"/);
  // Today: one job at a time. A progress strip of buttons, the Jobs detail for each, up next, and Previous / Next.
  assert.match(r.text, /<div class="board today2" data-start="\d+">/);
  assert.match(r.text, /<div class="prog" role="group" aria-label="Today's jobs"><button type="button" class="dash b-(hi|mid|lo)" data-i="0" aria-label="[^"]+, match \d+"/);
  assert.match(r.text, /<article class="pane" id="pane-0"[^>]*>[\s\S]*class="tile s2 verdict v-(hi|mid|lo)"/);
  assert.match(r.text, /<aside class="tdnext" aria-label="Up next">/);
  assert.match(r.text, /data-move="-1">← Previous<\/button>[\s\S]*data-move="1">Next job →/);
  assert.match(r.text, /href="\/filtered">Filtered out<\/a>/);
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
  assert.match(runStatus({ dir: sdir, now: plus(28) }).problems[0], /last collected 28 hours ago/, 'no collection started that day: not "stopped early"');
  fs.writeFileSync(path.join(logs, 'daily-run-2026-11-21.json'), JSON.stringify({ at: plus(0), steps: [{ name: 'update', exit: 2, ok: true, note: 'deferred' }, { name: 'backup', exit: 1, ok: false, note: 'exited with 1' }] }));
  const named = runStatus({ dir: sdir, now: plus(1) }).problems.join(' ');
  assert.match(named, /the backup step did not finish: exited with 1/);
  assert.doesNotMatch(named, /update step/);
  fs.writeFileSync(path.join(sdir, 'update-status.json'), '﻿' + JSON.stringify({ result: 'failed', failedStep: 'smoke', error: 'boom', current: 'v0.1.0' }));
  assert.match(runStatus({ dir: sdir, now: plus(1) }).problems.join(), /update failed at "smoke": boom/);
  fs.rmSync(sdir, { recursive: true, force: true });
});

test('status: a collection that stopped early is named in plain words, and the header says which day the jobs are from', () => {
  const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-status-'));
  const logs = path.join(sdir, 'logs');
  fs.mkdirSync(logs);
  const log = (name, iso) => { const f = path.join(logs, name); fs.writeFileSync(f, '{}'); const t = Date.parse(iso) / 1000; fs.utimesSync(f, t, t); };
  // Sunday's run finished; Monday's stopped after 4 seconds, and matching still ran.
  log('sourcing-run-sun.json', '2026-11-22T14:40:00Z');
  log('sourcing-2026-11-23.jsonl', '2026-11-23T14:00:06Z');
  log('match-run-2026-11-23.json', '2026-11-23T14:00:07Z');
  fs.writeFileSync(path.join(logs, 'daily-run-2026-11-23.json'), JSON.stringify({ at: '2026-11-23T14:00:08Z', steps: [{ name: 'sourcing', exit: -1073740791, ok: false, note: 'exited with -1073740791' }] }));
  const s = runStatus({ dir: sdir, now: '2026-11-23T17:00:00Z' });
  assert.deepEqual([s.behind, s.collecting], [true, false]);
  assert.deepEqual(s.problems, ["This morning's job collection stopped before it finished, so the jobs here were collected Sunday, Nov 22. The next run catches up."], 'one plain message, not the exit code too');
  const html = renderLayoutFor(s, '2026-11-23T17:00:00Z');
  assert.match(html, /<span><span class="fwide">Jobs from <\/span>Sun, Nov 22<\/span>/);
  assert.match(html, /job collection stopped before it finished/);
  // Five minutes after a crash, matching has run: the header must not say it is still collecting.
  const crashed = runStatus({ dir: sdir, now: '2026-11-23T14:05:00Z' });
  assert.deepEqual([crashed.behind, crashed.collecting], [true, false]);
  // While the next collection is writing its log, the header says so.
  log('sourcing-2026-11-24.jsonl', '2026-11-24T14:05:00Z');
  const now = runStatus({ dir: sdir, now: '2026-11-24T14:06:00Z' });
  assert.equal(now.collecting, true);
  assert.match(renderLayoutFor(now, '2026-11-24T14:06:00Z'), /<span>Collecting<span class="fwide"> jobs now<\/span><\/span>/);
  // A healthy run marks its steps "running" when it starts: no alert while it collects.
  fs.writeFileSync(path.join(logs, 'daily-run-2026-11-24.json'), JSON.stringify({ at: '2026-11-24T14:00:01Z', steps: ['sourcing', 'backup', 'match'].map((name) => ({ name, exit: 'running', ok: false, note: 'still running, or stopped before it finished' })) }));
  assert.doesNotMatch(runStatus({ dir: sdir, now: '2026-11-24T14:06:00Z' }).problems.join(' '), /did not finish/);
  assert.match(runStatus({ dir: sdir, now: '2026-11-24T16:30:00Z' }).problems.join(' '), /sourcing step did not finish: still running/, 'hours later it is a problem');
  // A normal day: collected and matched today.
  log('sourcing-run-tue.json', '2026-11-24T14:40:00Z');
  log('match-run-2026-11-24.json', '2026-11-24T14:41:00Z');
  const ok = runStatus({ dir: sdir, now: '2026-11-24T17:00:00Z' });
  assert.deepEqual([ok.behind, ok.collecting], [false, false]);
  assert.match(renderLayoutFor(ok, '2026-11-24T17:00:00Z'), /<span>Updated \d/);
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
  assert.match((await call('GET', '/')).text, /class="ob save" data-act="cleared"[^>]*aria-pressed="true">Saved<\/button>/);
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
  assert.match((await call('GET', '/')).text, /<span class="kb">j \/ k move · a applied · s save · n not for me · u undo<\/span>/);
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

test('Today order: jobs still to decide come first, saved ones after, with their dash marked', async () => {
  const key = store.matchResults().find((r) => r.status === 'shown').dedupe_key;
  await post('/api/action', { key, action: 'saved' });
  const page = (await call('GET', '/')).text;
  const dashes = [...page.matchAll(/<button type="button" class="dash ([^"]+)"/g)].map((m) => m[1]);
  assert.ok(dashes.length >= 2);
  assert.match(dashes.at(-1), /d-sv/, 'the saved job is last');
  assert.ok(dashes.slice(0, -1).every((d) => !/d-/.test(d)), 'the rest are undecided');
  assert.doesNotMatch(page, new RegExp('data-start="' + (dashes.length - 1) + '"'), 'Today opens on a job still to decide');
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
  assert.match(search, /<ol class="jlist">[\s\S]*Application Support Analyst/);
  assert.match((await call('GET', '/jobs?tab=all&q=QA')).text, /QA Analyst &lt;script&gt;/);
  // Odd query values fall back to safe defaults instead of reaching SQL.
  assert.equal((await call('GET', '/jobs?tab=%27%3BDROP&why=abc&shown=-5&q=%25_')).status, 200);
  assert.match((await call('GET', '/companies')).text, /<a href="\/company\/acme">Acme<\/a>/);
  assert.match((await call('GET', '/profile')).text, /Your skills, most asked-for first/);
  assert.match((await call('GET', '/insights')).text, /Skills map/);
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
  const all = (await call('GET', '/jobs?tab=all')).text;
  const hrefs = [...all.matchAll(/class="jl" href="(\/job\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 3, 'the list shows the open jobs');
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
  cdb.prepare('INSERT INTO jobs VALUES (1, ?, ?, ?, ?, ?, ?)').run(NOW, 'Co <b>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)', 80, '<i>applied');
  cdb.close();
  r = await call('GET', '/resumes');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /<img src=x/);
  assert.doesNotMatch(r.text, /Co <b>/);
  assert.doesNotMatch(r.text, /<i>applied/);
  assert.doesNotMatch(r.text, /href="javascript:/);
  assert.match(r.text, /&lt;img src=x/, 'the row is shown, escaped');
  fs.rmSync(copilot);
  // A loadable profile with odd shapes still renders.
  const odd = createApp({ store, dir, port, now: () => NOW, loadProfile: () => ({ skills: { sql: null, linux: 'yes' }, targetFamilies: 'app_support', dealBreakers: 'none', eligibleLocations: null }) });
  const prev = app;
  app = odd;
  try {
    r = await call('GET', '/profile');
    assert.equal(r.status, 200);
    assert.match(r.text, /Your skills, most asked-for first/);
  } finally { app = prev; }
  // Insights follow a changed posting even when the count and run are the same.
  const before = (await call('GET', '/insights')).text;
  const open = store.db.prepare('SELECT id FROM sourced_jobs WHERE closed_at IS NULL ORDER BY id LIMIT 1').get();
  store.db.prepare('UPDATE sourced_jobs SET description = ? WHERE id = ?').run(`${DESC}\nPay: $90,000 - $110,000 per year`, open.id);
  assert.notEqual((await call('GET', '/insights')).text, before);
});

test('application changes: validated like decisions, recorded as events, mistakes answered with a reason', async () => {
  const { id } = store.applications.start({ dedupeKey: 'route-test', source: 'manual', title: 'Support Analyst', company: 'Initech', at: NOW });
  const ok = async (body) => { const r = await post('/api/application', { id, ...body }); assert.equal(r.status, 200, `${JSON.stringify(body)} -> ${r.text}`); return r.json(); };
  const no = async (body, msg, status = 400) => { const r = await post('/api/application', body); assert.equal(r.status, status, `${JSON.stringify(body)} -> ${r.text}`); assert.match(r.json().error, msg); };
  const r1 = await ok({ op: 'step', name: 'Round 1 · technical', date: '2026-11-26', time: '14:00' });
  await ok({ op: 'step', name: 'Take-home', date: '', time: '', parentId: r1.step });
  await ok({ op: 'follow_up', date: '2026-11-24', text: 'Ask about the panel' });
  await ok({ op: 'note', text: 'Same recruiter as the cloud role' });
  await ok({ op: 'people', recruiter: 'Dana Lee', referral: 'a former colleague', resume: 'Backend QA track' });
  await ok({ op: 'outcome', outcome: 'offer' });
  const got = store.applications.get(id);
  assert.deepEqual(got.steps.map((s) => [s.name, s.on_date, s.on_time, s.parent_id]), [['Round 1 · technical', '2026-11-26', '14:00', null], ['Take-home', null, null, r1.step]]);
  assert.deepEqual([got.follow_up_on, got.follow_up_note, got.recruiter, got.referral, got.outcome], ['2026-11-24', 'Ask about the panel', 'Dana Lee', 'a former colleague', 'offer']);
  assert.equal(got.resume, 'Backend QA track', 'the résumé sent is saved through the same route');
  const page = (await call('GET', '/applications')).text;
  assert.match(page, /Résumé sent: <b>Backend QA track<\/b>/, 'and shown on the application');
  assert.match(page, /name="resume"[^>]*value="Backend QA track"/, 'and filled in the Details form');
  assert.match(page, /<datalist id="resumenames"><option value="Backend QA track">/, 'offered again for the next application');
  const other = store.applications.start({ dedupeKey: 'case-twin', source: 'manual', title: 'Twin', company: 'Initech', at: NOW });
  store.applications.setPeople(other.id, { resume: 'backend qa TRACK', at: NOW });
  assert.equal(((await call('GET', '/applications')).text.match(/<datalist id="resumenames">(.*?)<\/datalist>/) || [])[1], '<option value="Backend QA track"></option>', 'one name however it was capitalised');
  store.applications.setOutcome(other.id, 'rejected', { at: NOW });
  assert.deepEqual(got.events.map((e) => e.kind), ['created', 'step', 'step', 'follow_up', 'note', 'people', 'outcome']);
  await ok({ op: 'follow_up', date: '' });
  assert.equal(store.applications.get(id).follow_up_on, null, 'a blank date clears the follow-up');
  await ok({ op: 'outcome', outcome: '' });
  assert.equal(store.applications.get(id).outcome, null, 'a blank outcome is waiting again');

  await no({ id, op: 'delete' }, /unknown change/);
  await no({ id, op: { x: 1 } }, /say what to change/);
  for (const bad of [undefined, 0, -1, 1.5, '1', null, 999999]) await no({ id: bad, op: 'note', text: 'x' }, /application/);
  await no({ id, op: 'step', name: '' }, /needs a name/);
  await no({ id, op: 'step', name: ['x'] }, /must be text/);
  await no({ id, op: 'step', name: 'x', date: 'Thursday' }, /YYYY-MM-DD/);
  await no({ id, op: 'step', name: 'x', time: '14:00' }, /needs a date/);
  await no({ id, op: 'step', name: 'x', parentId: 123456 }, /same application/);
  await no({ id, op: 'step', name: 'x', parentId: String(r1.step) }, /same application/);
  await no({ id, op: 'follow_up', date: '2026-02-30' }, /YYYY-MM-DD/);
  await no({ id, op: 'follow_up', date: '2026-11-30', text: { a: 1 } }, /must be text/);
  await no({ id, op: 'note', text: '   ' }, /needs text/);
  await no({ id, op: 'note' }, /needs text/);
  await no({ id, op: 'outcome', outcome: 'hired' }, /an outcome is one of/);
  await no({ id, op: 'outcome', outcome: 'undone' }, /an outcome is one of/);
  await no({ id, op: 'people' }, /say what to save/);
  await no({ id, op: 'people', recruiter: 5 }, /must be text/);
  const before = store.applications.get(id).events.length;
  // The same checks as every other write: our page's origin, JSON, small.
  assert.equal((await post('/api/application', { id, op: 'note', text: 'x' }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await post('/api/application', { id, op: 'note', text: 'x' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('/api/application', JSON.stringify({ id, op: 'note', text: 'x'.repeat(30 * 1024) }))).status, 413);
  assert.equal((await post('/api/application', '[1]')).status, 400);
  assert.equal(store.applications.get(id).events.length, before, 'refused changes write nothing');
});

test('review: application changes refuse NUL-only text, missing fields and odd ops, and keep what was left out', async () => {
  const { id } = store.applications.start({ dedupeKey: 'route-review', source: 'manual', at: NOW });
  const send = (body) => post('/api/application', { id, ...body });
  const before = () => store.applications.get(id).events.length;
  const n0 = before();
  for (const body of [{ op: 'step', name: '\u0000' }, { op: 'note', text: '\u0000 ' }, { op: 'outcome' }, { op: 'outcome', outcom: 'rejected' }, { op: 'follow_up', text: 'x' }, { op: { toString: 1 } }]) {
    const r = await send(body);
    assert.equal(r.status, 400, `${JSON.stringify(body)} -> ${r.text}`);
  }
  assert.equal(before(), n0, 'nothing written');
  assert.equal((await send({ op: 'follow_up', date: '2026-12-02', text: 'Ask about the panel' })).status, 200);
  assert.equal((await send({ op: 'follow_up', date: '2026-12-03' })).status, 200);
  assert.equal(store.applications.get(id).follow_up_note, 'Ask about the panel', 'a new date keeps the note');
  assert.equal((await send({ op: 'people', recruiter: '\u0000' })).status, 200);
  assert.equal(store.applications.get(id).recruiter, null);
});

test('applications by hand and from Resume Copilot: validated, idempotent, and Copilot is only read', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(dir, 'copilot.db');
  const c = new DatabaseSync(file);
  c.exec("CREATE TABLE jobs (id INTEGER PRIMARY KEY, created_at TEXT, company TEXT, title TEXT, url TEXT, ats_score INTEGER, status TEXT)");
  // One Copilot job is a posting Clearlist sourced too: it joins that job instead of standing alone.
  c.prepare('INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?)').run(7, '2026-10-01T15:00:00.000Z', 'Acme', 'Application Support Analyst', 'https://jobs.example/1', 80, 'applied');
  c.prepare('INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?)').run(8, '2026-10-02T15:00:00.000Z', 'Initrode', 'Support Analyst', 'https://initrode.example/8', 70, 'applied');
  c.prepare('INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?)').run(9, '2026-10-03T15:00:00.000Z', 'Initrode', 'QA Analyst', null, 60, 'tailored');
  c.close();
  const before = fs.statSync(file).mtimeMs;
  let page = await call('GET', '/applications');
  assert.match(page.text, /<b>2 applications<\/b> you marked Applied in Resume Copilot are not here yet/);
  const r = await post('/api/applications/import', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json().added + r.json().joined, 2);
  assert.deepEqual((await post('/api/applications/import', {})).json(), { ok: true, added: 0, joined: 0 }, 'a second run adds nothing');
  const list = store.applications.list();
  const acme = list.find((a) => a.source === 'resume_copilot' && a.company === 'Acme');
  const sourced = store.db.prepare("SELECT dedupe_key FROM sourced_jobs WHERE url = 'https://jobs.example/1'").get();
  assert.equal(acme.dedupe_key, sourced.dedupe_key);
  assert.ok(list.some((a) => a.dedupe_key === 'resume_copilot:8' && a.applied_at === '2026-10-02T15:00:00.000Z'));
  assert.ok(!list.some((a) => a.title === 'QA Analyst' && a.company === 'Initrode'), 'tailored only is not an application');
  assert.equal(fs.statSync(file).mtimeMs, before, 'Copilot is opened read-only');
  page = await call('GET', '/applications');
  assert.doesNotMatch(page.text, /not here yet/);

  const ok = await post('/api/applications/new', { company: ' Globex ', title: 'IT Analyst', url: 'https://globex.example/jobs/1', appliedOn: '2026-11-01' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json().created, true);
  assert.equal((await post('/api/applications/new', { company: 'globex', title: 'it analyst', appliedOn: '2026-11-01' })).json().id, ok.json().id, 'the same company and role again is the same application');
  const g = store.applications.get(ok.json().id);
  assert.deepEqual([g.company, g.title, g.source, g.url], ['Globex', 'IT Analyst', 'manual', 'https://globex.example/jobs/1']);
  for (const [body, msg] of [
    [{ title: 'x' }, /company/], [{ company: 'x' }, /role/], [{ company: '\u0000', title: 'x' }, /company/], [{ company: ['x'], title: 'x' }, /must be text/],
    [{ company: 'x', title: 'y', url: 'javascript:alert(1)' }, /http/], [{ company: 'x', title: 'y', appliedOn: '2026-02-30' }, /YYYY-MM-DD/],
    [{ company: 'x', title: 'y', appliedOn: '2999-01-01' }, /future/],
  ]) {
    const bad = await post('/api/applications/new', body);
    assert.equal(bad.status, 400, `${JSON.stringify(body)} -> ${bad.text}`);
    assert.match(bad.json().error, msg);
  }
  assert.equal((await post('/api/applications/new', { company: 'x', title: 'y' }, { origin: 'http://evil.example' })).status, 403);
  fs.rmSync(file);
  const gone = await post('/api/applications/import', {});
  assert.equal(gone.status, 400);
  assert.match(gone.json().error, /not found/);
});

test('Today lists follow-ups due today or earlier on open applications, overdue first, and Done records it', async () => {
  // The app counts days in your local time zone (a 6 PM run is still "today"), so the test must too.
  const day = (n) => localDate(new Date(Date.parse(NOW) + n * 86400000).toISOString());
  const mk = (key, title, fu, extra) => { const { id } = store.applications.start({ dedupeKey: key, source: 'manual', title, company: 'Initech', at: NOW }); store.applications.setFollowUp(id, fu, { text: `Note ${title}`, at: NOW }); if (extra) extra(id); return id; };
  const late = mk('fu-late', 'Late role', day(-3));
  const due = mk('fu-today', 'Due role', day(0));
  mk('fu-later', 'Later role', day(5));
  mk('fu-ended', 'Ended role', day(-1), (id) => store.applications.setOutcome(id, 'rejected', { at: NOW }));
  let r = await call('GET', '/');
  assert.equal(r.status, 200);
  const strip = r.text.slice(r.text.indexOf('class="fuq"'), r.text.indexOf('</details>', r.text.indexOf('class="fuq"')));
  assert.ok(strip.indexOf('Note Late role') > -1 && strip.indexOf('Note Late role') < strip.indexOf('Note Due role'), 'overdue first');
  assert.doesNotMatch(strip, /Later role|Ended role/);
  assert.match(strip, /overdue 3 days/);
  assert.match(strip, new RegExp(`href="/applications#upd-${late}"`));
  const ok = await post('/api/application', { id: due, op: 'follow_up', date: '', done: true });
  assert.equal(ok.status, 200, ok.text);
  assert.match(store.applications.get(due).events.at(-1).detail, /^done: /);
  assert.equal((await post('/api/application', { id: late, op: 'follow_up', date: '', done: 'yes' })).status, 400);
  r = await call('GET', '/');
  assert.doesNotMatch(r.text, /Note Due role/);
  for (const id of [late]) store.applications.setFollowUp(id, null, { at: NOW });
});

test('profile editing: preview changes nothing, save keeps a version and rescores, mistakes are 400s', async () => {
  const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-pedit-'));
  const src = path.join(pdir, 'elsewhere.json');
  fs.writeFileSync(src, JSON.stringify({ ...PROFILE, targetFamilies: ['app_support', 'qa_test', 'tech_support'] }));
  fs.writeFileSync(path.join(pdir, 'settings.json'), JSON.stringify({ profilePath: src }));
  const prev = app;
  app = createApp({ store, dir: pdir, port, now: () => NOW });
  try {
    const draft = { skills: { ...PROFILE.skills, networking: { level: 'basic', years: 1, evidence: 'lab' } }, totalYears: 4, hasDegree: true, hasClearance: false, targetFamilies: ['app_support', 'qa_test', 'tech_support'], eligibleLocations: ['dfw', 'remote_us'] };
    let r = await post('/api/profile/preview', { draft });
    assert.equal(r.status, 400, 'not owned yet');
    assert.match(r.json().error, /Clearlist's own/);
    r = await post('/api/profile/adopt', {});
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json().owned, true);
    assert.equal(fs.readFileSync(src, 'utf8').includes('"networking"'), false);
    const before = fs.readFileSync(path.join(pdir, 'profile.json'), 'utf8');
    r = await post('/api/profile/preview', { draft });
    assert.equal(r.status, 200, r.text);
    const e = r.json().effect;
    assert.ok(Number.isInteger(e.shownBefore) && Number.isInteger(e.shownAfter) && Number.isInteger(e.up));
    assert.equal(fs.readFileSync(path.join(pdir, 'profile.json'), 'utf8'), before, 'a preview writes nothing');
    for (const [body, msg] of [[{ draft: { ...draft, skills: { cobol: { level: 'basic' } } } }, /unknown skill/], [{ draft: null }, /must be an object/], [{ draft, note: 5 }, /note must be text/]]) {
      const bad = await post('/api/profile/save', body);
      assert.equal(bad.status, 400, bad.text);
      assert.match(bad.json().error, msg);
    }
    r = await post('/api/profile/save', { draft, note: 'Added networking' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json().version, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pdir, 'profile.json'), 'utf8')).skills.networking.level, 'basic');
    assert.match((await call('GET', '/profile')).text, /Versions/);
    r = await post('/api/profile/restore', { version: 1 });
    assert.equal(r.json().version, 3);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pdir, 'profile.json'), 'utf8')).skills.networking, undefined);
    assert.equal((await post('/api/profile/restore', { version: 'one' })).status, 400);
    assert.equal((await post('/api/profile/save', { draft }, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await call('POST', '/api/profile/delete', { body: {}, headers: { ...app.csrfHeaders(), origin: base, 'content-type': 'application/json' } })).status, 404);
  } finally {
    app = prev;
    rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
    fs.rmSync(pdir, { recursive: true, force: true });
  }
});

test('learned filters: five Not for me picks on on-call jobs bring a card; Show fewer saves, rescores and can be undone', async () => {
  const ldir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-learn-'));
  fs.writeFileSync(path.join(ldir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(ldir, 'settings.json'), JSON.stringify({ profilePath: path.join(ldir, 'profile.json') }));
  const prev = app;
  app = createApp({ store, dir: ldir, port, now: () => NOW });
  const emp = store.upsertEmployer({ slug: 'oncallco', name: 'Oncall Co' });
  const oc = ['1', '2', '3', '4', '5', '6'].map((id) => job(`oc${id}`, { company: 'Oncall Co', boardKey: 'oncallco', title: `Support Analyst ${id}`, url: `https://jobs.example/oc${id}`, description: `${DESC}\n- Participate in the on-call rotation` }));
  store.syncBoardJobs(emp, 'greenhouse', 'oncallco', oc);
  const keys = store.db.prepare("SELECT dedupe_key, id FROM sourced_jobs WHERE title LIKE 'Support Analyst %' ORDER BY id").all();
  try {
    let page = await call('GET', '/');
    assert.doesNotMatch(page.text, /<section class="lnc/, 'no card before a pattern');
    for (const k of keys.slice(0, 4)) store.recordAction({ dedupeKey: k.dedupe_key, jobId: k.id, action: 'not_for_me', reason: 'hours', at: NOW });
    assert.doesNotMatch((await call('GET', '/')).text, /<section class="lnc/, 'four is not yet a pattern');
    store.recordAction({ dedupeKey: keys[4].dedupe_key, jobId: keys[4].id, action: 'not_for_me', at: NOW });
    page = await call('GET', '/');
    assert.match(page.text, /You said Not for me to 5 of 5 on-call jobs</);
    assert.match(page.text, /data-learn="lower" data-trait="oncall"/);
    for (const [body, msg] of [[{ trait: 'bogus', action: 'hide' }, /which pattern/], [{ trait: 'oncall', action: 'delete' }, /action is/], [{ trait: 'oncall', action: 'off' }, /no learned filter/], [{ trait: ['oncall'], action: 'hide' }, /which pattern/]]) {
      const r = await post('/api/learned', body);
      assert.equal(r.status, 400, r.text);
      assert.match(r.json().error, msg);
    }
    let r = await post('/api/learned', { trait: 'oncall', action: 'lower' });
    assert.equal(r.status, 200, r.text);
    const saved = JSON.parse(fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8'));
    assert.equal(saved.learnedFilters.filters.oncall.mode, 'lower');
    page = await call('GET', '/');
    assert.doesNotMatch(page.text, /Not for me to \d+ of \d+ on-call jobs/, 'a learned pattern is not asked about again');
    assert.match(page.text, /Showing fewer on-call jobs now/, 'a fresh filter offers Undo');
    assert.match((await call('GET', '/settings')).text, /Learned from your choices[\s\S]*On-call duty[\s\S]*Switch off/);
    r = await post('/api/learned', { trait: 'oncall', action: 'off' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8')).learnedFilters.filters.oncall.on, false);
    r = await post('/api/learned', { trait: 'oncall', action: 'undo' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8')).learnedFilters.filters.oncall, undefined);
    assert.match((await call('GET', '/')).text, /Not for me to 5 of 5 on-call jobs/, 'after Undo the question comes back');
    r = await post('/api/learned', { trait: 'oncall', action: 'dismiss' });
    assert.doesNotMatch((await call('GET', '/')).text, /Not for me to \d+ of \d+ on-call jobs/, 'No, keep showing these stops the question');
    assert.match((await call('GET', '/settings')).text, /As you pass on jobs, Clearlist spots what they have in common/);
    // Review: a dismissed pattern can be asked about again from Settings.
    assert.match((await call('GET', '/settings')).text, /data-learn="undismiss" data-trait="oncall"/);
    await post('/api/learned', { trait: 'oncall', action: 'undismiss' });
    assert.match((await call('GET', '/')).text, /Not for me to 5 of 5 on-call jobs/);
    // Review: the card counts only today's jobs still to decide (every on-call job here is decided or not on Today).
    assert.match((await call('GET', '/')).text, /None of today's jobs are like that|1 of today's jobs is one/);
    // Review: Undo only removes a filter learned minutes ago; a later mode switch keeps its learned time.
    const set = (filters) => { const s = JSON.parse(fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8')); s.learnedFilters = { filters, dismissed: [] }; fs.writeFileSync(path.join(ldir, 'settings.json'), JSON.stringify(s)); };
    set({ oncall: { mode: 'lower', on: true, at: '2026-01-01T00:00:00.000Z' } });
    assert.equal((await post('/api/learned', { trait: 'oncall', action: 'hide' })).status, 200);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8')).learnedFilters.filters.oncall.at, '2026-01-01T00:00:00.000Z');
    r = await post('/api/learned', { trait: 'oncall', action: 'undo' });
    assert.equal(r.status, 400);
    assert.match(r.json().error, /switch it off in Settings/);
    assert.doesNotMatch((await call('GET', '/')).text, /class="lnundo"/, 'no Undo offered for an old filter');
    // Review: a broken settings file is a 400 with the reason; a failed rescore says so.
    const good = fs.readFileSync(path.join(ldir, 'settings.json'), 'utf8');
    fs.writeFileSync(path.join(ldir, 'settings.json'), '{oops');
    r = await post('/api/learned', { trait: 'oncall', action: 'off' });
    assert.equal(r.status, 400);
    fs.writeFileSync(path.join(ldir, 'settings.json'), good.replace(/"profilePath":\s*"[^"]*"/, '"profilePath": "C:/nowhere/profile.json"'));
    r = await post('/api/learned', { trait: 'oncall', action: 'off' });
    assert.equal(r.status, 200);
    assert.match(r.json().warning, /not re-checked/);
  } finally {
    app = prev;
    for (const k of keys) store.recordAction({ dedupeKey: k.dedupe_key, jobId: k.id, action: 'cleared', at: NOW });
    rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
    fs.rmSync(ldir, { recursive: true, force: true });
  }
});
