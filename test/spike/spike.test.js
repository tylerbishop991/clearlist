import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { urlProblem, atsOf, challengesIn, classifyPage, keyForLabel, backgroundPost, looksLikeUpload, guardDecision, goNoGo, renderResults } from '../../scripts/spike/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeDir = path.join(here, '..', '..', 'scripts', 'spike');

test('real sites need --watching; LinkedIn and Indeed never; only http(s)', () => {
  assert.equal(urlProblem('http://127.0.0.1:5555/form'), null);
  assert.match(urlProblem('https://job-boards.greenhouse.io/acme/jobs/1'), /--watching/);
  assert.equal(urlProblem('https://job-boards.greenhouse.io/acme/jobs/1', { watching: true }), null);
  assert.match(urlProblem('http://jobs.lever.co/acme/1', { watching: true }), /https only/);
  assert.match(urlProblem('https://www.linkedin.com/jobs/view/1', { watching: true }), /never automated/);
  assert.match(urlProblem('https://www.indeed.com/viewjob?jk=1', { watching: true }), /never automated/);
  assert.match(urlProblem('file:///c:/x.html'), /only http/);
  assert.match(urlProblem('nope'), /not a URL/);
});

test('ATS and vendor-hosted versus embedded boards', () => {
  assert.deepEqual(atsOf('https://job-boards.greenhouse.io/acme/jobs/1'), { ats: 'greenhouse', hosted: true });
  assert.deepEqual(atsOf('https://boards.greenhouse.io/acme/jobs/1'), { ats: 'greenhouse', hosted: true });
  assert.deepEqual(atsOf('https://careers.acme.com/jobs?gh_jid=123'), { ats: 'greenhouse', hosted: false });
  assert.deepEqual(atsOf('https://jobs.lever.co/acme/abc/apply'), { ats: 'lever', hosted: true });
  assert.deepEqual(atsOf('https://jobs.ashbyhq.com/acme/abc/application'), { ats: 'ashby', hosted: true });
  assert.deepEqual(atsOf('https://acme.com/careers?ashby_jid=x'), { ats: 'ashby', hosted: false });
  assert.deepEqual(atsOf('http://127.0.0.1:9/form'), { ats: 'fixture', hosted: false });
});

test('challenge widgets are recognised by the URLs a page loads', () => {
  assert.deepEqual(challengesIn(['https://www.google.com/recaptcha/api.js?render=x', 'https://js.hcaptcha.com/1/api.js', 'https://example.com/app.js']), ['hcaptcha', 'recaptcha']);
  assert.deepEqual(challengesIn(['https://challenges.cloudflare.com/turnstile/v0/api.js', 'https://geo.captcha-delivery.com/c']), ['datadome', 'turnstile']);
  assert.deepEqual(challengesIn([]), []);
});

test('page classification uses the plan\'s outcome names, one answer each', () => {
  assert.equal(classifyPage({ text: 'Thank you for applying to Acme!' }), 'submitted_page');
  assert.equal(classifyPage({ text: 'Done', url: 'https://x/jobs/1/confirmation' }), 'submitted_page');
  assert.equal(classifyPage({ text: 'We sent a code to your email. Enter the 8-digit code.' }), 'human_step_email_code');
  assert.equal(classifyPage({ text: 'Please verify you are human' }), 'human_step_captcha');
  assert.equal(classifyPage({ text: 'Apply', challengeVisible: true }), 'human_step_captcha');
  assert.equal(classifyPage({ text: 'Apply', invalid: 2 }), 'rejected_validation');
  assert.equal(classifyPage({ text: 'Access denied' }), 'blocked');
  assert.equal(classifyPage({ text: 'x', status: 429 }), 'blocked');
  assert.equal(classifyPage({ text: 'Apply for this job' }), 'form');
});

test('labels map to profile keys; sensitive labels never fill', () => {
  assert.equal(keyForLabel('First Name *'), 'firstName');
  assert.equal(keyForLabel('Legal last name'), 'lastName');
  assert.equal(keyForLabel('Email'), 'email');
  assert.equal(keyForLabel('Phone number'), 'phone');
  assert.equal(keyForLabel('LinkedIn Profile'), 'linkedin');
  assert.equal(keyForLabel('Name'), 'fullName');
  assert.equal(keyForLabel('Name of your previous employer'), null);
  assert.equal(keyForLabel('Social Security Number'), null);
  assert.equal(keyForLabel('Date of birth'), null);
  assert.equal(keyForLabel('Why do you want to work here?'), null);
});

test('background posts are kept by host and path only; uploads are spotted after a file is chosen', () => {
  assert.equal(backgroundPost({ method: 'GET', url: 'https://x/a' }), null);
  const p = backgroundPost({ method: 'POST', url: 'https://boards-api.greenhouse.io/v1/upload?email=me%40x.com', resourceType: 'fetch' });
  assert.deepEqual(p, { method: 'POST', host: 'boards-api.greenhouse.io', path: '/v1/upload', type: 'fetch' });
  assert.ok(looksLikeUpload(p, { sawFileChosen: true }));
  assert.ok(!looksLikeUpload(p, { sawFileChosen: false }));
  assert.ok(!looksLikeUpload(backgroundPost({ method: 'POST', url: 'https://x/analytics' }), { sawFileChosen: true }));
});

