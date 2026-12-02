import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp } from '../../server/daily/app.js';
import { tuneService, resumeSentLabel, bankDir } from '../../server/tune/service.js';
import { unzip, docText } from '../../server/tune/docx.js';
import { writeSampleBank } from './sample-tracks.js';

const NOW = '2026-11-21T14:00:00.000Z';
const DESC = 'Cloud QA Analyst\nRequirements\n- Amazon Web Services\n- CI/CD pipelines\n- Terraform\n- ticketing tools';
let dir, store, svc, jobKey;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-tune-'));
  writeSampleBank(dir);
  store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: '1', company: 'Acme', title: 'Cloud QA Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: NOW, description: DESC })], NOW);
  jobKey = store.db.prepare('SELECT dedupe_key FROM sourced_jobs').get().dedupe_key;
  svc = tuneService({ dir, store, now: () => NOW, env: {} });
});
after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('label: base, short hash and the wording used, kept within the Résumé sent field', () => {
  const sha = '79f1f9aa'.padEnd(64, '0');
  assert.equal(resumeSentLabel('Junior SRE', sha, [{ job: 'Amazon Web Services', resume: 'AWS' }, { job: 'CI/CD', resume: 'Jenkins' }]),
    'Junior SRE [79f1f9] + 2 wording: Amazon Web Services (AWS), CI/CD (Jenkins)');
  assert.equal(resumeSentLabel('Junior SRE', sha, []), 'Junior SRE [79f1f9] (unchanged)');
  const many = Array.from({ length: 9 }, (_, i) => ({ job: `Very long job wording number ${i}`, resume: `mine ${i}` }));
  const l = resumeSentLabel('Junior SRE', sha, many);
  assert.ok(l.length <= 120, l);
  assert.match(l, /^Junior SRE \[79f1f9\] \+ 9 wording: Very long .*…$/);
});

test('bases: only the résumé agent\'s final pages, found next to the data or by setting', () => {
  const { bases, problem } = svc.bases();
  assert.equal(problem, null);
  assert.deepEqual(bases.map((b) => b.id), ['qa']);
  assert.equal(bases[0].name, 'Backend QA');
  assert.equal(bases[0].sha, svc.bases().bases[0].sha, 'the same page always builds the same file');
  assert.equal(bankDir({ dir: path.join(dir, 'nope'), settings: { resumeDir: dir }, env: {} }), dir);
  assert.equal(bankDir({ dir: path.join(dir, 'nope'), settings: {}, env: {} }), null);
  const empty = tuneService({ dir: path.join(dir, 'nope'), store, now: () => NOW, env: {} }).bases();
  assert.match(empty.problem, /No résumé yet/);
});

test('save, mark used, rebuild: a small record, Résumé sent filled, the copy deleted, the exact file rebuilt', () => {
  fs.rmSync(path.join(dir, 'tune'), { recursive: true, force: true });
  svc.setPairing('Amazon Web Services', 'AWS', 'approved');
  svc.setPairing('CI/CD', 'Jenkins', 'approved');
  const appId = store.applications.start({ dedupeKey: jobKey, source: 'manual', at: NOW }).id;
  const saved = svc.save({ baseId: 'qa', text: DESC, jobKey });
  assert.deepEqual(saved.swaps.map((s) => s.job).sort(), ['Amazon Web Services', 'CI/CD']);
  const copy = svc.temp(saved.id).bytes;
  assert.match(docText(unzip(copy)), /CI\/CD \(Jenkins\)/);
  assert.doesNotMatch(docText(unzip(copy)), /Terraform/);

  const used = svc.markUsed(saved.id);
  assert.equal(used.filled, true);
  assert.match(used.label, /^Backend QA \[[0-9a-f]{6}\] \+ 2 wording: /);
  assert.equal(store.db.prepare('SELECT resume FROM applications WHERE id = ?').get(appId).resume, used.label);
  assert.equal(svc.temp(saved.id), null, 'the tuned copy is deleted once used');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'tune', 'tmp')), []);
  const rec = svc.sent()[0];
  assert.equal(rec.jobText, undefined, 'the list leaves out the job text');
  assert.equal(rec.applicationId, appId);
  assert.match(rec.baseSha256, /^[0-9a-f]{64}$/);
  const line = fs.readFileSync(path.join(dir, 'tune', 'used.jsonl'), 'utf8');
  assert.ok(line.length < 4000, 'a small record, not the file');
  assert.doesNotMatch(line, /UEsDB/, 'no document bytes in the record');

  // Approvals change later; the rebuild still uses the recorded swaps and gives the same bytes.
  svc.setPairing('CI/CD', 'Jenkins', 'declined');
  const rb = svc.rebuild(rec.id);
  assert.ok(rb.bytes.equals(copy), 'byte-for-byte the copy that was sent');
  // A changed kept base can't be rebuilt silently.
  const kept = path.join(dir, 'tune', 'bases', rec.baseFile);
  fs.appendFileSync(kept, 'x');
  assert.throws(() => svc.rebuild(rec.id), /changed on disk/);
  assert.throws(() => svc.markUsed(saved.id), /gone/);
});

