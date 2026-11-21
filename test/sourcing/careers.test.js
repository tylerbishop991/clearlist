import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverBoards, extractAnchors, rankCareerLinks } from '../../server/sourcing/careers.js';
import { RobotsDisallowedError } from '../../server/sourcing/http.js';
import { fixture, fakeHttp } from './helpers.js';

test('anchors: resolves relative links, skips mailto and social links', () => {
  const a = extractAnchors(fixture('html/homepage.html'), 'https://www.example.com/');
  const urls = a.map((x) => x.url);
  assert.ok(urls.includes('https://www.example.com/company/careers'));
  assert.ok(!urls.some((u) => /linkedin|mailto/.test(u)));
});

test('ranking prefers the "Careers" link', () => {
  const ranked = rankCareerLinks(extractAnchors(fixture('html/homepage.html'), 'https://www.example.com/'), 'example.com');
  assert.equal(ranked[0].url, 'https://www.example.com/company/careers');
  assert.ok(!ranked.some((r) => r.url.endsWith('/investors')));
});

test('homepage -> careers page -> Workday board', async () => {
  const http = fakeHttp({
    'https://example.com/': { finalUrl: 'https://www.example.com/', text: fixture('html/homepage.html') },
    'https://www.example.com/company/careers': fixture('html/careers.html'),
  });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'found');
  assert.equal(r.boards[0].ats, 'workday');
  assert.equal(r.boards[0].boardKey, 'examplecorp|wd5|External');
  assert.equal(r.visited.length, 2, 'stops as soon as a supported board is found');
});

test('seed careersUrl is tried first', async () => {
  const http = fakeHttp({ 'https://jobs.example.com/': fixture('html/careers.html'), 'https://example.com/': '<html></html>' });
  const r = await discoverBoards({ domain: 'example.com', careersUrl: 'https://jobs.example.com/' }, { http });
  assert.equal(r.status, 'found');
  assert.equal(http.calls[0].url, 'https://jobs.example.com/');
});

test('Jobvite board slug is found from a careers link', async () => {
  const http = fakeHttp({ 'https://example.com/': '<a href="/careers">Careers</a>', 'https://example.com/careers': fixture('html/careers-jobvite.html') });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'found');
  assert.equal(r.boards[0].ats, 'jobvite');
  assert.equal(r.boards[0].boardKey, 'examplecorp');
});

test('robots-blocked ATS is reported, and the careers site sitemap is proposed instead', async () => {
  const http = fakeHttp({
    'https://example.com/': '<a href="/careers">Careers</a>',
    'https://example.com/careers': { finalUrl: 'https://careers.example.com/', text: '<a href="https://careers-examplecorp.icims.com/jobs/search">Search jobs</a>' },
  });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'sitemap_fallback');
  assert.deepEqual(r.boards.map((b) => `${b.ats}:${b.boardKey}:${b.supported}`), ['sitemap:https://careers.example.com:true', 'icims:careers-examplecorp:false']);
});

test('Eightfold board key carries the employer domain', async () => {
  const http = fakeHttp({ 'https://example.com/': '<a href="https://examplecorp.eightfold.ai/careers">Careers</a>' });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.boards[0].boardKey, 'examplecorp|example.com');
});

test('falls back to conventional URLs, and reports blocked when robots forbids everything', async () => {
  const blocked = new RobotsDisallowedError('x');
  const http = fakeHttp({
    'https://example.com/': blocked,
    'https://example.com/careers': blocked,
    'https://careers.example.com/': blocked,
    'https://jobs.example.com/': blocked,
  });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'blocked');
  assert.deepEqual(r.visited.map((v) => v.via), ['homepage', 'guess', 'guess', 'guess']);
});

test('homepage with no ATS link falls back to the main site sitemap', async () => {
  const http = fakeHttp({ 'https://example.com/': '<p>hello</p>' });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'sitemap_fallback');
  assert.equal(r.boards[0].boardKey, 'https://example.com');
});

test('pages on other domains are never used as a sitemap fallback', async () => {
  const http = fakeHttp({ 'https://example.com/': { finalUrl: 'https://archive.org/web/', text: '<p>moved</p>' } });
  const r = await discoverBoards({ domain: 'example.com' }, { http });
  assert.equal(r.status, 'not_found');
});
