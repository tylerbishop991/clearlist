import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPLOYER_SITES, withEmployerSites } from '../../server/sourcing/employer-sites.js';
import * as sitemap from '../../server/sourcing/ats/sitemap.js';
import { runPipeline } from '../../server/sourcing/pipeline.js';
import { openStore } from '../../server/sourcing/store.js';
import { createHttpClient } from '../../server/sourcing/http.js';
import * as workday from '../../server/sourcing/ats/workday.js';
import { fakeHttp } from './helpers.js';

const BSW = 'https://jobs.bswhealth.com';
const MHS = 'https://methodisthealthsystem.wd1.myworkdayjobs.com/MHS_Careers';

const urlset = (...locs) => `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;
const page = (title) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title, jobLocation: { address: { addressLocality: 'Dallas', addressRegion: 'TX' } } })}</script>`;

test('employer sites: a known employer gets the sitemap hint once; a missing one is added as a seed', () => {
  const have = { slug: 'baylor-scott-and-white-health', name: 'Baylor Scott & White Health', boardHints: [{ ats: 'sitemap', boardKey: BSW }] };
  const out = withEmployerSites([have, { slug: 'other', name: 'Other' }]);
  assert.equal(out.length, 2 + EMPLOYER_SITES.length - 1);
  assert.equal(out.find((e) => e.slug === have.slug).boardHints.length, 1);
  const mhs = out.find((e) => e.slug === 'methodist-health-system');
  assert.deepEqual(mhs.boardHints, [{ ats: 'sitemap', boardKey: MHS, via: 'seed-hint' }]);
  assert.ok(mhs.provenance.length);
});

test('employer sites: IT-type titles are chosen from the last URL segment, target roles first', () => {
  const urls = [
    `${MHS}/job/Dallas-Texas/RN---Full-Time_JR1`,
    `${MHS}/job/Dallas-Texas/Epic-Analyst_JR2`,
    `${MHS}/job/Dallas-Texas/Application-Support-Analyst_JR3`,
    `${MHS}_Physicians/job/Dallas-Texas/Systems-Engineer_JR4`,
  ].map((loc) => ({ loc, lastmod: null }));
  const { picked } = sitemap.selectJobUrls(urls, { prefix: MHS, wide: true });
  assert.deepEqual(picked.map((u) => u.loc.split('_').pop()), ['JR3', 'JR2']);
});

test('employer sites: only the board\'s own sitemap is read, and only IT-type pages are opened', async () => {
  const support = `${MHS}/job/Dallas-Texas/Application-Support-Analyst_JR3`;
  const epic = `${MHS}/job/Dallas-Texas/Epic-Analyst_JR2`;
  const http = fakeHttp({
    'sitemaps https://methodisthealthsystem.wd1.myworkdayjobs.com': [`${MHS}/siteMap.xml`, `${MHS}_Physicians/siteMap.xml`],
    [`${MHS}/siteMap.xml`]: urlset(support, epic, `${MHS}/job/Dallas-Texas/CT-Tech_JR9`),
    [support]: page('Application Support Analyst'),
    [epic]: page('Epic Analyst'),
  });
  const { jobs, complete } = await sitemap.fetchJobs(MHS, { http, company: 'Methodist' });
  assert.equal(complete, false, 'a Workday sitemap is capped, so a missing job is not a closed one');
  assert.deepEqual(http.calls.map((c) => c.url), [`${MHS}/siteMap.xml`, support, epic]);
  const [a, b] = jobs;
  assert.deepEqual([a.ats, a.roleFamily, a.locClass], ['sitemap', 'app_support', 'dfw']);
  assert.equal(b.roleFamily, null, 'the existing title filter still decides Epic roles');
});

test('sitemap reads: a child sitemap that fails makes the read partial; all failing is an error, not an empty board', async () => {
  const index = `<sitemapindex><sitemap><loc>${BSW}/s1.xml</loc></sitemap><sitemap><loc>${BSW}/s2.xml</loc></sitemap></sitemapindex>`;
  const busy = Object.assign(new Error('HTTP 429'), { status: 429 });
  const job = `${BSW}/us/en/job/ID1/Application-Support-Analyst`;
  const routes = { [`sitemaps ${BSW}`]: [`${BSW}/index.xml`], [`${BSW}/index.xml`]: index, [`${BSW}/s1.xml`]: urlset(job), [`${BSW}/s2.xml`]: busy, [job]: page('Application Support Analyst') };
  const partial = await sitemap.fetchJobs(BSW, { http: fakeHttp(routes), company: 'BSW' });
  assert.deepEqual([partial.jobs.length, partial.complete], [1, false]);
  await assert.rejects(
    sitemap.fetchJobs(BSW, { http: fakeHttp({ ...routes, [`${BSW}/s1.xml`]: busy }), company: 'BSW' }),
    (err) => err.code !== 'NO_SITEMAP' && /HTTP 429/.test(err.message),
  );
});

