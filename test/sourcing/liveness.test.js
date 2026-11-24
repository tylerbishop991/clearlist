// The shared posting check (server/sourcing/liveness.js), on saved pages only: no live network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPosting, checkPosting, idTokens, isPublicWebUrl, REMOVED, CLOSED_PHRASES, NOT_FOUND_PHRASES } from '../../server/sourcing/liveness.js';
import { RobotsDisallowedError, HttpError } from '../../server/sourcing/http.js';
import { fixture, fakeHttp } from './helpers.js';

const UHG_URL = 'https://careers.unitedhealthgroup.com/job/eden-prairie/associate-business-systems-analyst/34088/103014420176';
const uhg = { url: UHG_URL, title: 'Associate Business Systems Analyst', ats: 'sitemap' };
const LIVE_URL = 'https://careers.unitedhealthgroup.com/job/hyderabad/ai-or-ml-engineer-python-qa-testing/34088/103229768912';
const live = { url: LIVE_URL, title: 'AI or ML Engineer - Python, QA Testing', ats: 'sitemap' };
const page = (body, title = 'Support Analyst') => `<html><head><title>${title} | Acme Careers</title></head><body>${body}</body></html>`;

test('the UHG "moved, deleted or does not exist" page served with 200 is dead', () => {
  const v = classifyPosting({ job: uhg, res: { status: 200, url: UHG_URL, text: fixture('liveness/uhg-removed.html') } });
  assert.equal(v.state, 'dead');
  assert.equal(v.reason, REMOVED);
  assert.match(v.detail, /moved, deleted or does not exist/);
});

test('the same page as the real 404 it is today is dead too', async () => {
  const err = new HttpError(404, UHG_URL);
  assert.equal(classifyPosting({ job: uhg, error: err }).state, 'dead');
  assert.equal(classifyPosting({ job: uhg, error: new HttpError(410, UHG_URL) }).state, 'dead');
  // Through the polite client's interface: a 404 comes back as an error with its status.
  const v = await checkPosting(fakeHttp({}), uhg);
  assert.deepEqual([v.state, v.detail], ['dead', 'HTTP 404']);
});

test('a real live UHG posting page is live (no false closure)', () => {
  const v = classifyPosting({ job: live, res: { status: 200, url: LIVE_URL, text: fixture('liveness/uhg-live.html') } });
  assert.equal(v.state, 'live');
  // Its JobPosting markup counts even when the stored title was edited a little since.
  assert.equal(classifyPosting({ job: { ...live, title: 'AI/ML Engineer - Python QA Testing' }, res: { status: 200, url: LIVE_URL, text: fixture('liveness/uhg-live.html') } }).state, 'live');
});

test('a redirect to search, the careers home or a page without the job id is dead', () => {
  const job = { url: 'https://jobs.acme.com/job/12345678/support-analyst', title: 'Support Analyst', ats: 'workday' };
  const at = (url, body = page('<h1>Find your next role</h1><p>Search 300 open jobs</p>', 'Careers')) => classifyPosting({ job, res: { status: 200, url, text: body } });
  assert.deepEqual([at('https://jobs.acme.com/search?q=').state, at('https://jobs.acme.com/search?q=').detail], ['dead', 'redirected to a job search page']);
  assert.deepEqual([at('https://jobs.acme.com/').state, at('https://jobs.acme.com/').detail], ['dead', 'redirected to the careers home page']);
  assert.equal(at('https://jobs.acme.com/en-us/careers').state, 'dead');
  assert.deepEqual([at('https://jobs.acme.com/teams/engineering').state, at('https://jobs.acme.com/teams/engineering').detail], ['dead', 'redirected to a page that is not this job']);
  assert.equal(at('https://jobs.acme.com/job-search?error=true').state, 'dead');
  // Greenhouse-style closed jobs: back to the board with ?error=true.
  const gh = { url: 'https://job-boards.greenhouse.io/acme/jobs/4840844007', title: 'Support Analyst', ats: 'greenhouse' };
  assert.equal(classifyPosting({ job: gh, res: { status: 200, url: 'https://job-boards.greenhouse.io/acme?error=true', text: page('<h1>Acme jobs</h1>', 'Jobs at Acme') } }).state, 'dead');
});

