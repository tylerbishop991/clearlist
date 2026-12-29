import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createHttpClient, robotsExceptionApplies } from '../../server/sourcing/http.js';
import { toSeed } from '../../server/sourcing/national-seeds.js';
import {
  JSEARCH_ROBOTS_EXCEPTION, loadRapidApiKey, redact, reserveRequest, finishRequest, requestsUsed, dueQueries, QUERIES,
  resolveEmployerPosting, feedLocation, runJsearch, addFeedBoards, searchUrl, probeEmployerBoard,
} from '../../server/sourcing/jsearch.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, '..', 'fixtures', 'jsearch', 'search.json'), 'utf8'));
const KEY = 'test-key-123456';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jsearch-'));

// A fetch stand-in: robots.txt disallows everything (as jsearch.p.rapidapi.com's does).
function fakeFetch(routes = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
    const u = new URL(url);
    const r = routes[`${u.host}${u.pathname}`];
    if (r) return typeof r === 'function' ? r(u) : new Response(JSON.stringify(r.body), { status: r.status || 200, headers: r.headers || {} });
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { status: 200 });
    return new Response('nope', { status: 404 });
  };
  return { fetchImpl, calls };
}
const client = (fetchImpl, exceptions) => createHttpClient({ fetchImpl, sleep: async () => {}, minIntervalMs: 0, maxRetries: 0, robotsExceptions: exceptions });

test('the robots.txt exception covers only GET /search-v2 on the JSearch host with the key header', () => {
  const ok = (url, method = 'GET', headers = { 'X-RapidAPI-Key': KEY }) => robotsExceptionApplies(JSEARCH_ROBOTS_EXCEPTION, new URL(url), method, headers);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2?query=x'), true);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2', 'GET', { 'x-rapidapi-key': KEY }), true, 'header names are case-insensitive');
  assert.equal(ok('https://jsearch.p.rapidapi.com/job-details?job_id=1'), false);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search?query=x'), false, 'the removed /search is not covered');
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2/'), false);
  assert.equal(ok('http://jsearch.p.rapidapi.com/search-v2'), false);
  assert.equal(ok('https://evil.p.rapidapi.com/search-v2'), false);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2', 'POST'), false);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2', 'GET', {}), false);
  assert.equal(ok('https://jsearch.p.rapidapi.com/search-v2', 'GET', { 'X-RapidAPI-Key': '' }), false);
});

test('the polite client still obeys robots.txt without the exception, and on every other host or hop', async () => {
  const { fetchImpl, calls } = fakeFetch({
    'jsearch.p.rapidapi.com/search-v2': { body: { data: [] } },
    'jsearch.p.rapidapi.com/bounce': () => new Response('', { status: 302, headers: { location: 'https://other.example/search' } }),
  });
  const headers = { 'X-RapidAPI-Key': KEY };
  await assert.rejects(client(fetchImpl, []).request(searchUrl(QUERIES[0]), { headers }), { name: 'RobotsDisallowedError' });
  const http = client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]);
  assert.equal((await http.request(searchUrl(QUERIES[0]), { headers })).status, 200);
  await assert.rejects(http.request(searchUrl(QUERIES[0]), {}), { name: 'RobotsDisallowedError' }, 'no key, no exception');
  await assert.rejects(http.request('https://jsearch.p.rapidapi.com/bounce', { headers }), { name: 'RobotsDisallowedError' });
  await assert.rejects(http.request('https://other.example/search', { headers }), { name: 'RobotsDisallowedError' });
  assert.equal(calls.filter((c) => c.url.includes('other.example') && !c.url.endsWith('robots.txt')).length, 0, 'never sent the key to another host');
});

test('the key comes from the environment, else the data folder .env; it is redacted from text', () => {
  const dir = tmp();
  const envFile = path.join(dir, '.env');
  assert.equal(loadRapidApiKey({ env: {}, envFile }), null);
  const k1 = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8';
  fs.writeFileSync(envFile, `# Clearlist\nOTHER=1\nRAPIDAPI_KEY = "${k1}" # from RapidAPI\n`);
  assert.equal(loadRapidApiKey({ env: {}, envFile }), k1);
  assert.equal(loadRapidApiKey({ env: { RAPIDAPI_KEY: ` env${k1} ` }, envFile }), `env${k1}`);
  // An emptied key line never takes the next line's value (another token) as the key.
  fs.writeFileSync(envFile, 'RAPIDAPI_KEY=\nGITHUB_TOKEN=ghp_secretsecretsecretsecret\n');
  assert.equal(loadRapidApiKey({ env: {}, envFile }), null);
  fs.writeFileSync(envFile, 'RAPIDAPI_KEY=paste-your-key-here\n');
  assert.equal(loadRapidApiKey({ env: {}, envFile }), null, 'the placeholder from the setup guide is not a key');
  fs.writeFileSync(envFile, 'RAPIDAPI_KEY=short\n');
  assert.equal(loadRapidApiKey({ env: {}, envFile }), null);
  assert.equal(redact(`failed with ${KEY} in it ${KEY}`, KEY), 'failed with [key] in it [key]');
  assert.equal(redact('plain', null), 'plain');
});

