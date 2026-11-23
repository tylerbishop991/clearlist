import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as oracle from '../../server/sourcing/ats/oracle.js';
import * as eightfold from '../../server/sourcing/ats/eightfold.js';
import * as jobvite from '../../server/sourcing/ats/jobvite.js';
import * as sitemap from '../../server/sourcing/ats/sitemap.js';
import * as adp from '../../server/sourcing/ats/adp.js';
import { extractJobPostings, jobPostingFields } from '../../server/sourcing/ats/jsonld.js';
import { fixture, jsonFixture, fakeHttp } from './helpers.js';

test('oracle: searches, keeps target roles, fetches detail only where eligible', async () => {
  const host = 'abcd.fa.us2.oraclecloud.com';
  const routes = {};
  for (const q of ['support', 'qa']) routes[oracle.listUrl(host, 'CX', q, 0)] = jsonFixture('ats/oracle-list.json');
  routes[oracle.detailUrl(host, 'CX', '25019849')] = jsonFixture('ats/oracle-detail.json');
  const http = fakeHttp(routes);
  const { jobs, total } = await oracle.fetchJobs(`${host}|CX`, { http, company: 'Example', queries: ['support', 'qa'] });
  assert.equal(total, 2);
  assert.equal(jobs.length, 2);
  const desk = jobs.find((j) => j.externalId === '25019849');
  assert.equal(desk.locClass, 'dfw');
  assert.match(desk.description, /Resolve tickets\.[\s\S]*ITIL/);
  assert.equal(desk.url, `https://${host}/hcmUI/CandidateExperience/en/sites/CX/job/25019849`);
  const qa = jobs.find((j) => j.externalId === '25019850');
  assert.equal(qa.locClass, 'us_other');
  assert.equal(http.calls.filter((c) => c.url.includes('Details')).length, 1, 'no detail call for the Boston/Chicago job');
});

test('oracle: missing site number is resolved by probing common ones', async () => {
  const host = 'abcd.fa.us2.oraclecloud.com';
  const http = fakeHttp({
    [oracle.listUrl(host, 'CX', 'a', 0, 1)]: { items: [{ TotalJobsCount: 0, requisitionList: [] }] },
    [oracle.listUrl(host, 'CX_1', 'a', 0, 1)]: { items: [{ TotalJobsCount: 9, requisitionList: [] }] },
    [oracle.listUrl(host, 'CX_1', 'support', 0)]: { items: [{ TotalJobsCount: 0, requisitionList: [] }] },
  });
  const { jobs } = await oracle.fetchJobs(`${host}|`, { http, company: 'Example', queries: ['support'] });
  assert.equal(jobs.length, 0);
  assert.ok(http.calls.some((c) => c.url.includes('siteNumber=CX_1,limit=25')));
});

test('eightfold: board key, role filter, epoch dates', async () => {
  const key = 'examplecorp|example.com';
  assert.match(eightfold.listUrl(key, 'qa'), /^https:\/\/examplecorp\.eightfold\.ai\/api\/apply\/v2\/jobs\?domain=example\.com&/);
  const http = fakeHttp({
    [eightfold.listUrl(key, 'support', 0)]: jsonFixture('ats/eightfold-list.json'),
    [eightfold.detailUrl(key, 1099557199473)]: { job_description: '<p>Own app support.</p>' },
  });
  const { jobs } = await eightfold.fetchJobs(key, { http, company: 'Example', queries: ['support'] });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].roleFamily, 'app_support');
  assert.equal(jobs[0].locClass, 'remote_us');
  assert.equal(jobs[0].externalId, '9854');
  assert.equal(jobs[0].postedAt, new Date(1794925180 * 1000).toISOString());
  assert.match(jobs[0].description, /Own app support/);
});

test('jobvite: list parsing ignores other companies; detail adds description', async () => {
  const list = jobvite.parseList(fixture('html/jobvite-list.html'), 'examplecorp');
  assert.deepEqual(list.map((j) => j.title), ['Software Support Analyst', 'Office Manager']);
  const http = fakeHttp({
    [jobvite.listUrl('examplecorp')]: fixture('html/jobvite-list.html'),
    [jobvite.listUrl('examplecorp', 1)]: fixture('html/jobvite-list.html'),
    'https://jobs.jobvite.com/examplecorp/job/oAAA': fixture('html/jobvite-detail.html'),
  });
  const { jobs, total } = await jobvite.fetchJobs('examplecorp', { http, company: 'Example' });
  assert.equal(total, 2);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].locClass, 'dfw');
  assert.equal(jobs[0].department, 'Client Support');
  assert.match(jobs[0].description, /SaaS product with SQL/);
});

test('jsonld: JobPosting inside @graph with structured location', () => {
  const [p] = extractJobPostings(fixture('html/jobposting.html'));
  const f = jobPostingFields(p);
  assert.equal(f.title, 'Production Support Analyst');
  assert.equal(f.location, 'Irving, TX, US');
  assert.equal(f.identifier, 'REQ-77');
  assert.equal(f.company, 'Example Corp');
  assert.equal(f.employmentType, 'FULL_TIME');
});

test('jsonld: remote postings and malformed blocks', () => {
  const html = `<script type="application/ld+json">{bad json</script>
    <script type="application/ld+json">[{"@type":"JobPosting","title":"SRE","jobLocationType":"TELECOMMUTE","applicantLocationRequirements":{"@type":"Country","name":"USA"}}]</script>`;
  const [p] = extractJobPostings(html);
  const f = jobPostingFields(p);
  assert.equal(f.isRemote, true);
  assert.equal(f.location, 'Remote (USA)');
});

