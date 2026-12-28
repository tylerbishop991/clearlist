import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { urlProblem, atsOf, challengesIn, classifyPage, keyForLabel, backgroundPost, looksLikeUpload, guardDecision, recordUrl, scrubError, goNoGo, renderResults } from '../../scripts/spike/lib.mjs';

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

test('the job description beside the form is never read as an outcome', () => {
  const posting = 'QA Analyst\nYou will run security code audits.\nAPIs return 429 Too Many Requests and Access Denied errors.\nThank you for your interest in Acme.\nApply for this job';
  assert.equal(classifyPage({ text: posting, formPresent: true }), 'form', 'at load');
  const start = 'https://job-boards.greenhouse.io/acme/jobs/1';
  assert.equal(classifyPage({ text: posting, baseline: posting, formPresent: true, url: start, startUrl: start }), 'form', 'after the fill');
  // What appears after Submit is read: a new line with the form gone or the URL moved.
  assert.equal(classifyPage({ text: 'Thank you for applying!', baseline: posting, url: `${start}/confirmation`, startUrl: start }), 'submitted_page');
  assert.equal(classifyPage({ text: `${posting}\nWe sent a code to your email. Enter the 8-digit code.`, baseline: posting, formPresent: true, url: start, startUrl: start }), 'human_step_email_code');
  // Confirmation text that appears while the form is still up and the URL has not moved is not a submit.
  assert.equal(classifyPage({ text: `${posting}\nThank you for applying!`, baseline: posting, formPresent: true, url: start, startUrl: start }), 'form');
});

test('page classification uses the plan\'s outcome names, one answer each', () => {
  assert.equal(classifyPage({ text: 'Thank you for applying to Acme!' }), 'submitted_page');
  assert.equal(classifyPage({ text: 'Done', url: 'https://x/jobs/1/confirmation', startUrl: 'https://x/jobs/1' }), 'submitted_page');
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
  assert.equal(keyForLabel('How did you hear about us? (LinkedIn, referral)'), null);
  assert.equal(keyForLabel('Name of emergency contact'), null);
  assert.equal(keyForLabel('Email me about future openings'), null);
});

test('background posts are kept by host and path only; uploads are spotted after a file is chosen', () => {
  assert.equal(backgroundPost({ method: 'GET', url: 'https://x/a' }), null);
  const p = backgroundPost({ method: 'POST', url: 'https://boards-api.greenhouse.io/v1/upload?email=me%40x.com', resourceType: 'fetch' });
  assert.deepEqual(p, { method: 'POST', host: 'boards-api.greenhouse.io', path: '/v1/upload', type: 'fetch' });
  assert.ok(looksLikeUpload(p, { sawFileChosen: true }));
  assert.ok(!looksLikeUpload(p, { sawFileChosen: false }));
  assert.ok(!looksLikeUpload(backgroundPost({ method: 'POST', url: 'https://x/analytics' }), { sawFileChosen: true }));
});

test('the guard never lets the browser reach Clearlist, by any name', () => {
  for (const url of ['http://127.0.0.1:4318/api/action', 'http://localhost:4318/', 'http://x.localhost:4318/', 'http://localhost.:4318/', 'http://[::1]:4318/', 'http://0.0.0.0:4318/']) {
    for (const phase of ['filling', 'armed', 'human']) assert.equal(guardDecision({ phase, url, method: 'GET' }), 'abort', `${phase} ${url}`);
  }
  assert.equal(guardDecision({ url: 'not a url' }), 'abort');
});

test('the guard: no form submit while filling, nothing sent once armed, all allowed for the user', () => {
  // Filling: a form POST navigation (a page submitting itself on a change) is stopped; the
  // résumé upload (fetch/XHR) goes through so it can be observed.
  assert.equal(guardDecision({ phase: 'filling', url: 'https://x/apply', method: 'POST', resourceType: 'document' }), 'abort');
  assert.equal(guardDecision({ phase: 'filling', url: 'https://x/upload', method: 'POST', resourceType: 'fetch' }), 'continue');
  assert.equal(guardDecision({ phase: 'filling', url: 'https://x/page', method: 'GET', resourceType: 'document' }), 'continue');
  assert.equal(guardDecision({ phase: 'armed', url: 'https://x/applications', method: 'POST', resourceType: 'fetch' }), 'abort');
  assert.equal(guardDecision({ phase: 'armed', url: 'https://x/applications', method: 'put' }), 'abort');
  assert.equal(guardDecision({ phase: 'armed', url: 'https://x/page', method: 'GET' }), 'continue');
  assert.equal(guardDecision({ phase: 'human', url: 'https://x/apply', method: 'POST', resourceType: 'document' }), 'continue');
});

