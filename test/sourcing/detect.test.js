import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFromUrl, detectFromHtml } from '../../server/sourcing/ats/detect.js';
import { fixture } from './helpers.js';

test('board keys from common ATS URLs', () => {
  const cases = [
    ['https://boards.greenhouse.io/island/jobs/123', 'greenhouse', 'island'],
    ['https://job-boards.greenhouse.io/island', 'greenhouse', 'island'],
    ['https://boards.greenhouse.io/embed/job_board?for=acme', 'greenhouse', 'acme'],
    ['https://boards-api.greenhouse.io/v1/boards/acme/jobs', 'greenhouse', 'acme'],
    ['https://jobs.lever.co/matchgroup/abc-123', 'lever', 'matchgroup'],
    ['https://jobs.ashbyhq.com/linear', 'ashby', 'linear'],
    ['https://copart.wd12.myworkdayjobs.com/Copart', 'workday', 'copart|wd12|Copart'],
    ['https://alkami.wd12.myworkdayjobs.com/en-US/Alkami/job/Plano/QA_JR1', 'workday', 'alkami|wd12|Alkami'],
    ['https://x.wd1.myworkdayjobs.com/wday/cxs/x/Ext/jobs', 'workday', 'x|wd1|Ext'],
    ['https://careers.smartrecruiters.com/Acme1', 'smartrecruiters', 'Acme1'],
    ['https://careers-acme.icims.com/jobs/search', 'icims', 'careers-acme'],
  ];
  for (const [url, ats, key] of cases) {
    const d = detectFromUrl(url);
    assert.equal(d?.ats, ats, url);
    assert.equal(d?.boardKey, key, url);
  }
});

test('supported flag and non-ATS URLs', () => {
  assert.equal(detectFromUrl('https://jobs.lever.co/x').supported, true);
  assert.equal(detectFromUrl('https://careers-x.icims.com/').supported, false);
  assert.equal(detectFromUrl('https://www.example.com/careers'), null);
  assert.equal(detectFromUrl('not a url'), null);
});

test('asset paths are not board keys', () => {
  assert.equal(detectFromUrl('https://jobs.jobvite.com/__assets__/x.js').boardKey, null);
  assert.equal(detectFromUrl('https://boards.greenhouse.io/embed/job_board/js').boardKey, null);
});

test('careers page HTML: supported Workday board ranks first, junk dropped', () => {
  const found = detectFromHtml(fixture('html/careers.html'), 'https://www.example.com/careers');
  assert.equal(found[0].ats, 'workday');
  assert.equal(found[0].boardKey, 'examplecorp|wd5|External');
  assert.equal(found[0].hits, 2);
  assert.ok(!found.some((d) => d.ats === 'jobvite'), 'jobvite asset URL has no board key and is dropped');
});

test('shared CDN and infrastructure hosts are not boards', () => {
  assert.equal(detectFromUrl('https://rmkcdn.successfactors.com/abc/logo.png'), null);
  assert.equal(detectFromUrl('https://performancemanager4.successfactors.com/sf/start'), null);
  assert.equal(detectFromUrl('https://career4.successfactors.com/career?company=CMC&site=x').boardKey, 'CMC');
  assert.equal(detectFromUrl('https://www.icims.com/').boardKey, null);
  assert.equal(detectFromUrl('https://vs-errors.eightfold.ai/x').boardKey, null);
});
