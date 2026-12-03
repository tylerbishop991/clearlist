// Auto-apply milestone M1: local HTTP hardening (plan C8). A page on another origin cannot change
// anything; a foreign Host is refused; no change without the session's CSRF token; no route
// returns a secret.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { loadSettings } from '../../server/config.js';
import { sessionFrom, sessionsFrom, withToken, redactSecrets, COOKIE, HEADER } from '../../server/daily/csrf.js';

const PROFILE = { targetFamilies: ['app_support', 'qa_test'], skills: { sql: { level: 'intermediate', years: 4 } }, gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45 };
const NOW = new Date().toISOString();
const SECRET = crypto.randomBytes(32);
// Canary secrets in the environment the server runs with: none may ever appear in a response.
const CANARIES = { ANTHROPIC_API_KEY: `sk-ant-canary-${crypto.randomUUID()}`, ANTHROPIC_AUTH_TOKEN: `canary-auth-${crypto.randomUUID()}`, CLAUDE_CODE_OAUTH_TOKEN: `canary-oauth-${crypto.randomUUID()}` };
const saved = {};

let dir; let store; let server; let port; let base; let app;

function call(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

/** A browser-like session: the cookie a page set and the token it embedded. */
async function pageSession(p = '/settings') {
  const r = await call('GET', p);
  assert.equal(r.status, 200);
  const set = [].concat(r.headers['set-cookie'] || []);
  const cookie = set.map((c) => c.split(';')[0]).find((c) => c.startsWith(`${COOKIE}=`));
  const token = /<meta name="clearlist-csrf" content="([^"]+)">/.exec(r.text)?.[1];
  return { cookie, token, set };
}

const settingsBody = { matching: { showAt: 60 } };

before(async () => {
  for (const [k, v] of Object.entries(CANARIES)) { saved[k] = process.env[k]; process.env[k] = v; }
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-harden-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json') }));
  store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: '1', company: 'Acme', title: 'Application Support Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: NOW, description: 'SQL' })]);
  rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
  server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  app = createApp({ store, dir, port, now: () => NOW, csrfSecret: SECRET, llm: () => { throw new Error('no model in tests'); } });
});

after(() => {
  server.close();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

test('a foreign Host is refused, for pages and for changes (DNS rebinding)', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, `127.0.0.1:${port + 1}`, `127.0.0.1.nip.io:${port}`, `localhost.:${port}`]) {
    assert.equal((await call('GET', '/', { headers: { host } })).status, 403, host);
    const s = app.csrfHeaders();
    assert.equal((await call('POST', '/api/settings', { body: settingsBody, headers: { ...s, host, origin: `http://${host}`, 'content-type': 'application/json' } })).status, 403, host);
  }
  assert.equal((await call('GET', '/', { headers: { host: `localhost:${port}` } })).status, 200);
});

test('pages start a SameSite=Strict, HttpOnly session and embed its token; a known session is not reset', async () => {
  const { cookie, token, set } = await pageSession();
  assert.ok(cookie && token);
  assert.match(set.join(), /HttpOnly/);
  assert.match(set.join(), /SameSite=Strict/);
  assert.match(set.join(), /Path=\//);
  const again = await call('GET', '/settings', { headers: { cookie } });
  assert.equal(again.headers['set-cookie'], undefined, 'the session is kept');
  assert.equal(/<meta name="clearlist-csrf" content="([^"]+)">/.exec(again.text)[1], token, 'same session, same token');
  // The token is derived from the secret, never the secret itself.
  assert.ok(!again.text.includes(SECRET.toString('base64url')) && !again.text.includes(SECRET.toString('hex')));
});

