import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttpClient, RobotsDisallowedError, HttpError, DEFAULT_USER_AGENT } from '../../server/sourcing/http.js';

/** fetch fake: routes map url -> array of responses (consumed in order) or a single response. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, at: Date.now() });
    let r = routes[url];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (r === undefined) return new Response('nf', { status: 404 });
    if (r instanceof Error) throw r;
    const { status = 200, body = '', headers = {} } = r;
    return new Response(status === 204 || (status >= 300 && status < 400) ? null : body, { status, headers });
  };
  return { impl, calls };
}

const noSleep = async () => {};
const ROBOTS_OK = { status: 200, body: 'User-agent: *\nDisallow: /private\n' };

test('identifies with the generic user agent and never sends credentials', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': ROBOTS_OK, 'https://a.test/x': { body: 'ok' } });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0 });
  await http.request('https://a.test/x');
  const call = f.calls.find((c) => c.url === 'https://a.test/x');
  assert.equal(call.init.headers['User-Agent'], DEFAULT_USER_AGENT);
  assert.equal(call.init.credentials, 'omit');
  assert.doesNotMatch(DEFAULT_USER_AGENT, /Mozilla|@/);
});

test('robots.txt disallow blocks the request before it is sent', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': ROBOTS_OK });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0 });
  await assert.rejects(http.request('https://a.test/private/page'), RobotsDisallowedError);
  assert.equal(f.calls.filter((c) => c.url.includes('/private')).length, 0);
  assert.equal(http.stats.robotsBlocked, 1);
});

test('robots.txt is fetched once per origin', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': ROBOTS_OK, 'https://a.test/1': { body: '1' }, 'https://a.test/2': { body: '2' } });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0 });
  await http.request('https://a.test/1');
  await http.request('https://a.test/2');
  assert.equal(f.calls.filter((c) => c.url.endsWith('/robots.txt')).length, 1);
});

test('robots.txt 4xx means allow; 5xx or network failure means disallow', async () => {
  const f = fakeFetch({
    'https://four.test/robots.txt': { status: 404 },
    'https://four.test/x': { body: 'ok' },
    'https://five.test/robots.txt': { status: 503 },
    'https://down.test/robots.txt': new TypeError('fetch failed'),
  });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0, maxRetries: 0 });
  assert.equal((await http.request('https://four.test/x')).text, 'ok');
  await assert.rejects(http.request('https://five.test/x'), RobotsDisallowedError);
  await assert.rejects(http.request('https://down.test/x'), RobotsDisallowedError);
});

test('retries 503 and 429 with backoff, honours Retry-After, then succeeds', async () => {
  const waits = [];
  const f = fakeFetch({
    'https://a.test/robots.txt': ROBOTS_OK,
    'https://a.test/flaky': [{ status: 503 }, { status: 429, headers: { 'retry-after': '2' } }, { body: '{"ok":true}' }],
  });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: async (ms) => waits.push(ms), minIntervalMs: 0, random: () => 0 });
  assert.deepEqual(await http.getJson('https://a.test/flaky'), { ok: true });
  assert.deepEqual(waits.slice(0, 2), [500, 2000], 'backoff waits (later entries are queue pacing raised by the 429)');
  assert.equal(http.stats.retries, 2);
});

test('gives up after maxRetries with an HttpError carrying the status', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': ROBOTS_OK, 'https://a.test/down': { status: 502 } });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0, maxRetries: 2 });
  await assert.rejects(http.request('https://a.test/down'), (err) => err instanceof HttpError && err.status === 502);
  assert.equal(f.calls.filter((c) => c.url.endsWith('/down')).length, 3);
});

test('does not retry a 404', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': ROBOTS_OK, 'https://a.test/missing': { status: 404 } });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0 });
  await assert.rejects(http.request('https://a.test/missing'), (err) => err.status === 404);
  assert.equal(f.calls.filter((c) => c.url.endsWith('/missing')).length, 1);
});

test('redirects are followed and every hop is robots-checked', async () => {
  const f = fakeFetch({
    'https://a.test/robots.txt': ROBOTS_OK,
    'https://a.test/careers': { status: 301, headers: { location: 'https://b.test/private/jobs' } },
    'https://b.test/robots.txt': ROBOTS_OK,
    'https://a.test/ok': { status: 302, headers: { location: '/final' } },
    'https://a.test/final': { body: 'done' },
  });
  const http = createHttpClient({ fetchImpl: f.impl, sleep: noSleep, minIntervalMs: 0 });
  await assert.rejects(http.request('https://a.test/careers'), RobotsDisallowedError);
  const r = await http.request('https://a.test/ok');
  assert.equal(r.url, 'https://a.test/final');
  assert.equal(r.text, 'done');
});

test('requests to one host are spaced by the minimum interval', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': { status: 404 }, 'https://a.test/x': { body: 'x' } });
  const http = createHttpClient({ fetchImpl: f.impl, minIntervalMs: 40 });
  await Promise.all([http.request('https://a.test/x'), http.request('https://a.test/x'), http.request('https://a.test/x')]);
  const times = f.calls.map((c) => c.at);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 35, `gap ${times[i] - times[i - 1]}ms`);
});

test('Crawl-delay raises the per-host interval', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': { body: 'User-agent: *\nCrawl-delay: 0.08\n' }, 'https://a.test/x': { body: 'x' } });
  const http = createHttpClient({ fetchImpl: f.impl, minIntervalMs: 0 });
  await http.request('https://a.test/x');
  await http.request('https://a.test/x');
  const xs = f.calls.filter((c) => c.url.endsWith('/x')).map((c) => c.at);
  assert.ok(xs[1] - xs[0] >= 70, `gap ${xs[1] - xs[0]}ms`);
});

test('a 429 doubles the pacing interval for the whole host queue', async () => {
  const f = fakeFetch({ 'https://a.test/robots.txt': { status: 404 }, 'https://a.test/x': [{ status: 429 }, { body: 'ok' }], 'https://a.test/y': { body: 'y' } });
  const waits = [];
  const http = createHttpClient({ fetchImpl: f.impl, sleep: async (ms) => waits.push(ms), minIntervalMs: 20, random: () => 0 });
  await http.request('https://a.test/x');
  waits.length = 0;
  await http.request('https://a.test/y');
  assert.ok(waits.some((ms) => ms >= 800), `pacing wait raised to about 1 s after a 429 (eased 10% by the successful retry) (saw ${waits})`);
  assert.equal(http.stats.rateLimited, 1);
});