test('the monthly cap: every request counts, failures too, over a rolling 31 days', () => {
  const store = openStore(':memory:');
  const db = store.db;
  const at = (d) => `2026-12-${String(d).padStart(2, '0')}T08:00:00.000Z`;
  const a = reserveRequest(db, { cap: 2, queryKey: 'x', at: at(1) });
  finishRequest(db, a.id, { status: 'error 500' });
  assert.equal(reserveRequest(db, { cap: 2, queryKey: 'x', at: at(2) }).ok, true);
  assert.deepEqual(reserveRequest(db, { cap: 2, queryKey: 'x', at: at(3) }), { ok: false, used: 2 });
  assert.equal(requestsUsed(db, { at: at(3) }), 2);
  // 31 days after the first request it no longer counts.
  assert.equal(reserveRequest(db, { cap: 2, at: '2027-01-01T09:00:00.000Z' }).ok, true);
});

test('queries run least recently used first, all sixteen before any repeats, including SDET and Playwright', () => {
  const store = openStore(':memory:');
  assert.equal(QUERIES.length, 16);
  assert.ok(QUERIES.some((q) => /SDET/i.test(q.query)));
  assert.ok(QUERIES.some((q) => /Playwright/i.test(q.query)));
  assert.ok(QUERIES.some((q) => /DevOps/i.test(q.query)));
  const first = dueQueries(store.db, 4).map((q) => q.key);
  assert.deepEqual(first, QUERIES.slice(0, 4).map((q) => q.key));
  for (const k of first) reserveRequest(store.db, { queryKey: k });
  assert.deepEqual(dueQueries(store.db, 4).map((q) => q.key), QUERIES.slice(4, 8).map((q) => q.key));
  assert.match(searchUrl(QUERIES[1]), /work_from_home=true/);
  assert.match(searchUrl(QUERIES[0]), /num_pages=1/);
});

test('probeEmployerBoard discovers direct Greenhouse, Ashby, or Lever boards from employer names on aggregator-only leads', async () => {
  const routes = {
    'boards-api.greenhouse.io/robots.txt': () => new Response('User-agent: *\nAllow: /\n', { status: 200 }),
    'api.ashbyhq.com/robots.txt': () => new Response('User-agent: *\nAllow: /\n', { status: 200 }),
    'api.lever.co/robots.txt': () => new Response('User-agent: *\nAllow: /\n', { status: 200 }),
    'api.ashbyhq.com/posting-api/job-board/rocketqa': { body: { jobs: [{ title: 'SDET' }] } },
  };
  const { fetchImpl } = fakeFetch(routes);
  const boardHttp = client(fetchImpl, []);
  const found = await probeEmployerBoard('RocketQA, Inc.', { boardHttp });
  assert.deepEqual(found, {
    state: 'board',
    ats: 'ashby',
    boardKey: 'rocketqa',
    url: 'https://jobs.ashbyhq.com/rocketqa',
  });
  const miss = await probeEmployerBoard('Nonexistent Co LLC', { boardHttp });
  assert.equal(miss, null);
});

test('each feed job is traced to the employer\'s own posting, never to an aggregator', () => {
  const [gh, icims, site, agg] = fixture.data.jobs;
  assert.deepEqual(resolveEmployerPosting(gh), { state: 'board', url: 'https://job-boards.greenhouse.io/acmeco/jobs/123', ats: 'greenhouse', boardKey: 'acmeco' });
  assert.deepEqual(resolveEmployerPosting(icims), { state: 'employer_posting', url: icims.job_apply_link, ats: 'icims' });
  assert.deepEqual(resolveEmployerPosting(site), { state: 'employer_posting', url: 'https://careers.techco.com/job/789', ats: null });
  assert.deepEqual(resolveEmployerPosting(agg), { state: 'employer_posting_not_found' }, 'is_direct on an aggregator is not trusted');
  assert.deepEqual(resolveEmployerPosting({ apply_options: [{ apply_link: 'javascript:alert(1)' }] }), { state: 'employer_posting_not_found' });
  assert.equal(feedLocation({ job_is_remote: true, job_country: 'US' }), 'Remote');
  assert.equal(feedLocation({ job_city: 'Toronto', job_state: 'ON', job_country: 'CA' }), 'Toronto, ON, CA');
});