test('tuned copies last 7 days when never used', () => {
  const saved = svc.save({ baseId: 'qa', text: DESC });
  const old = (Date.parse(NOW) - 8 * 86400000) / 1000;
  for (const f of fs.readdirSync(path.join(dir, 'tune', 'tmp'))) fs.utimesSync(path.join(dir, 'tune', 'tmp', f), old, old);
  svc.cleanup();
  assert.equal(svc.temp(saved.id), null);
});

// ---------- over HTTP ----------
let server, port, origin;
let csrf = {}; // set from the app under test: its session cookie and token
const call = (method, p, body) => new Promise((resolve, reject) => {
  const data = body === undefined ? undefined : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(data ? { ...csrf, origin, 'content-type': 'application/json' } : {}) } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const buf = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) }); });
  });
  req.on('error', reject);
  if (data) req.write(data);
  req.end();
});

test('page and API: in the nav, reached from a job, approve, download, mark used, rebuild', async () => {
  fs.rmSync(path.join(dir, 'tune'), { recursive: true, force: true });
  let app;
  server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  origin = `http://127.0.0.1:${port}`;
  app = createApp({ store, dir, port, now: () => NOW, loadProfile: () => { throw new Error('no profile'); } });
  csrf = app.csrfHeaders();
  try {
    const jobPage = await call('GET', `/job/${encodeURIComponent(jobKey)}`);
    assert.match(jobPage.text, /id="resume"[\s\S]*Use <b>Backend QA<\/b>[\s\S]*id="t-chg"/, 'the job page shows the résumé, tuned');
    assert.doesNotMatch((await call('GET', '/')).text.match(/<nav class="tabs"[^]*?<\/nav>/)[0], /href="\/tune"/, 'off the menu: one way to make a copy, from the job');

    const page = await call('GET', `/tune?job=${encodeURIComponent(jobKey)}`);
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.text, /\sstyle="/);
    assert.match(page.text, /Waiting for your one-time approval · 3/);
    assert.match(page.text, /Gaps · not added · 1/);
    assert.match(page.text, /data-pair="approved" data-job="Amazon Web Services" data-resume="AWS"/);
    assert.match(page.text, /Mark as used fills Résumé sent on your application \(now .{1,6}Backend QA/, 'the application opened in the test above');

    assert.equal((await call('POST', '/api/tune/pairing', { job: 'Amazon Web Services', resume: 'AWS', decision: 'approved' })).status, 200);
    assert.equal((await call('POST', '/api/tune/pairing', { job: 'x'.repeat(200), resume: 'AWS', decision: 'approved' })).status, 400);
    const run = await call('POST', '/api/tune', { base: 'qa', text: DESC, job: jobKey });
    assert.equal(run.status, 200);
    assert.match(run.json().html, /<mark>Amazon Web Services \(AWS\)<\/mark>/);
    const pasted = await call('POST', '/api/tune', { base: 'qa', text: '<img src=x onerror=alert(1)> Amazon Web Services' });
    assert.doesNotMatch(pasted.json().html, /<img/);
    assert.equal((await call('POST', '/api/tune', { base: 'nope', text: DESC })).status, 400);
    assert.equal((await call('POST', '/api/tune', { base: 'qa', text: 'x'.repeat(60001) })).status, 400);

    const saved = (await call('POST', '/api/tune/save', { base: 'qa', text: DESC, job: jobKey })).json();
    const file = await call('GET', `/tune/file/${saved.id}`);
    assert.equal(file.status, 200);
    assert.match(file.headers['content-disposition'], /^attachment; filename="Sam Sample - Backend QA - Acme\.docx"/, 'the person\'s name leads the file name');
    assert.match(docText(unzip(file.buf)), /Amazon Web Services \(AWS\)/);
    assert.equal((await call('GET', '/tune/file/0123456789abcdef')).status, 404);
    assert.equal((await call('GET', '/tune/file/..%2f..%2fsettings')).status, 404);

    const used = (await call('POST', '/api/tune/used', { id: saved.id })).json();
    assert.equal(used.filled, true);
    const after = await call('GET', '/tune');
    assert.match(after.text, /Sent copies · 1/);
    const recId = after.text.match(/\/tune\/rebuild\/([a-f0-9]{16})/)[1];
    const rb = await call('GET', `/tune/rebuild/${recId}`);
    assert.equal(rb.status, 200);
    assert.ok(rb.buf.equals(file.buf), 'the rebuilt copy is the downloaded one');
  } finally { server.close(); }
});
