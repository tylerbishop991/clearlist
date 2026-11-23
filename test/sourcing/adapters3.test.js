import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as breezy from '../../server/sourcing/ats/breezy.js';
import * as workable from '../../server/sourcing/ats/workable.js';
import * as rippling from '../../server/sourcing/ats/rippling.js';
import { getAdapter, SUPPORTED_ATS, detectFromUrl } from '../../server/sourcing/ats/index.js';
import { fixture, jsonFixture, fakeHttp } from './helpers.js';

test('the new readers are registered and supported', () => {
  for (const ats of ['breezy', 'workable', 'rippling']) {
    assert.ok(getAdapter(ats), ats);
    assert.ok(SUPPORTED_ATS.has(ats), ats);
  }
});

test('breezy: one feed; target postings get their page read for a description; foreign remote is not US remote', async () => {
  const posting = 'https://acme.breezy.hr/p/aa11-it-support-analyst';
  const http = fakeHttp({ [breezy.feedUrl('acme')]: jsonFixture('ats/breezy.json'), [posting]: fixture('ats/breezy-posting.html') });
  const { jobs, total, complete } = await breezy.fetchJobs('acme', { http, company: 'Acme' });
  assert.deepEqual([total, complete], [3, true]);
  const it = jobs.find((j) => j.externalId === 'aa11');
  assert.deepEqual([it.title, it.location, it.locClass, it.roleFamily != null, it.url], ['IT Support Analyst', 'Dallas, TX', 'dfw', true, posting]);
  assert.match(it.description, /help desk support/);
  assert.ok(!http.calls.some((c) => c.url.includes('bb22')), 'no page read for a marketing manager');
  const mk = jobs.find((j) => j.externalId === 'bb22');
  assert.deepEqual([mk.isRemote, mk.location], [true, 'Remote']);
  const ca = jobs.find((j) => j.externalId === 'cc33');
  assert.deepEqual([ca.location, ca.locClass], ['Mississauga, Canada', 'remote_other'], 'a remote Canadian posting is not US remote');
});

test('breezy and workable: a reply that is not a job list is an error, never an empty board', async () => {
  await assert.rejects(breezy.fetchJobs('acme', { http: fakeHttp({ [breezy.feedUrl('acme')]: { error: 'not found' } }), company: 'Acme' }), /returned no job list/);
  await assert.rejects(workable.fetchJobs('acme', { http: fakeHttp({ [workable.feedUrl('acme')]: { name: 'Acme' } }), company: 'Acme' }), /returned no job list/);
});

test('workable: a posting listed once per location is one job with every place; US and foreign places, a complete read', async () => {
  const http = fakeHttp({ [workable.feedUrl('acme')]: jsonFixture('ats/workable.json') });
  const { jobs, total, complete } = await workable.fetchJobs('acme', { http, company: 'Acme' });
  assert.deepEqual([total, complete], [4, true], '5 entries, 4 postings');
  const qa = jobs.find((j) => j.externalId === 'ABC123');
  assert.deepEqual([qa.location, qa.locClass, qa.url], ['Plano, Texas', 'dfw', 'https://apply.workable.com/j/ABC123']);
  assert.match(qa.description, /manual testing/);
  const multi = jobs.filter((j) => j.externalId === 'MULTI1');
  assert.equal(multi.length, 1);
  assert.deepEqual([multi[0].location, multi[0].locClass], ['Dallas, Texas; Los Angeles, California', 'dfw']);
  assert.equal(jobs.find((j) => j.externalId === 'DEF456').locClass, 'non_us');
  assert.equal(jobs.find((j) => j.externalId === 'GR1').locClass, 'remote_other', 'remote from Greece is not US remote');
});

test('rippling: every page of the job-posts query, descriptions from posting pages, foreign remote, and when a read is partial', async () => {
  const pages = {
    [rippling.pageUrl('acme', 0)]: fixture('ats/rippling-p0.html'),
    [rippling.pageUrl('acme', 1)]: fixture('ats/rippling-p1.html'),
    'https://ats.rippling.com/acme/jobs/r1': fixture('ats/rippling-post.html'),
  };
  const { jobs, total, complete } = await rippling.fetchJobs('acme', { http: fakeHttp(pages), company: 'Acme' });
  assert.deepEqual([total, complete, jobs.length], [3, true, 3]);
  assert.deepEqual(jobs.map((j) => [j.externalId, j.location, j.locClass, j.isRemote]), [
    ['r1', 'Dallas, TX', 'dfw', false], ['r2', 'Remote (US)', 'remote_us', true], ['r3', 'United Arab Emirates', 'remote_other', true],
  ]);
  const r1 = jobs[0];
  assert.match(r1.description, /3\+ years of SQL troubleshooting/);
  assert.equal(r1.postedAt.slice(0, 10), '2026-11-17');
  // A later page without data, or a page cap, makes the read partial.
  const short = await rippling.fetchJobs('acme', { http: fakeHttp({ ...pages, [rippling.pageUrl('acme', 1)]: '<html>maintenance</html>' }), company: 'Acme' });
  assert.deepEqual([short.jobs.length, short.complete], [1, false]);
  const capped = await rippling.fetchJobs('acme', { http: fakeHttp(pages), company: 'Acme', maxPages: 1 });
  assert.equal(capped.complete, false);
  // The other queries on the page (locations, departments) are never taken for postings.
  await assert.rejects(rippling.fetchJobs('acme', { http: fakeHttp({ [rippling.pageUrl('acme', 0)]: fixture('ats/rippling-noposts.html') }), company: 'Acme' }), /no job list on the Rippling board/);
});

test('detection: real link shapes give one key per board; vendor hosts and locales are not boards', () => {
  const d = (u) => { const r = detectFromUrl(u); return r && [r.ats, r.boardKey]; };
  assert.deepEqual(d('https://apply.workable.com/goliathgroup/'), ['workable', 'goliathgroup']);
  assert.deepEqual(d('https://apply.workable.com/Shippo/'), ['workable', 'shippo'], 'one key whatever the case');
  assert.deepEqual(d('https://apply.workable.com/j/ABC123'), ['workable', null]);
  assert.deepEqual(d('https://ats.rippling.com/es-419/netwrix-corporation/jobs'), ['rippling', 'netwrix-corporation']);
  assert.deepEqual(d('https://ats.rippling.com/hp/jobs'), ['rippling', 'hp'], 'a two-letter board is not a locale');
  assert.deepEqual(d('https://ats.us1.rippling.com/acme/jobs'), ['rippling', 'acme']);
  assert.deepEqual(d('https://applied-systems.breezy.hr/'), ['breezy', 'applied-systems']);
  assert.deepEqual(d('https://gallery-furniture.breezy.hr/'), ['breezy', 'gallery-furniture']);
  for (const u of ['https://gallery-cdn.breezy.hr/x.png', 'https://assets-cdn.breezy.hr/x.png', 'https://help.breezy.hr/']) assert.equal(d(u), null, u);
});
