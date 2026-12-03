import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as greenhouse from '../../server/sourcing/ats/greenhouse.js';
import * as lever from '../../server/sourcing/ats/lever.js';
import * as ashby from '../../server/sourcing/ats/ashby.js';
import * as workday from '../../server/sourcing/ats/workday.js';
import { jsonFixture, fakeHttp } from './helpers.js';

const ctx = { boardKey: 'examplecorp', company: 'Example Corp' };

test('greenhouse: parses, decodes double-encoded HTML, classifies', () => {
  const jobs = greenhouse.parse(jsonFixture('ats/greenhouse.json'), ctx);
  assert.equal(jobs.length, 3);
  const [support, marketing, qa] = jobs;
  assert.equal(support.externalId, '7001');
  assert.equal(support.roleFamily, 'app_support');
  assert.equal(support.locClass, 'dfw');
  assert.equal(support.postedAt, '2026-11-15T14:00:00.000Z', 'prefers first_published');
  assert.match(support.description, /Support our production apps\./);
  assert.doesNotMatch(support.description, /<|&lt;/);
  assert.equal(marketing.roleFamily, null);
  assert.equal(qa.roleFamily, 'qa_test');
  assert.equal(qa.locClass, 'remote_us');
});

test('lever: all locations, lists folded into description', () => {
  const [sre, ae] = lever.parse(jsonFixture('ats/lever.json'), ctx);
  assert.equal(sre.location, 'Plano, TX; Remote - US');
  assert.equal(sre.locClass, 'dfw');
  assert.equal(sre.roleFamily, 'sre_devops');
  assert.match(sre.description, /Requirements\s+Linux/);
  assert.equal(sre.employmentType, 'Full-time');
  assert.equal(ae.roleFamily, null);
  assert.equal(ae.locClass, 'non_us');
  assert.deepEqual(lever.parse({ error: 'not found' }, ctx), []);
});

test('ashby: unlisted postings dropped, remote flag honoured', () => {
  const jobs = ashby.parse(jsonFixture('ats/ashby.json'), ctx);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].isRemote, true);
  assert.equal(jobs[0].locClass, 'dfw', 'secondary Dallas location wins over remote');
  assert.equal(jobs[0].location, 'Remote (US); Dallas, TX');
  assert.equal(ashby.feedUrl('a b'), 'https://api.ashbyhq.com/posting-api/job-board/a%20b?includeCompensation=true');
});

test('workday: postedOn parsing', () => {
  const now = new Date('2026-11-20T12:00:00Z');
  assert.equal(workday.parsePostedOn('Posted Today', now), '2026-11-20');
  assert.equal(workday.parsePostedOn('Posted Yesterday', now), '2026-11-19');
  assert.equal(workday.parsePostedOn('Posted 3 Days Ago', now), '2026-11-17');
  assert.equal(workday.parsePostedOn('Posted 30+ Days Ago', now), '2026-10-21');
  assert.equal(workday.parsePostedOn('', now), null);
});