function searchFetch({ remaining = '150', status = 200 } = {}) {
  return fakeFetch({ 'jsearch.p.rapidapi.com/search-v2': () => new Response(JSON.stringify(fixture), { status, headers: { 'x-ratelimit-requests-remaining': remaining } }) });
}

test('a pass stores employer postings, turns board links into boards, keeps every lead, and closes nothing it cannot see', async () => {
  const store = openStore(':memory:');
  const { fetchImpl, calls } = searchFetch();
  const r = await runJsearch({ store, http: client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 1 });
  assert.equal(r.requests, 1);
  assert.equal(r.results, 5);
  assert.deepEqual(r.leads, { board_added: 1, employer_posting: 2, employer_posting_not_found: 1, filtered: 1 });
  assert.deepEqual(r.boards.map((b) => `${b.ats}:${b.boardKey}`), ['greenhouse:acmeco']);
  const rows = store.db.prepare("SELECT external_id, url, loc_class, employer_id FROM sourced_jobs WHERE ats = 'jsearch' ORDER BY external_id").all();
  assert.deepEqual(rows.map((x) => [x.external_id, x.url, x.loc_class]), [['icims-1', fixture.data.jobs[1].job_apply_link, 'dfw'], ['site-1', 'https://careers.techco.com/job/789', 'dfw']]);
  assert.equal(store.db.prepare("SELECT state FROM aggregator_leads WHERE external_id = 'agg-1'").get().state, 'employer_posting_not_found');
  const req = calls.find((c) => c.url.includes('/search'));
  assert.equal(req.headers['X-RapidAPI-Key'], KEY);
  assert.equal(store.db.prepare('SELECT status, results, remaining FROM api_requests').get().remaining, 150);
});

test('a feed job already on an employer board is not stored twice, and its feed copy closes', async () => {
  const store = openStore(':memory:');
  const http = client(searchFetch().fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]);
  await runJsearch({ store, http, key: KEY, maxRequests: 1 });
  const employerId = store.upsertEmployer({ slug: 'big-bank', name: 'Big Bank', provenance: { source: 'test' } });
  store.syncBoardJobs(employerId, 'sitemap', 'bigbank', [makeJob({ ats: 'sitemap', boardKey: 'bigbank', externalId: 'b1', company: 'Big Bank', title: 'Production Support Analyst', location: 'Irving, TX', url: 'https://bigbank.example/b1' })]);
  const r = await runJsearch({ store, http, key: KEY, maxRequests: 1 });
  assert.equal(r.leads.matched, 1);
  const feedCopy = store.db.prepare("SELECT closed_at, closed_reason FROM sourced_jobs WHERE ats = 'jsearch' AND external_id = 'icims-1'").get();
  assert.equal(feedCopy.closed_reason, 'filtered');
});

test('the pass stops at the cap, on a 429, and when RapidAPI says the plan is nearly used', async () => {
  let store = openStore(':memory:');
  for (let i = 0; i < 3; i++) reserveRequest(store.db, { cap: 3 });
  let { fetchImpl, calls } = searchFetch();
  let r = await runJsearch({ store, http: client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 4, cap: 3 });
  assert.equal(r.requests, 0);
  assert.match(r.stopped, /monthly cap/);
  assert.equal(calls.filter((c) => c.url.includes('/search')).length, 0, 'nothing sent at the cap');

  store = openStore(':memory:');
  ({ fetchImpl, calls } = searchFetch({ status: 429 }));
  r = await runJsearch({ store, http: client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 4 });
  assert.equal(r.requests, 1);
  assert.match(r.stopped, /429/);
  assert.equal(store.db.prepare('SELECT status FROM api_requests').get().status, 'error 429');

  store = openStore(':memory:');
  ({ fetchImpl } = searchFetch({ remaining: '9' }));
  r = await runJsearch({ store, http: client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 4 });
  assert.equal(r.requests, 1);
  assert.match(r.stopped, /9 requests left/);
});

