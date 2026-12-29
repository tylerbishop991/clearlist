import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { loadSettings } from '../../server/config.js';
import { buildDocx } from '../../server/tune/build.js';
import { docxPreview } from '../../server/daily/docx-preview.js';
import { writeSampleBank, writeSampleOriginal } from '../tune/sample-tracks.js';

const NOW = '2026-11-21T14:00:00.000Z';
const PROFILE = {
  targetFamilies: ['qa_test', 'app_support'],
  skills: { python: { level: 'intermediate', years: 4 }, sql: { level: 'intermediate', years: 4 } },
  gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};

let dir;
let store;
let server;
let app;
let port;
let base;

function call(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

const post = (p, body, extra = {}) =>
  call('POST', p, { body, headers: { ...app.csrfHeaders(), origin: base, 'content-type': 'application/json', ...extra } });

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-docx-prev-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json') }));
  writeSampleBank(dir, new Date(NOW), { second: true });
  writeSampleOriginal(dir);

  store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [
    makeJob({
      ats: 'greenhouse', boardKey: 'acme', externalId: 'j1', company: 'Acme', title: 'QA Automation Engineer',
      location: 'Dallas, TX', url: 'https://jobs.example/j1', postedAt: '2026-11-20T12:00:00.000Z',
      description: 'Requirements\n- CI/CD pipeline automation\n- Python and Jira experience',
    }),
  ]);
  rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
  app = createApp({ store, dir, port: 0, now: () => NOW });
  server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  // Re-bind createApp with exact port for strict Host / Origin checks
  app = createApp({ store, dir, port, now: () => NOW });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (store) store.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('docxPreview renders OOXML paragraphs, right-tabs, Navy rules and escapes XSS with zero style attributes', () => {
  const bytes = buildDocx({
    header: {
      name: 'Sam <script>alert(1)</script> Sample',
      headline: 'QA Engineer | Playwright & Python',
      contact: ['Dallas, TX', 'sam@example.com'],
      availability: '',
    },
    summary: [],
    roles: [{
      title: 'QA Analyst', employer: 'Acme', location: 'Frisco, TX', dates: 'Mar 2022 – Apr 2026',
      bullets: ['Automated regression suites across 20+ tables.'], sections: [],
    }],
    projects: ['Built gate'],
    projectGroups: [{
      title: 'Mutation Gate', stack: 'Playwright • Docker',
      bullets: ['Caught 30 <img src=x onerror=alert(1)> mutants.'],
    }],
    education: [{ credential: 'B.S. in IT', school: 'Example University', dates: '2023 – 2026' }],
    certifications: ['ISTQB Certified Tester — ISTQB'],
    skills: ['Testing & QA: Playwright, Python, SQL'],
  });

  const out = docxPreview(bytes);
  assert.ok(out.html.includes('dp-sheet'), 'renders US Letter sheet container');
  assert.ok(out.html.includes('dp-split'), 'renders flush-right tab layout for location & stack');
  assert.ok(out.html.includes('Frisco, TX'));
  assert.ok(out.html.includes('Playwright • Docker'));
  assert.ok(!out.html.includes('<script>'), 'escapes script tags');
  assert.ok(!out.html.includes('<img '), 'escapes raw HTML tags');
  assert.doesNotMatch(out.html, /\sstyle\s*=/i, 'strict CSP: zero inline style attributes');
  assert.match(out.css, /#1F3864/i, 'preserves Navy #1F3864 heading and border color');
  assert.equal(out.stats.paragraphs > 10, true);
});

test('GET /resumes/preview/:id renders native 8.5x11 page viewer with track switcher and CSP safety', async () => {
  const res = await call('GET', '/resumes/preview/qa');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes('Backend QA'), 'shows track title');
  assert.ok(res.text.includes('/resumes/preview/support'), 'includes switcher tab to sibling track');
  assert.ok(res.text.includes('/resumes/base/qa'), 'includes .docx download link for final track');
  assert.ok(res.text.includes('dp-sheet'), 'embeds native OOXML US Letter sheet');
  assert.doesNotMatch(res.text, /\sstyle\s*=/i, 'strict CSP: zero inline style attributes on preview page');

  const missing = await call('GET', '/resumes/preview/does-not-exist');
  assert.equal(missing.status, 404);
});

test('POST /api/tune/preview and GET /tune/preview/:id preview live, temp and rebuilt sent tuned copies', async () => {
  // 1. CSRF check on /api/tune/preview
  const unauth = await call('POST', '/api/tune/preview', {
    body: { base: 'qa', text: 'Requires CI/CD and Python' },
    headers: { origin: base, 'content-type': 'application/json' },
  });
  assert.equal(unauth.status, 403);

  // 2. Approve CI/CD -> Jenkins pairing and preview live unsaved tuned .docx
  const jd = 'QA Engineer\nRequirements\n- CI/CD pipelines\n- Python';
  await post('/api/tune/pairing', { job: 'CI/CD', resume: 'Jenkins', decision: 'approved' });
  const live = await post('/api/tune/preview', { base: 'qa', text: jd });
  assert.equal(live.status, 200);
  const liveBody = live.json();
  assert.equal(liveBody.ok, true);
  assert.ok(liveBody.html.includes('CI/CD (Jenkins)'), 'live preview reflects tuned OOXML bytes');
  assert.doesNotMatch(liveBody.html, /\sstyle\s*=/i, 'strict CSP: zero inline style attributes');
  assert.ok(liveBody.css.length > 20, 'returns scoped CSS rules for nonced style block');

  // 3. Save tuned copy -> preview via GET /tune/preview/:id -> mark used -> preview rebuilt sent copy
  const saved = (await post('/api/tune/save', { base: 'qa', text: jd })).json();
  const tempPrev = await call('GET', `/tune/preview/${saved.id}`);
  assert.equal(tempPrev.status, 200);
  assert.ok(tempPrev.text.includes('CI/CD (Jenkins)'));
  assert.doesNotMatch(tempPrev.text, /\sstyle\s*=/i);

  const used = (await post('/api/tune/used', { id: saved.id })).json();
  assert.equal((await call('GET', `/tune/preview/${saved.id}`)).status, 404, 'deleted temp copy returns 404');

  const rebuiltPrev = await call('GET', `/tune/preview/${used.record}`);
  assert.equal(rebuiltPrev.status, 200);
  assert.ok(rebuiltPrev.text.includes('CI/CD (Jenkins)'), 'previews rebuilt historical sent copy after temp file deletion');

  const resumesPage = await call('GET', '/resumes');
  assert.equal(resumesPage.status, 200);
  assert.ok(resumesPage.text.includes(`/tune/preview/${used.record}`), 'Copies you sent links to native preview');

  // 4. Downloaded filenames never leak internal words like "tailored" or "tuned" to recruiters
  assert.doesNotMatch(saved.fileName, /\b(tailored|tuned)\b/i, `pasted save fileName is clean: ${saved.fileName}`);
  const dlRebuilt = await call('GET', `/tune/rebuild/${used.record}`);
  assert.equal(dlRebuilt.status, 200);
  assert.doesNotMatch(dlRebuilt.headers['content-disposition'], /\b(tailored|tuned)\b/i);
});