test('the guard never lets the browser reach Clearlist and, once armed, blocks anything that could send', () => {
  assert.equal(guardDecision({ url: 'http://127.0.0.1:4318/api/action', method: 'GET' }), 'abort');
  assert.equal(guardDecision({ url: 'http://localhost:4318/', method: 'GET' }), 'abort');
  assert.equal(guardDecision({ url: 'https://x/upload', method: 'POST' }), 'continue', 'during the fill');
  assert.equal(guardDecision({ armed: true, url: 'https://x/applications', method: 'POST' }), 'abort');
  assert.equal(guardDecision({ armed: true, url: 'https://x/applications', method: 'put' }), 'abort');
  assert.equal(guardDecision({ armed: true, url: 'https://x/page', method: 'GET' }), 'continue');
  assert.equal(guardDecision({ url: 'not a url' }), 'abort');
});

test('decision 5 go/no-go numbers', () => {
  const fill = (ok, extra = {}) => ({ mode: 'fill', ats: 'greenhouse', reachedSubmit: ok, challengeDuringFill: !ok, ...extra });
  const hand = (email, extra = {}) => ({ mode: 'hand-submit', ats: 'lever', outcome: 'submitted_page', confirmationEmail: email, ...extra });
  assert.equal(goNoGo([fill(true), fill(true), fill(false), hand(true)]).verdict, 'go');
  assert.equal(goNoGo([fill(true), fill(true), hand(null)]).verdict, 'go, pending confirmation emails');
  assert.equal(goNoGo([fill(true), fill(false), fill(false), hand(true)]).verdict, 'partial');
  assert.equal(goNoGo([fill(true), hand(true, { ats: 'greenhouse', emailCodePrompt: true }), hand(true, { ats: 'greenhouse', outcome: 'human_step_email_code' })]).verdict, 'partial', 'emailed codes on most Greenhouse submits');
  assert.equal(goNoGo([fill(true), fill(true), hand(false)]).verdict, 'no-go', 'a missing confirmation');
  assert.equal(goNoGo([fill(false), fill(false), fill(false), fill(false), fill(false), fill(true)]).verdict, 'no-go', 'under 20%');
  assert.equal(goNoGo([]).verdict, 'no data');
  const md = renderResults([fill(true, { widgetsOnLoad: ['recaptcha'], hosted: true, uploadOnChoose: true, backgroundPosts: [{}], outcome: 'stopped_before_submit' })], { date: '2026-12-03' });
  assert.match(md, /Verdict \(decision 5\): go, pending confirmation emails/);
  assert.match(md, /\| 1 \| greenhouse \| vendor-hosted \| fill \| recaptcha \| no \| yes \| 1 \| stopped_before_submit \|/);
});

test('the spike code never clicks, presses keys or submits a form', () => {
  for (const f of ['apply-spike.mjs', 'lib.mjs']) {
    const src = fs.readFileSync(path.join(spikeDir, f), 'utf8');
    for (const banned of [/\.click\(/, /\.dblclick\(/, /\.press\(/, /\.tap\(/, /keyboard\./, /mouse\./, /requestSubmit/, /\.submit\(/, /dispatchEvent/]) {
      assert.ok(!banned.test(src), `${f} must not contain ${banned}`);
    }
    assert.ok(!/headless:\s*true/.test(src), `${f} is headed only`);
  }
});

// End to end against a local fixture form on 127.0.0.1. It opens a visible Chrome window, so it
// runs only when asked: SPIKE_E2E=1 node --test test/spike/spike.test.js
test('fixture run: fills, uploads on choose, stops before Submit, sends nothing else', { skip: process.env.SPIKE_E2E !== '1' && 'set SPIKE_E2E=1 (opens a visible browser)' }, async () => {
  const { run } = await import('../../scripts/spike/apply-spike.mjs');
  const hits = [];
  const form = fs.readFileSync(path.join(here, 'fixtures', 'form.html'));
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/form') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(form); }
    res.writeHead(req.method === 'POST' ? 204 : 404);
    return res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-spike-'));
  try {
    const resumePath = path.join(dir, 'resume.pdf');
    fs.writeFileSync(resumePath, '%PDF-1.4 fixture\n');
    const url = `http://127.0.0.1:${server.address().port}/form`;
    const results = await run({ postings: [{ url, mode: 'fill' }], profile: { firstName: 'Test', lastName: 'Person', email: 'test@example.com', phone: '555-0100', linkedin: 'https://example.com/in/test', resumePath }, outDir: path.join(dir, 'out'), interactive: false, channel: process.env.SPIKE_CHANNEL || 'chrome', log: () => {} });
    const r = results[0];
    assert.equal(r.outcome, 'stopped_before_submit', JSON.stringify(r, null, 2));
    assert.equal(r.reachedSubmit, true);
    assert.equal(r.uploadOnChoose, true);
    assert.deepEqual(r.filled.map((f) => f.key).sort(), ['email', 'firstName', 'lastName', 'linkedin', 'phone', 'resume']);
    assert.deepEqual(r.sensitiveSkipped, ['Social Security Number']);
    assert.ok(r.leftForYou.some((l) => /Why do you want/.test(l)), 'the essay is left for Tyler');
    assert.ok(hits.includes('POST /upload/resume'), hits.join(', '));
    assert.ok(!hits.some((h) => h.startsWith('POST /submit')), 'nothing was submitted');
    assert.ok(r.screenshots.length >= 2);
    for (const s of r.screenshots) assert.ok(fs.existsSync(path.join(dir, 'out', '01-' + new URL(url).host.replace(/[^a-z0-9.-]+/gi, '_'), s)), s);
    const md = fs.readFileSync(path.join(dir, 'out', 'results.md'), 'utf8');
    assert.match(md, /\| 1 \| fixture \| embedded \| fill \| none \| no \| yes \|/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