test('the key never reaches a log line', async () => {
  const store = openStore(':memory:');
  const lines = [];
  const logger = { warn: (msg, f) => lines.push(JSON.stringify({ msg, ...f })), info: () => {} };
  const fetchImpl = async (url) => {
    if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /\n');
    throw new Error(`socket hang up while sending ${KEY}`);
  };
  await runJsearch({ store, http: client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 2, logger });
  assert.ok(lines.length > 0);
  assert.ok(lines.every((l) => !l.includes(KEY)));
});

test('feed jobs leave Today when the feed stops listing them, unless a check found them live', () => {
  const store = openStore(':memory:');
  const job = (id, title) => makeJob({ ats: 'jsearch', boardKey: 'jsearch', externalId: id, company: 'Big Bank', title, location: 'Irving, TX', url: `https://bigbank.example/${id}`, postedAt: new Date().toISOString() });
  store.syncBoardJobs(null, 'jsearch', 'jsearch', [job('a', 'QA Analyst'), job('b', 'QA Tester'), job('c', 'Support Engineer')], new Date().toISOString(), { complete: false });
  const old = new Date(Date.now() - 4 * 86400000).toISOString();
  store.db.prepare("UPDATE sourced_jobs SET last_seen_at = ? WHERE external_id IN ('a', 'b')").run(old);
  store.db.prepare("UPDATE sourced_jobs SET check_state = 'live' WHERE external_id = 'b'").run();
  assert.deepEqual(store.openJobs().map((j) => j.external_id).sort(), ['b', 'c']);
});

test('boards found through the feed become national seeds once', () => {
  const file = path.join(tmp(), 'jsearch-boards.json');
  const boards = [{ ats: 'greenhouse', boardKey: 'acmeco', name: 'Acme Co', url: 'https://job-boards.greenhouse.io/acmeco/jobs/123' }];
  assert.equal(addFeedBoards(file, boards, { toSeed }), 1);
  assert.equal(addFeedBoards(file, boards, { toSeed }), 0);
  assert.equal(addFeedBoards(file, [{ ats: 'lever', boardKey: 'taken' }], { toSeed, taken: new Set(['lever|taken']) }), 0);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(doc.employers.length, 1);
  assert.equal(doc.employers[0].slug, 'gh-acmeco');
  assert.equal(doc.employers[0].provenance.source, 'national');
  assert.deepEqual(doc.employers[0].provenance.via, ['jsearch']);
});

test('other settings come from the same .env file', async () => {
  const { envValue } = await import('../../server/sourcing/jsearch.js');
  const envFile = path.join(tmp(), '.env');
  fs.writeFileSync(envFile, 'RAPIDAPI_KEY=abc\r\nJSEARCH_MONTHLY_CAP=100\r\n');
  assert.equal(envValue('JSEARCH_MONTHLY_CAP', { env: {}, envFile }), '100');
  assert.equal(envValue('RAPIDAPI_KEY', { env: {}, envFile }), 'abc');
  assert.equal(envValue('MISSING', { env: {}, envFile }), null);
});

test('a malformed link, an internal address or a bad board key never breaks or leaks through a pass', async () => {
  const { detectFromUrl } = await import('../../server/sourcing/ats/detect.js');
  assert.equal(detectFromUrl('https://boards.greenhouse.io/%E0%A4%A/jobs/1').boardKey, null);
  assert.deepEqual(resolveEmployerPosting({ employer_website: 'https://acme.com', apply_options: [{ apply_link: 'https://10.0.0.1/apply' }, { apply_link: 'https://localhost/apply' }] }), { state: 'employer_posting_not_found' });
  const file = path.join(tmp(), 'b.json');
  assert.equal(addFeedBoards(file, [{ ats: 'workday', boardKey: 'acme|wd1|x/../../other?a=' }], { toSeed }), 0);
});

test('once RapidAPI reports 10 or fewer requests left, later runs send nothing', async () => {
  const store = openStore(':memory:');
  const { fetchImpl, calls } = searchFetch({ remaining: '8' });
  const http = client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]);
  await runJsearch({ store, http, key: KEY, maxRequests: 1 });
  const r = await runJsearch({ store, http, key: KEY, maxRequests: 4 });
  assert.equal(r.requests, 0);
  assert.match(r.stopped, /8 requests left/);
  assert.equal(calls.filter((c) => c.url.includes('/search')).length, 1);
});