test('sitemap: index walk, slug filtering, age cut-off, JobPosting pages', async () => {
  const origin = 'https://jobs.example.com';
  const http = fakeHttp({
    [`sitemaps ${origin}`]: [`${origin}/sitemap_index.xml`],
    [`${origin}/sitemap_index.xml`]: fixture('html/sitemap-index.xml'),
    [`${origin}/job-sitemap.xml`]: fixture('html/job-sitemap.xml'),
    [`${origin}/job/Irving-Production-Support-Analyst-TX-75039/1404949800/`]: fixture('html/jobposting.html'),
  });
  const { jobs, total, complete } = await sitemap.fetchJobs(origin, { http, company: 'Example' });
  assert.equal(total, 4, 'only job-page URLs count; /about-us/ is not one');
  assert.equal(complete, true, 'every picked page was read as a job');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].externalId, 'REQ-77');
  assert.equal(jobs[0].locClass, 'dfw');
  assert.ok(!http.calls.some((c) => c.url.includes('blog-sitemap')), 'blog sitemap skipped');
  assert.ok(!http.calls.some((c) => c.url.includes('Mechanical')), 'non-target slug not fetched');
});

test('sitemap: selectJobUrls counts slugs with no words as unfilterable', () => {
  const r = sitemap.selectJobUrls([{ loc: 'https://x.test/job/12345/' }, { loc: 'https://x.test/jobs/qa-analyst-dallas' }], { now: Date.parse('2026-11-20') });
  assert.equal(r.unfilterable, 1);
  assert.deepEqual(r.picked.map((u) => u.loc), ['https://x.test/jobs/qa-analyst-dallas']);
});

test('sitemap: no sitemap at all is an error, not an empty success', async () => {
  const http = fakeHttp({});
  await assert.rejects(sitemap.fetchJobs('https://nothing.test', { http, company: 'X' }), /no sitemap URLs/);
});

test('sitemap: expired postings are dropped', () => {
  const html = '<script type="application/ld+json">{"@type":"JobPosting","title":"QA Analyst","validThrough":"2020-01-01"}</script>';
  assert.equal(sitemap.parsePage(html, 'https://x.test/job/qa', { boardKey: 'https://x.test', company: 'X' }), null);
});

test('sitemap: on a main company site only job-named child sitemaps are read', async () => {
  const origin = 'https://www.example.com';
  const http = fakeHttp({
    [`sitemaps ${origin}`]: [`${origin}/sitemap.xml`],
    [`${origin}/sitemap.xml`]: '<sitemapindex><sitemap><loc>https://www.example.com/products-1.xml</loc></sitemap><sitemap><loc>https://www.example.com/careers-sitemap.xml</loc></sitemap></sitemapindex>',
    [`${origin}/careers-sitemap.xml`]: '<urlset><url><loc>https://www.example.com/careers/jobs/qa-analyst-dallas</loc></url></urlset>',
  });
  await sitemap.fetchJobs(origin, { http, company: 'Example' });
  assert.ok(!http.calls.some((c) => c.url.includes('products-1')));
  assert.ok(http.calls.some((c) => c.url.includes('careers/jobs/qa-analyst-dallas')));
  assert.equal(sitemap.isDedicatedCareersHost('careers.example.com'), true);
  assert.equal(sitemap.isDedicatedCareersHost('www.example.com'), false);
});

test('adp: cid board key, paging, role filter, location text', async () => {
  const cid = '153b5e8f-6e7c-4b07-a07b-70fec40037cb';
  const reqs = [
    { itemID: '1_1', requisitionTitle: 'IT Help Desk Technician', postDate: '2026-11-20T23:35:00', requisitionLocations: [{ address: { cityName: 'Dallas', countrySubdivisionLevel1: { codeValue: 'TX' } } }] },
    { itemID: '2_1', requisitionTitle: 'Front Office Specialist', postDate: '2026-11-20T23:35:00', requisitionLocations: [{ address: { cityName: 'Dallas', countrySubdivisionLevel1: { codeValue: 'TX' } } }] },
  ];
  const http = fakeHttp({
    [adp.listUrl(cid, 0)]: { jobRequisitions: reqs, meta: { totalNumber: 2 } },
    [adp.detailUrl(cid, '1_1')]: { requisitionDescription: '<p>Image laptops.</p>' },
  });
  const { jobs, total } = await adp.fetchJobs(cid, { http, company: 'Example' });
  assert.equal(total, 2);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].location, 'Dallas, TX');
  assert.equal(jobs[0].locClass, 'dfw');
  assert.match(jobs[0].url, /recruitment\.html\?cid=153b5e8f.*jobId=1_1/);
  assert.match(jobs[0].description, /Image laptops/);
  assert.throws(() => adp.listUrl('workforcenow.adp.com'), /bad ADP board key/);
});

test('detect: ADP cid and URLs embedded in entity-escaped JSON', async () => {
  const { detectFromUrl, extractUrls } = await import('../../server/sourcing/ats/detect.js');
  assert.equal(detectFromUrl('https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=153B5E8F-6e7c-4b07-a07b-70fec40037cb&ccId=1').boardKey, '153b5e8f-6e7c-4b07-a07b-70fec40037cb');
  const urls = extractUrls('{&quot;u&quot;:&quot;https://sjobs.brassring.com/x?partnerid=1\u0026siteid=2&quot;,&quot;score&quot;:0}', 'https://e.test/');
  assert.deepEqual(urls, ['https://sjobs.brassring.com/x?partnerid=1&siteid=2']);
});