test('employer sites: careers discovery never runs for them, even when the sitemap read fails', async () => {
  const [seed] = withEmployerSites([]).filter((e) => e.slug === 'methodist-health-system');
  const store = openStore(':memory:');
  let discovered = 0;
  const stats = await runPipeline({ employers: [seed], store, http: fakeHttp({}), runId: 'r1', rediscover: true, discover: async () => { discovered++; return { status: 'found', boards: [], visited: [] }; } });
  store.close();
  assert.equal(discovered, 0);
  assert.deepEqual(stats.employers[0].boards.map((b) => b.ats), ['sitemap']);
});

test('employer sites: a Workday site with no sitemap line in robots.txt still reads its own siteMap.xml', async () => {
  const http = fakeHttp({ [`${MHS}/siteMap.xml`]: urlset(`${MHS}/job/Dallas-Texas/CT-Tech_JR9`) });
  await sitemap.fetchJobs(MHS, { http, company: 'Methodist' });
  assert.deepEqual(http.calls.map((c) => c.url), [`${MHS}/siteMap.xml`]);
});

test('robots.txt answered 429 closes the origin instead of allowing everything', async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    return new Response('', { status: 429 });
  };
  const http = createHttpClient({ fetchImpl, minIntervalMs: 0, sleep: async () => {} });
  await assert.rejects(http.request('https://example.com/page'), { code: 'ROBOTS_DISALLOWED' });
  assert.deepEqual(fetched, Array(4).fill('https://example.com/robots.txt'), 'robots.txt is retried, the page never asked');
});

test('Methodist is never read through Workday JSON, whoever suggests the board', async () => {
  const http = fakeHttp({});
  await assert.rejects(workday.fetchJobs('methodisthealthsystem|wd1|MHS_Careers', { http, company: 'Methodist' }), /sitemap only/);
  assert.equal(http.calls.length, 0);
});

test('employer sites: sitemap entries on another host are never opened', async () => {
  const job = `${BSW}/us/en/job/ID1/Application-Support-Analyst`;
  const index = `<sitemapindex><sitemap><loc>http://127.0.0.1/s.xml</loc></sitemap><sitemap><loc>${BSW}/s1.xml</loc></sitemap></sitemapindex>`;
  const http = fakeHttp({ [`sitemaps ${BSW}`]: [`${BSW}/index.xml`], [`${BSW}/index.xml`]: index, [`${BSW}/s1.xml`]: urlset(job, 'http://169.254.169.254/job/Systems-Analyst'), [job]: page('Application Support Analyst') });
  await sitemap.fetchJobs(BSW, { http, company: 'BSW' });
  assert.deepEqual(http.calls.map((c) => c.url), [`${BSW}/index.xml`, `${BSW}/s1.xml`, job]);
});

test('sitemap reads: a listed child that is missing, or one left unread at the limit, makes the read partial', async () => {
  const job = `${BSW}/us/en/job/ID1/Application-Support-Analyst`;
  const index = (n) => `<sitemapindex>${Array.from({ length: n }, (_, i) => `<sitemap><loc>${BSW}/s${i}.xml</loc></sitemap>`).join('')}</sitemapindex>`;
  const routes = (n, kids) => ({ [`sitemaps ${BSW}`]: [`${BSW}/index.xml`], [`${BSW}/index.xml`]: index(n), ...Object.fromEntries(Array.from({ length: kids }, (_, i) => [`${BSW}/s${i}.xml`, urlset(job)])), [job]: page('Application Support Analyst') });
  const missing = await sitemap.fetchJobs(BSW, { http: fakeHttp(routes(2, 1)), company: 'BSW' });
  assert.equal(missing.complete, false);
  const long = await sitemap.fetchJobs(BSW, { http: fakeHttp(routes(30, 30)), company: 'BSW' });
  assert.equal(long.complete, false);
});
