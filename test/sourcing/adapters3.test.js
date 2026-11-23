import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as breezy from '../../server/sourcing/ats/breezy.js';
import * as workable from '../../server/sourcing/ats/workable.js';
import * as rippling from '../../server/sourcing/ats/rippling.js';
import { getAdapter, SUPPORTED_ATS } from '../../server/sourcing/ats/index.js';
import { fixture, jsonFixture, fakeHttp } from './helpers.js';

test('the new readers are registered and supported', () => {
  for (const ats of ['breezy', 'workable', 'rippling']) {
    assert.ok(getAdapter(ats), ats);
    assert.ok(SUPPORTED_ATS.has(ats), ats);
  }
});

test('breezy: one feed, places and remote read, title rules applied, a complete read', async () => {
  const http = fakeHttp({ [breezy.feedUrl('acme')]: jsonFixture('ats/breezy.json') });
  const { jobs, total, complete } = await breezy.fetchJobs('acme', { http, company: 'Acme' });
  assert.deepEqual([total, complete], [2, true]);
  const it = jobs.find((j) => j.externalId === 'aa11');
  assert.deepEqual([it.title, it.location, it.locClass, it.roleFamily != null, it.postedAt, it.url], ['IT Support Analyst', 'Dallas, TX', 'dfw', true, '2026-11-10T12:00:00.000Z', 'https://acme.breezy.hr/p/aa11-it-support-analyst']);
  const mk = jobs.find((j) => j.externalId === 'bb22');
  assert.equal(mk.isRemote, true);
  assert.equal(mk.roleFamily, null, 'a marketing manager is not a target role');
});

test('workable: the widget feed with details, US and foreign places, a complete read', async () => {
  const http = fakeHttp({ [workable.feedUrl('acme')]: jsonFixture('ats/workable.json') });
  const { jobs, total, complete } = await workable.fetchJobs('acme', { http, company: 'Acme' });
  assert.deepEqual([total, complete], [2, true]);
  const qa = jobs.find((j) => j.externalId === 'ABC123');
  assert.deepEqual([qa.location, qa.locClass, qa.url], ['Plano, Texas', 'dfw', 'https://apply.workable.com/j/ABC123']);
  assert.match(qa.description, /manual testing/);
  assert.equal(jobs.find((j) => j.externalId === 'DEF456').locClass, 'non_us');
});

test('rippling: reads every page of a board from its embedded data; a page without data stops the read as partial', async () => {
  const pages = { [rippling.pageUrl('acme', 0)]: fixture('ats/rippling-p0.html'), [rippling.pageUrl('acme', 1)]: fixture('ats/rippling-p1.html') };
  const { jobs, total, complete } = await rippling.fetchJobs('acme', { http: fakeHttp(pages), company: 'Acme' });
  assert.deepEqual([total, complete, jobs.length], [2, true, 2]);
  assert.deepEqual(jobs.map((j) => [j.externalId, j.location, j.locClass, j.isRemote]), [['r1', 'Dallas, TX', 'dfw', false], ['r2', 'Remote (US)', 'remote_us', true]]);
  const short = await rippling.fetchJobs('acme', { http: fakeHttp({ [rippling.pageUrl('acme', 0)]: pages[rippling.pageUrl('acme', 0)], [rippling.pageUrl('acme', 1)]: '<html>maintenance</html>' }), company: 'Acme' });
  assert.deepEqual([short.jobs.length, short.complete], [1, false]);
  await assert.rejects(rippling.fetchJobs('acme', { http: fakeHttp({ [rippling.pageUrl('acme', 0)]: '<html></html>' }), company: 'Acme' }), /no job list on the Rippling board/);
});