test('the key is not sent on a redirect to another origin', async () => {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/robots.txt') return new Response(u.host === 'jsearch.p.rapidapi.com' ? 'User-agent: *\nDisallow: /\n' : '');
    seen.push({ host: u.host, key: (init.headers || {})['X-RapidAPI-Key'] });
    if (u.host === 'jsearch.p.rapidapi.com') return new Response('', { status: 302, headers: { location: 'https://elsewhere.example/x' } });
    return new Response('{}');
  };
  await client(fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]).request(searchUrl(QUERIES[0]), { headers: { 'X-RapidAPI-Key': KEY } });
  assert.deepEqual(seen, [{ host: 'jsearch.p.rapidapi.com', key: KEY }, { host: 'elsewhere.example', key: undefined }]);
});

const boardJob = (store, { closedAt = null } = {}) => {
  const employerId = store.upsertEmployer({ slug: 'big-bank', name: 'Big Bank', provenance: { source: 'test' } });
  store.syncBoardJobs(employerId, 'sitemap', 'bigbank', [makeJob({ ats: 'sitemap', boardKey: 'bigbank', externalId: 'b1', company: 'Big Bank', title: 'Production Support Analyst', location: 'Irving, TX', url: 'https://bigbank.example/b1' })]);
  if (closedAt) store.db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = NULL WHERE external_id = 'b1'").run(closedAt);
};

test('a job the employer board closed is not brought back by the feed', async () => {
  const store = openStore(':memory:');
  boardJob(store, { closedAt: new Date(Date.now() - 2 * 86400000).toISOString() });
  const r = await runJsearch({ store, http: client(searchFetch().fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 1 });
  assert.equal(r.leads.closed_on_board, 1);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM sourced_jobs WHERE ats = 'jsearch' AND external_id = 'icims-1'").get().n, 0);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM job_events WHERE event = 'reposted'").get().n, 0);
});