test('workday: fetchJobs searches, filters titles, fetches detail only for relevant ones', async () => {
  const key = 'examplecorp|wd5|External';
  const list = jsonFixture('ats/workday-list.json');
  const detailBase = 'https://examplecorp.wd5.myworkdayjobs.com/wday/cxs/examplecorp/External';
  const http = fakeHttp({
    [`POST ${workday.listUrl(key)}`]: list,
    [`${detailBase}/job/Remote/Production-Support-Engineer_JR100003`]: jsonFixture('ats/workday-detail.json'),
    [`${detailBase}/job/Dallas-TX---Headquarters/IT-Service-Desk-Analyst_JR100001`]: new Error('boom'),
  });
  const { jobs, total, complete } = await workday.fetchJobs(key, { http, company: 'Example Corp', queries: ['support', 'qa'], now: new Date('2026-11-20T12:00:00Z') });

  assert.equal(total, 3, 'stubs de-duplicated across queries');
  assert.equal(complete, false, 'searches return only their top results: a partial read');
  const detailCalls = http.calls.filter((c) => c.method === 'GET' && c.url.includes('/wday/cxs/'));
  assert.equal(detailCalls.length, 2, 'no detail fetch for the accounting manager');
  assert.equal(jobs.length, 2);

  const prod = jobs.find((j) => j.externalId === 'JR100003');
  assert.equal(prod.locClass, 'dfw', 'a DFW office among the locations wins');
  assert.equal(prod.isRemote, true);
  assert.equal(prod.postedAt, '2026-10-01T00:00:00.000Z');
  assert.match(prod.url, /^https:\/\/examplecorp\.wd5\.myworkdayjobs\.com\/External\/job\//);

  const desk = jobs.find((j) => j.externalId === 'JR100001');
  assert.equal(desk.roleFamily, 'tech_support', 'detail failure falls back to list data');
  assert.equal(desk.postedAt, '2026-11-17T00:00:00.000Z');
  assert.equal(desk.url, 'https://examplecorp.wd5.myworkdayjobs.com/External/job/Dallas-TX---Headquarters/IT-Service-Desk-Analyst_JR100001');

  const { rejected } = await workday.fetchJobs(key, { http, company: 'Example Corp', queries: ['support'], now: new Date('2026-11-20T12:00:00Z') });
  assert.deepEqual(rejected.map((r) => [r.externalId, r.title, r.reason]), [['JR100002', 'Accounting Manager', 'excluded title term "Manager"']]);

  const listCall = http.calls.find((c) => c.method === 'POST');
  assert.deepEqual(Object.keys(listCall.body).sort(), ['appliedFacets', 'limit', 'offset', 'searchText']);
});

test('workday: bad board key throws a clear error', () => {
  assert.throws(() => workday.listUrl('nope'), /bad Workday board key/);
});

test('workday: sitemap stubs are used and searches only top up', async () => {
  const key = 'examplecorp|wd5|External';
  const xml = `<urlset>
    <url><loc>https://examplecorp.wd5.myworkdayjobs.com/External/job/Irving-TX/Application-Support-Analyst_JR200001</loc></url>
    <url><loc>https://examplecorp.wd5.myworkdayjobs.com/External/job/Chicago-IL/Accountant_JR200002</loc></url>
  </urlset>`;
  const http = fakeHttp({
    [workday.sitemapUrl(key)]: xml,
    [`POST ${workday.listUrl(key)}`]: { total: 0, jobPostings: [] },
  });
  const stubs = workday.parseSitemapStubs(xml, key);
  assert.deepEqual(stubs[0], { title: 'Application Support Analyst', externalPath: '/job/Irving-TX/Application-Support-Analyst_JR200001', locationsText: 'Irving TX', postedOn: '', reqId: 'JR200001' });
  const { jobs, total, complete } = await workday.fetchJobs(key, { http, company: 'Example' });
  assert.equal(total, 2);
  assert.equal(complete, true, 'the sitemap lists the whole board');
  assert.deepEqual(jobs[0].aliases, ['JR200001']);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].locClass, 'dfw');
  assert.equal(http.calls.filter((c) => c.method === 'POST').length, 1, 'one top-up search when the sitemap worked');
});

test('workday: a posting keeps one identity across sources; a location in the bullet fields is not an id', () => {
  assert.deepEqual(workday.idAliases('/job/Dallas-TX/QA-Analyst_REQ_25_27687', 'REQ_25_27687'), ['REQ_25_27687', '25_27687', '27687']);
  assert.deepEqual(workday.idAliases('/job/X/Engineer_R-2026-50530-1', 'R-2026-50530'), ['R-2026-50530', 'R-2026-50530-1']);
  assert.deepEqual(workday.idAliases('/job/X/Engineer', 'Krakow, Poland (ZPL12)'), []);
  const [stub] = workday.parseList({ jobPostings: [{ title: 'QA', externalPath: '/job/Krakow/QA_JR9', bulletFields: ['Krakow, Poland (ZPL12)', 'JR9'] }] });
  assert.equal(stub.reqId, 'JR9');
  const [noId] = workday.parseList({ jobPostings: [{ title: 'QA', externalPath: '/job/Krakow/QA_JR7', bulletFields: ['Krakow, Poland (ZPL12)'] }] });
  assert.equal(noId.reqId, 'JR7', 'falls back to the URL slug');
});

test('workday: a job built without its detail is marked list-only', () => {
  const stub = { title: 'QA Analyst', externalPath: '/job/McLean-VA/QA-Analyst_R1', locationsText: 'McLean VA', postedOn: '', reqId: 'R1' };
  const opts = { boardKey: 'examplecorp|wd5|External', company: 'Example', now: new Date('2026-11-20T12:00:00Z') };
  assert.equal(workday.parseDetail(stub, null, opts).listOnly, true);
  const full = workday.parseDetail(stub, { jobPostingInfo: { title: 'QA Analyst', location: 'McLean, VA', additionalLocations: ['Plano, TX'], jobDescription: '<p>Test things</p>' } }, opts);
  assert.equal(full.listOnly, false);
  assert.equal(full.location, 'McLean, VA; Plano, TX');
});