test('a redirect that keeps the job (a canonical URL, another site name) is not dead', () => {
  const job = { url: 'https://hcwp.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/Thailand/job/2013325', title: 'Senior Test Engineer', ats: 'oracle_hcm' };
  const v = classifyPosting({ job, res: { status: 200, url: 'https://hcwp.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_7012/job/2013325', text: page('<div id="app"></div>', 'Senior Test Engineer') } });
  assert.equal(v.state, 'live');
  const gh = { url: 'https://boards.greenhouse.io/acme/jobs/4840844007', title: 'Support Analyst', ats: 'greenhouse' };
  assert.equal(classifyPosting({ job: gh, res: { status: 200, url: 'https://job-boards.greenhouse.io/acme/jobs/4840844007', text: page('<h1>Support Analyst</h1><p>Apply</p>') } }).state, 'live');
});

test('network errors, robots.txt, blocks and server errors are unverified, never dead or live', () => {
  const job = { url: 'https://jobs.acme.com/job/123456', title: 'Support Analyst', ats: 'lever' };
  const net = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  assert.equal(classifyPosting({ job, error: net }).state, 'unverified');
  assert.equal(classifyPosting({ job, error: new DOMException('timed out', 'TimeoutError') }).state, 'unverified');
  assert.equal(classifyPosting({ job, error: new RobotsDisallowedError(job.url, 'Disallow: /job') }).state, 'unverified');
  for (const s of [401, 403, 429, 500, 503]) assert.equal(classifyPosting({ job, error: new HttpError(s, job.url) }).state, 'unverified', `HTTP ${s}`);
  assert.equal(classifyPosting({ job, res: { status: 200, url: job.url, text: page('<p>Please verify you are human to continue</p>', 'Just a moment') } }).state, 'unverified');
  assert.equal(classifyPosting({ job: { ...job, ats: 'sitemap' }, res: { status: 200, url: job.url, text: page('<p>Checking your browser before accessing</p>', 'Attention Required') } }).state, 'unverified', 'a bot wall is not a missing job');
});

test('soft-404 and closed wording is dead; the same words on a page that shows the job are not', () => {
  const job = { url: 'https://jobs.acme.com/job/123456', title: 'Support Analyst', ats: 'lever' };
  const at = (body, title) => classifyPosting({ job, res: { status: 200, url: job.url, text: page(body, title) } }).state;
  assert.equal(at('<h1>Page Not Found</h1>', 'Acme Careers'), 'dead');
  assert.equal(at('<h1>Sorry, the job you are looking for is no longer available.</h1>', 'Acme Careers'), 'dead');
  assert.equal(at('<h1>Support Analyst</h1><p>This position has been filled.</p>'), 'dead', 'closed wording counts beside the job');
  assert.equal(at('<h1>Support Analyst</h1><p>We are no longer accepting applications for this role.</p>'), 'dead');
  assert.equal(at('<h1>SUPPORT ANALYST</h1><p>THIS JOB IS NO LONGER AVAILABLE</p>'), 'dead', 'case does not matter');
  // A live job page whose template carries a hidden "page not found" block, or a script string.
  assert.equal(at('<h1>Support Analyst</h1><p>Apply now</p><div hidden>Page not found</div>'), 'unverified');
  assert.equal(at('<h1>Support Analyst</h1><script>const e = "job not found";</script><p>Apply now</p>'), 'live');
  assert.equal(at('<h1>Support Analyst</h1><p>Our old office no longer exists, we moved downtown</p>'), 'unverified', 'loose wording beside the job is not enough to close it');
});

test('a page that lost its JobPosting markup and title is dead only for readers that list from that markup', () => {
  const job = { url: 'https://careers.acme.com/job/dallas/support-analyst/123456', title: 'Support Analyst' };
  const res = { status: 200, url: job.url, text: page('<h1>Explore careers at Acme</h1>', 'Acme Careers') };
  assert.equal(classifyPosting({ job: { ...job, ats: 'sitemap' }, res }).state, 'dead');
  assert.equal(classifyPosting({ job: { ...job, ats: 'workday' }, res }).state, 'live', 'script-built pages may not name the job; their board reads close removed jobs');
  const expired = page(`<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Support Analyst', validThrough: '2020-01-01' })}</script>`);
  assert.equal(classifyPosting({ job: { ...job, ats: 'sitemap' }, res: { status: 200, url: job.url, text: expired } }).state, 'dead');
});