test('when an employer board lists a feed job, the feed copy closes at once and no repost is counted', async () => {
  const store = openStore(':memory:');
  await runJsearch({ store, http: client(searchFetch().fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 1 });
  boardJob(store);
  const copies = store.db.prepare("SELECT ats, closed_at FROM sourced_jobs WHERE dedupe_key = (SELECT dedupe_key FROM sourced_jobs WHERE external_id = 'b1')").all();
  assert.deepEqual(copies.map((c) => [c.ats, c.closed_at === null]).sort(), [['jsearch', false], ['sitemap', true]]);
  assert.equal(store.db.prepare("SELECT COUNT(*) n FROM job_events WHERE event = 'reposted'").get().n, 0);
});

test('feed rows close when no longer listed, on any pass, and never collect missed reads', async () => {
  const store = openStore(':memory:');
  await runJsearch({ store, http: client(searchFetch().fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 1 });
  assert.equal(store.db.prepare("SELECT MAX(missed_reads) n FROM sourced_jobs WHERE ats = 'jsearch'").get().n, 0);
  const old = new Date(Date.now() - 4 * 86400000).toISOString();
  store.db.prepare("UPDATE sourced_jobs SET last_seen_at = ? WHERE external_id = 'icims-1'").run(old);
  store.db.prepare("UPDATE sourced_jobs SET last_seen_at = ?, check_state = 'live' WHERE external_id = 'site-1'").run(old);
  // A pass that sends nothing (cap reached) still closes the stale, unchecked one.
  for (let i = 0; i < 150; i++) reserveRequest(store.db, {});
  const r = await runJsearch({ store, http: client(searchFetch().fetchImpl, [JSEARCH_ROBOTS_EXCEPTION]), key: KEY, maxRequests: 1 });
  assert.equal(r.requests, 0);
  assert.equal(r.closed, 1);
  const state = Object.fromEntries(store.db.prepare("SELECT external_id, closed_reason FROM sourced_jobs WHERE ats = 'jsearch'").all().map((x) => [x.external_id, x.closed_reason]));
  assert.deepEqual(state, { 'icims-1': 'feed_stale', 'site-1': null });
});

test("an employer's own talent. or careers. subdomain is not mistaken for an aggregator", () => {
  assert.deepEqual(resolveEmployerPosting({ employer_website: 'https://acme.com', apply_options: [{ apply_link: 'https://talent.acme.com/jobs/1' }] }), { state: 'employer_posting', url: 'https://talent.acme.com/jobs/1', ats: null });
  assert.deepEqual(resolveEmployerPosting({ employer_website: 'https://www.google.com', apply_options: [{ apply_link: 'https://careers.google.com/jobs/1' }] }), { state: 'employer_posting', url: 'https://careers.google.com/jobs/1', ats: null });
  assert.deepEqual(resolveEmployerPosting({ employer_website: 'https://acme.com', apply_options: [{ apply_link: 'https://www.talent.com/view?id=1' }] }), { state: 'employer_posting_not_found' });
});

test('search-v2 leaves employer_website empty: a domain named after the employer is its own posting', async () => {
  const { namedAfter } = await import('../../server/sourcing/jsearch.js');
  for (const [domain, name] of [['childrens', "Children's Health"], ['christushealth', 'CHRISTUS Health'], ['ecuhealth', 'ECU Health Medical Center'], ['acmecareers', 'Acme Corp'], ['texashealth', 'Texas Health Resources'], ['bankofamerica', 'Bank of America'], ['nestle', 'Nestlé USA'], ['nestleusa', 'Nestlé USA'], ['jobot', 'Jobot']]) {
    assert.equal(namedAfter(domain, name), true, `${domain} / ${name}`);
  }
  // Job boards named after a place or word, a first word that is a place, relay names (review cases).
  for (const [domain, name] of [['texasjobsnow', 'Texas Health Resources'], ['children', "Children's Health"], ['health', 'The Health Group'], ['abc', 'ABC Inc'], ['jobleads', 'Bright Vision Technologies'], ['', 'Acme'],
    ['hcareers', 'HCA Healthcare'], ['gettinghired', 'GE HealthCare'], ['geebo', 'GE HealthCare'], ['dallasnews', 'Dallas College'], ['dallasjobs', 'Dallas College'],
    ['texasjobs', 'Texas Health'], ['firstjobs', 'First Financial Bank'], ['americanjobs', 'American Healthcare'], ['nationaljobs', 'National Health Services Inc'],
    ['nursejobs', 'Nurse Staffing Partners'], ['attorneyjobs', 'AT&T'], ['remoteok', 'Remote'], ['jobsviadice', 'Jobs via Dice'], ['texas', 'Texas Instruments'],
    ['united', 'United Rentals'], ['american', 'American Airlines'], ['ofamerica', 'Bank of America'], [null, null], ['acme', undefined]]) {
    assert.equal(namedAfter(domain, name), false, `${domain} / ${name}`);
  }
  const item = (link, employer) => ({ employer_name: employer, employer_website: null, job_apply_link: link, apply_options: [{ publisher: 'x', apply_link: link, is_direct: true }] });
  assert.deepEqual(resolveEmployerPosting(item('https://jobsearch.childrens.com/job/123', "Children's Health")), { state: 'employer_posting', url: 'https://jobsearch.childrens.com/job/123', ats: null });
  assert.equal(resolveEmployerPosting(item('https://www.jobleads.com/us/job/1', 'Jobleads Health')).state, 'employer_posting_not_found', 'an aggregator never counts, whatever the name');
  assert.equal(resolveEmployerPosting(item('https://www.remotefront.com/jobs/1', 'RTX')).state, 'employer_posting_not_found', 'is_direct alone is not trusted');
});

test('aggregator-only feed leads probe Ashby, Greenhouse, Lever, and Workable boards politely', async () => {
  const { probeEmployerBoard } = await import('../../server/sourcing/jsearch.js');
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === '/robots.txt') return new Response('');
    seen.push({ url, key: (init.headers || {})['X-RapidAPI-Key'] });
    if (url === 'https://apply.workable.com/api/v1/widget/accounts/orbitqa') {
      return new Response(JSON.stringify({ jobs: [{ shortcode: 'A1', title: 'QA Automation Engineer' }] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const boardHttp = client(fetchImpl);
  const cache = new Map();
  const hit = await probeEmployerBoard('OrbitQA, Inc.', { boardHttp, cache });
  assert.deepEqual(hit, { state: 'board', ats: 'workable', boardKey: 'orbitqa', url: 'https://apply.workable.com/orbitqa' });
  assert.ok(seen.every((s) => s.key === undefined), 'board probes never carry RapidAPI key');
  const before = seen.length;
  assert.deepEqual(await probeEmployerBoard('OrbitQA LLC', { boardHttp, cache }), hit, 'cached by normalized slug');
  assert.equal(seen.length, before, 'cache hit makes zero HTTP calls');
  assert.equal(await probeEmployerBoard('Jobs via Dice', { boardHttp, cache }), null, 'relay names never probed');
});