test('a change needs our Origin, a same-origin fetch, the session cookie and its token', async () => {
  const { cookie, token } = await pageSession();
  const ok = { cookie, [HEADER]: token, origin: base, 'content-type': 'application/json' };
  const post = (headers) => call('POST', '/api/settings', { body: settingsBody, headers });
  const without = (k) => Object.fromEntries(Object.entries(ok).filter(([x]) => x !== k));
  // What a cross-origin page can send: its own Origin, or a cross-site fetch, never our token.
  assert.equal((await post({ ...ok, origin: 'http://evil.example' })).status, 403, 'another origin');
  assert.equal((await post({ ...ok, origin: 'null' })).status, 403, 'a sandboxed or file page');
  assert.equal((await post(without('origin'))).status, 403, 'no Origin');
  assert.equal((await post({ ...ok, 'sec-fetch-site': 'cross-site' })).status, 403, 'a cross-site fetch');
  assert.equal((await post({ ...ok, 'sec-fetch-site': 'same-site' })).status, 403, 'another port on this host');
  assert.equal((await post(without(HEADER))).status, 403, 'no token');
  assert.equal((await post(without('cookie'))).status, 403, 'no session');
  assert.equal((await post({ ...ok, [HEADER]: `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` })).status, 403, 'a wrong token');
  const other = await pageSession();
  assert.equal((await post({ ...ok, [HEADER]: other.token })).status, 403, "another session's token");
  assert.equal((await post({ ...ok, cookie: `${COOKIE}=not-a-session` })).status, 403, 'a malformed session');
  const refused = await post(without(HEADER));
  assert.match(refused.text, /reload/i, 'the page says what to do');
  // Every state-changing route is behind the same gate, including approve and toggles.
  for (const p of ['/api/action', '/api/application', '/api/applications/new', '/api/profile/save', '/api/tune/pairing', '/api/resume/line', '/api/learned']) {
    assert.equal((await call('POST', p, { body: {}, headers: without(HEADER) })).status, 403, p);
  }
  // Our own page, as a browser sends it.
  assert.equal((await post({ ...ok, 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await post(ok)).status, 200, 'older clients send no Sec-Fetch-Site');
});

test('only GET reads; any other method is refused', async () => {
  for (const m of ['PUT', 'DELETE', 'PATCH']) assert.equal((await call(m, '/api/settings', { headers: { ...app.csrfHeaders(), origin: base } })).status, 405, m);
});

test('the client script sends the token with every post', async () => {
  const r = await call('GET', '/settings');
  assert.match(r.text, /document\.querySelector\('meta\[name="clearlist-csrf"\]'\)/);
  assert.match(r.text, /'x-clearlist-csrf': token/);
});

test('no route returns a secret', async () => {
  // Crawl every page reachable from Today, plus the JSON reads, as a signed-in session.
  const { cookie } = await pageSession('/');
  const seen = new Set();
  const seeds = ['/', '/api/status', '/api/resume/run', '/settings', '/profile', '/resumes', '/applications', '/jobs', '/companies', '/insights', '/tune', '/welcome', '/done', '/filtered'];
  const queue = [...seeds];
  const bodies = [];
  while (queue.length && seen.size < 80) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    const r = await call('GET', p, { headers: { cookie } });
    assert.ok(r.status < 500, `${p} answered ${r.status}`);
    if (seeds.includes(p)) assert.equal(r.status, 200, p);
    bodies.push([p, r.text, JSON.stringify(r.headers)]);
    for (const m of r.text.matchAll(/href="(\/[^"#]*)"/g)) {
      const next = m[1].replaceAll('&amp;', '&');
      if (!next.startsWith('/fonts/') && !seen.has(next)) queue.push(next);
    }
  }
  assert.ok(seen.size > seeds.length, `crawled ${seen.size} routes, only the seeds`);
  assert.ok([...seen].some((p) => p.startsWith('/job/')), 'reached a job page');
  assert.ok([...seen].some((p) => p.startsWith('/company/')), 'reached a company page');
  for (const [p, text, headers] of bodies) {
    for (const [k, v] of Object.entries(CANARIES)) {
      assert.ok(!text.includes(v) && !headers.includes(v), `${p} returned ${k}`);
    }
    assert.ok(!text.includes(SECRET.toString('base64url')) && !text.includes(SECRET.toString('hex')), `${p} returned the CSRF secret`);
  }
});

test('csrf helpers: cookie parsing and token placement', () => {
  const id = 'a'.repeat(43);
  assert.equal(sessionFrom(`x=1; ${COOKIE}=${id}; y=2`), id);
  assert.equal(sessionFrom(`${COOKIE}=short`), null);
  assert.equal(sessionFrom(`not${COOKIE}=${id}`), null);
  assert.equal(sessionFrom(undefined), null);
  assert.equal(withToken('<html><head><title>t</title>', 'T'), '<html><head><meta name="clearlist-csrf" content="T"><title>t</title>');
  assert.equal(withToken('<p>x</p>', 'T'), '<meta name="clearlist-csrf" content="T"><p>x</p>');
});

test('another site may link here but not load our pages into its own, and a link does not reset the session', async () => {
  const { cookie, token } = await pageSession();
  // <img>, <script>, fetch from another site: refused.
  for (const mode of ['no-cors', 'cors']) {
    for (const p of ['/', '/resumes', `/job/${encodeURIComponent('x')}`]) {
      assert.equal((await call('GET', p, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': mode } })).status, 403, `${mode} ${p}`);
    }
  }
  // A link followed from another site: the page opens (the browser sends no Strict cookie), no new
  // cookie replaces the one open tabs use, so they keep saving.
  const nav = await call('GET', '/settings', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } });
  assert.equal(nav.status, 200);
  assert.equal(nav.headers['set-cookie'], undefined);
  assert.equal((await call('POST', '/api/settings', { body: settingsBody, headers: { cookie, [HEADER]: token, origin: base, 'content-type': 'application/json' } })).status, 200);
  // Our own pages, and typing the address, work as before.
  assert.equal((await call('GET', '/', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' } })).status, 200);
  assert.equal((await call('GET', '/', { headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' } })).status, 200);
});

test('opening a job from another site never triggers the outbound posting re-check', async () => {
  const checked = [];
  const a2 = createApp({ store, dir, port, now: () => NOW, csrfSecret: SECRET, checkJob: async (job) => { checked.push(job.url); return { state: 'live', reason: 'ok' }; } });
  const prev = app;
  app = a2;
  try {
    const home = await call('GET', '/');
    const href = /href="(\/job\/[^"]+)"/.exec(home.text)?.[1];
    assert.ok(href, 'a job link on Today');
    assert.equal((await call('GET', href, { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 200);
    assert.deepEqual(checked, [], 'a link from elsewhere does not re-check');
    assert.equal((await call('GET', href, { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate' } })).status, 200);
    assert.equal(checked.length, 1, 'our own link does');
  } finally { app = prev; }
});

test('a planted cookie from another local port cannot block saves', async () => {
  const { cookie, token } = await pageSession();
  const planted = `${COOKIE}=${'p'.repeat(43)}`;
  assert.equal((await call('POST', '/api/settings', { body: settingsBody, headers: { cookie: `${planted}; ${cookie}`, [HEADER]: token, origin: base, 'content-type': 'application/json' } })).status, 200);
  assert.deepEqual(sessionsFrom(`${planted}; ${cookie}`).length, 2);
});

test('text from outside the app is served with credentials redacted', () => {
  const fake = ['sk', 'ant', 'api03', 'abcdefghijklmnop'].join('-'); // assembled, so the secrets scan does not flag a test value
  const env = { ANTHROPIC_API_KEY: fake, CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-123456789' };
  assert.equal(redactSecrets(`failed: key ${fake} and oauth-token-123456789`, env), 'failed: key [redacted] and [redacted]');
  assert.equal(redactSecrets(['sk', 'ant', 'other', 'key', 'zzzzzzzzzz'].join('-'), {}), '[redacted]');
  assert.equal(redactSecrets('nothing here', env), 'nothing here');
  assert.equal(redactSecrets(undefined, env), undefined);
});
