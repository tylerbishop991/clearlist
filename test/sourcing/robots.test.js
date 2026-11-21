import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobots, checkRobots } from '../../server/sourcing/robots.js';

const UA = 'ResumeCopilotJobSourcing/0.1 (test)';

test('star group: disallow prefix blocks, other paths allowed', () => {
  const r = parseRobots('User-agent: *\nDisallow: /api/\nDisallow: /b/\n');
  assert.equal(checkRobots(r, UA, '/api/non-user-graphql').allowed, false);
  assert.equal(checkRobots(r, UA, '/examplecorp').allowed, true);
});

test('specific user-agent group beats the star group (SmartRecruiters pattern)', () => {
  const r = parseRobots('User-agent: LinkedInBot\nAllow: /v1/companies/\nUser-agent: *\nDisallow: /\n');
  assert.equal(checkRobots(r, UA, '/v1/companies/acme/postings').allowed, false);
  assert.equal(checkRobots(r, 'LinkedInBot/1.0', '/v1/companies/acme/postings').allowed, true);
});

test('longest match wins and Allow wins ties', () => {
  const r = parseRobots('User-agent: *\nDisallow: /careers\nAllow: /careers/jobs\nDisallow: /x\nAllow: /x\n');
  assert.equal(checkRobots(r, UA, '/careers/about').allowed, false);
  assert.equal(checkRobots(r, UA, '/careers/jobs/123').allowed, true);
  assert.equal(checkRobots(r, UA, '/x').allowed, true);
});

test('wildcards and end anchors', () => {
  const r = parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /search*q=\n');
  assert.equal(checkRobots(r, UA, '/files/a.pdf').allowed, false);
  assert.equal(checkRobots(r, UA, '/files/a.pdf?x=1').allowed, true);
  assert.equal(checkRobots(r, UA, '/search?q=qa').allowed, false);
});

test('empty Disallow allows everything; comments ignored; crawl-delay read', () => {
  const r = parseRobots('# hi\nUser-agent: *\nDisallow:\nCrawl-delay: 2 # seconds\n');
  const v = checkRobots(r, UA, '/anything');
  assert.equal(v.allowed, true);
  assert.equal(v.crawlDelay, 2);
});

test('consecutive user-agent lines share one group', () => {
  const r = parseRobots('User-agent: foo\nUser-agent: *\nDisallow: /private\n');
  assert.equal(checkRobots(r, UA, '/private/1').allowed, false);
});