test('the phrase lists are one place, lowercase, and the job ids come from the URL', () => {
  for (const p of [...CLOSED_PHRASES, ...NOT_FOUND_PHRASES]) assert.equal(p, p.toLowerCase());
  assert.ok(NOT_FOUND_PHRASES.includes('moved, deleted or does not exist'));
  assert.deepEqual(idTokens(UHG_URL).sort(), ['103014420176', '34088']);
  assert.ok(idTokens('https://acme.wd5.myworkdayjobs.com/Careers/job/Plano/Senior-DevOps-Engineer_R0019548-2').includes('r0019548'));
});

test('only public web addresses are fetched', async () => {
  for (const u of ['http://127.0.0.1:4318/', 'http://localhost/job/1', 'http://10.0.0.5/job', 'http://192.168.1.2/x', 'file:///C:/x', 'javascript:alert(1)', 'http://[::1]/', 'https://user:pw@jobs.acme.com/1', 'http://169.254.169.254/latest']) {
    assert.equal(isPublicWebUrl(u), false, u);
  }
  assert.equal(isPublicWebUrl(UHG_URL), true);
  const http = fakeHttp({});
  const v = await checkPosting(http, { url: 'http://127.0.0.1:4318/settings', title: 'x' });
  assert.equal(v.state, 'unverified');
  assert.equal(http.calls.length, 0);
});

test('review cases that must not close a live job', () => {
  const at = (job, url, body) => classifyPosting({ job, res: { status: 200, url, text: body } });
  const gh = { url: 'https://boards.greenhouse.io/acme/jobs/4567890?gh_src=abcd1234', title: 'Support Analyst', ats: 'greenhouse' };
  // A redirect that drops a tracking token from the query keeps the job.
  assert.equal(at(gh, 'https://job-boards.greenhouse.io/acme/jobs/4567890', page('<h1>Support Analyst</h1>')).state, 'live');
  const utm = { url: 'https://jobs.acme.com/jobs/123456?utm_campaign=x20241124', title: 'Support Analyst', ats: 'lever' };
  assert.equal(at(utm, 'https://jobs.acme.com/jobs/123456', page('<h1>Support Analyst</h1>')).state, 'live');
  // A Greenhouse embed on the employer's careers page keeps the id in its query.
  const embed = { url: 'https://boards.greenhouse.io/acme/jobs/4567890', title: 'Support Analyst', ats: 'greenhouse' };
  assert.equal(at(embed, 'https://www.acme.com/careers?gh_jid=4567890', page('<div id="grnhse_app"></div>', 'Careers at Acme')).state, 'live');
  // Agency boilerplate beside the job's markup is not a closure.
  const ld = `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Support Analyst' })}</script>`;
  const job = { url: 'https://jobs.acme.com/job/123456', title: 'Support Analyst', ats: 'sitemap' };
  assert.equal(at(job, job.url, page(`${ld}<h1>Support Analyst</h1><p>We are not accepting applications from agencies.</p><p>We are no longer accepting applications from recruiters.</p>`)).state, 'live');
  // A bot wall that also says "the page you requested" is unverified, not gone.
  assert.equal(at(job, job.url, page('<h1>Access Denied</h1><p>You do not have permission to view the page you requested.</p>', 'Access Denied')).state, 'unverified');
  // Loose closed wording still closes a page without the job's markup.
  assert.equal(at({ ...job, ats: 'lever' }, job.url, page('<h1>Support Analyst</h1><p>We are no longer accepting applications for this role.</p>')).state, 'dead');
});

test('every redirect hop must be a public address, robots.txt included', async () => {
  const { createHttpClient } = await import('../../server/sourcing/http.js');
  const { publicAddressGuard, isPublicAddress } = await import('../../server/sourcing/liveness.js');
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress('93.184.216.34'), true);
  assert.equal(isPublicWebUrl('http://localhost./x'), false);
  // A name that resolves to a private address is refused.
  assert.equal(await publicAddressGuard('https://evil.example.com/x', async () => [{ address: '127.0.0.1', family: 4 }]), false);
  assert.equal(await publicAddressGuard('https://jobs.acme.com/x', async () => [{ address: '93.184.216.34', family: 4 }]), true);
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(url);
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:4318/job/abc' } });
  };
  const client = createHttpClient({ fetchImpl, minIntervalMs: 0, sleep: async () => {} });
  const guard = async (u) => isPublicWebUrl(u);
  const v = await checkPosting(client, { url: 'https://jobs.acme.com/job/123456', title: 'Support Analyst' }, { guard });
  assert.equal(v.state, 'unverified');
  assert.match(v.reason, /not public/);
  assert.ok(!fetched.some((u) => u.includes('127.0.0.1')), 'nothing on this machine was fetched');
});