test('records keep no query strings', () => {
  assert.equal(recordUrl('https://jobs.lever.co/acme/1/apply?utm_source=x&email=me#top'), 'https://jobs.lever.co/acme/1/apply');
  assert.equal(recordUrl('https://acme.com/careers?gh_jid=42&utm=x'), 'https://acme.com/careers?gh_jid=42');
  assert.equal(scrubError('net::ERR_FAILED at https://x/a?token=abc\n  stack'), 'net::ERR_FAILED at https://x/a?…');
});

test('decision 5 go/no-go numbers', () => {
  const fill = (ok, extra = {}) => ({ mode: 'fill', ats: 'greenhouse', reachedSubmit: ok, challengeDuringFill: !ok, ...extra });
  const hand = (email, extra = {}) => ({ mode: 'hand-submit', ats: 'lever', outcome: 'submitted_page', submitted: true, confirmationEmail: email, ...extra });
  // A script error is not counted against the site; a hand-submit that never went out expects no email.
  assert.equal(goNoGo([fill(true), { mode: 'fill', outcome: 'error', reachedSubmit: false }, hand(true)]).verdict, 'go');
  assert.equal(goNoGo([fill(true), { mode: 'fill', outcome: 'error', reachedSubmit: false }, hand(true)]).errors, 1);
  assert.equal(goNoGo([fill(true), hand(false, { submitted: false, outcome: 'form' }), hand(true)]).verdict, 'go');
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
    assert.ok(!/head[l]ess: *true/.test(src), `${f} is headed only`);
  }
});

// End to end against a local fixture form on 127.0.0.1. It opens a visible Chrome window, so it
// runs only when asked: SPIKE_E2E=1 node --test test/spike/spike.test.js
test('fixture run: fills, uploads on choose, stops before Submit, sends nothing else', { skip: process.env.SPIKE_E2E !== '1' && 'set SPIKE_E2E=1 (opens a visible browser)' }, async () => {
  const { run } = await import('../../scripts/spike/apply-spike.mjs');
  const hits = [];
  const pages = { '/form': fs.readFileSync(path.join(here, 'fixtures', 'form.html')), '/autosubmit': fs.readFileSync(path.join(here, 'fixtures', 'autosubmit.html')) };
  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && pages[req.url]) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(pages[req.url]); }
    res.writeHead(req.method === 'POST' ? 204 : 404);
    return res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-spike-'));
  try {
    const resumePath = path.join(dir, 'resume.pdf');
    fs.writeFileSync(resumePath, '%PDF-1.4 fixture\n');
    const url = `http://127.0.0.1:${server.address().port}/form`;
    const results = await run({ postings: [{ url, mode: 'fill' }, { url: url.replace('/form', '/autosubmit'), mode: 'hand-submit' }], profile: { firstName: 'Test', lastName: 'Person', email: 'test@example.com', phone: '555-0100', linkedin: 'https://example.com/in/test', resumePath }, outDir: path.join(dir, 'out'), interactive: false, channel: process.env.SPIKE_CHANNEL || 'chrome', log: () => {} });
    const r = results[0];
    assert.equal(r.outcome, 'stopped_before_submit', JSON.stringify(r, null, 2));
    assert.equal(r.reachedSubmit, true);
    assert.equal(r.uploadOnChoose, true);
    assert.deepEqual(r.filled.map((f) => f.key).sort(), ['email', 'firstName', 'lastName', 'linkedin', 'phone', 'resume']);
    assert.deepEqual(r.sensitiveSkipped, ['Social Security Number']);
    assert.ok(r.leftForYou.some((l) => /Why do you want/.test(l)), 'the essay is left for the user');
    assert.ok(hits.includes('POST /upload/resume'), hits.join(', '));
    assert.ok(!hits.some((h) => h.startsWith('POST /submit')), 'nothing was submitted, even by the form that submits itself on a file choice');
    const auto = results[1];
    assert.ok(auto.blocked.some((b) => b.method === 'POST' && b.path === '/submit' && b.phase === 'filling'), JSON.stringify(auto.blocked));
    assert.equal(auto.submitted, false, 'the guard stopped it, so it was not submitted');
    assert.ok(r.screenshots.length >= 2);
    for (const s of r.screenshots) assert.ok(fs.existsSync(path.join(dir, 'out', '01-' + new URL(url).host.replace(/[^a-z0-9.-]+/gi, '_'), s)), s);
    const md = fs.readFileSync(path.join(dir, 'out', 'results.md'), 'utf8');
    assert.match(md, /\| 1 \| fixture \| embedded \| fill \| none \| no \| yes \|/);
    assert.match(md, /\| 2 \| fixture \| embedded \| hand-submit \|/);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
