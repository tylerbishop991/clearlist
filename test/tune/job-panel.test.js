// The résumé on the job itself: which base résumé fits (the résumé agent's track matcher), and that
// base tuned for the posting, on the job page; the Today card names it and links there.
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
import { tuneService, explain } from '../../server/tune/service.js';
import { writeSampleBank, bankWithFinalTrack } from './sample-tracks.js';

const NOW = '2026-11-21T14:00:00.000Z';
const PROFILE = {
  targetFamilies: ['app_support', 'qa_test'],
  skills: { sql: { level: 'intermediate', years: 4, evidence: 'SQL every day' }, linux: { level: 'intermediate', years: 3 } },
  gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};
const DESC = 'Requirements\n- 3+ years supporting production applications with SQL\n- Experience with Linux\n- SQL query skills required\n- Jenkins\n- Amazon Web Services';
const job = (id, title, description = DESC) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title,
  location: 'Dallas, TX', url: `https://jobs.example/${id}`, postedAt: NOW, description });

const open = [];
async function boot({ bank = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-panel-'));
  fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profilePath: path.join(dir, 'profile.json') }));
  if (bank) writeSampleBank(dir, new Date(NOW), { second: true });
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [job('1', 'Application Support Analyst'), job('2', 'QA Analyst'), job('3', 'Support Analyst', ''), job('4', 'Warehouse Forklift Operator')], NOW);
  rematch({ store, settings: loadSettings({ dir, env: {} }), profile: PROFILE, now: NOW });
  const key = (title) => store.db.prepare('SELECT dedupe_key FROM sourced_jobs WHERE title = ?').get(title).dedupe_key;
  let app;
  const server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // No CLEARLIST_RESUME_DIR from the host, and no clearlist-resume folder beside a temp dir.
  const saved = process.env.CLEARLIST_RESUME_DIR;
  delete process.env.CLEARLIST_RESUME_DIR;
  // No real model in tests: the tailoring agent is unreachable, so copies fall back to the page as approved.
  app = createApp({ store, dir, port, now: () => NOW, llm: () => { throw new Error('no model in tests'); } });
  if (saved !== undefined) process.env.CLEARLIST_RESUME_DIR = saved;
  const get = (p) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    }).on('error', reject);
  });
  const ctx = { dir, store, server, get, key, app: () => app };
  open.push(ctx);
  return ctx;
}
after(() => { for (const c of open) { c.server.close(); c.store.close(); fs.rmSync(c.dir, { recursive: true, force: true }); } });

let A;
before(async () => { A = await boot(); });

test('job page: names the best-fitting résumé and shows it tuned for this posting', async () => {
  const sup = await A.get(`/job/${encodeURIComponent(A.key('Application Support Analyst'))}`);
  assert.equal(sup.status, 200);
  assert.doesNotMatch(sup.text, /\sstyle="/, 'CSP: no style attributes');
  assert.match(sup.text, /<section class="sec tunebox" id="resume">/);
  assert.match(sup.text, /Use <b>App Support<\/b>/);
  assert.match(sup.text, /<div class="row-actions">.*<a class="b" href="#resume">Résumé to send: App Support ↓<\/a>/, 'named at the top, jumping to the panel');
  assert.match(sup.text, /<option value="support" data-name="App Support" selected>App Support \(best fit\)<\/option>/);
  assert.match(sup.text, /<option value="qa" data-name="Backend QA">Backend QA<\/option>/);
  assert.match(sup.text, /<form class="tform tinline" data-tune data-auto data-job="[^"]+" autocomplete="off">/);
  assert.match(sup.text, /id="t-chg"/, 'the tuned result is on the page');
  assert.match(sup.text, />Tailor and download<\/button>/, 'one way to make the copy for a job');
  assert.doesNotMatch(sup.text, /Download tuned copy/);
  assert.match(sup.text, /q\.job \? await post\('\/api\/tune\/tailor', \{ base: q\.base, job: q\.job, text: q\.text \}\)/, 'the job page tailors, like Today, from the posting text on the page');
  assert.match(sup.text, /Downloaded your page as approved, not tailored: /, 'and keeps what the copy is on the page, not just in a toast');
  assert.match(sup.text, /tform\.base\.addEventListener\('change'/, 'switching base re-tunes in place');
  assert.match(sup.text, /href="\/tune\?job=[^"]+&amp;base=support" data-paste>Paste the full description/);

  const qa = await A.get(`/job/${encodeURIComponent(A.key('QA Analyst'))}`);
  assert.match(qa.text, /Use <b>Backend QA<\/b>/);
  assert.match(qa.text, /<option value="qa" data-name="Backend QA" selected>/);
});

test('job page: a posting with no description still recommends, and points to pasting it', async () => {
  const r = await A.get(`/job/${encodeURIComponent(A.key('Support Analyst'))}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Use <b>App Support<\/b>/);
  assert.match(r.text, /has no description saved, so it can't be tuned here/);
  assert.doesNotMatch(r.text, /id="t-chg"/);
  assert.doesNotMatch(r.text, /<form[^>]*data-tune/, 'nothing to tune: no base switch that can only fail');
});

test('job page: a job none of the résumés fits says so and names the nearest, not a best fit', async () => {
  const r = await A.get(`/job/${encodeURIComponent(A.key('Warehouse Forklift Operator'))}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /None of your résumés is a close fit for this job; the nearest is <b>[^<]+<\/b>/);
  assert.doesNotMatch(r.text, /\(best fit\)|Use <b>|Résumé to send/);
});

test('Today: each card names the résumé to send and links to it on the job page', async () => {
  const r = await A.get('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /<div class="vres rpick"><label for="res-main-\d+">Résumé to send<\/label><select id="res-main-\d+" data-res-base>.*<option value="support" data-name="App Support" selected>App Support \(best fit\)<\/option>.*<\/select><button type="button" class="ob" data-res-tailor data-key="[^"]+" title="[^"]+">Tailor and download<\/button>/, 'beside Apply: the best fit chosen, with one button');
  assert.doesNotMatch(r.text, /data-res-dl|Download tuned</, 'no second way to make the copy');
  assert.match(r.text, /<option value="qa" data-name="Backend QA">Backend QA<\/option>/, 'any other base can be picked');
  assert.match(r.text, /root\.addEventListener\('click', async \(e\) => \{\n  const b = e\.target\.closest\('button\[data-res-tailor\]'\)/);
});

test('Today: the résumé hub beside the card names the résumé, the verdict and why, and loads it tuned', async () => {
  const r = await A.get('/');
  assert.doesNotMatch(r.text, /\sstyle="/, 'CSP: no style attributes');
  assert.match(r.text, /<div class="tdside" data-i="\d+"[^>]*><section class="tile rhub" data-hub data-i="\d+" data-can data-key="[^"]+" data-base="support" aria-labelledby="rh-\d+"><small id="rh-\d+">Résumé for this job<\/small>\n<p class="rhn"><b data-hub-name>App Support<\/b><span class="rhv apply[^"]*">(Good fit|Fits, with gaps)<\/span><\/p>\n<ul class="rhwhy"><li>/);
  assert.match(r.text, /<option value="support" data-name="App Support" selected>/, 'the hub reads the picked name from the option');
  assert.match(r.text, /const r = await post\('\/api\/tune\/brief', \{ base, job: h\.dataset\.key \}\);/, 'the hub tunes on demand');
  assert.match(r.text, /root\.addEventListener\('change', \(e\) => \{ const s = e\.target\.closest\('select\[data-res-base\]'\); if \(s\) hub\(cur, true\); \}\);/, 'and again when the picker changes');
  const port = A.server.address().port;
  const brief = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/tune/brief', method: 'POST', headers: { host: `127.0.0.1:${port}`, ...A.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', reject); req.end(JSON.stringify({ base: 'support', job: A.key('Application Support Analyst') }));
  });
  assert.equal(brief.status, 200, JSON.stringify(brief.json));
  assert.match(brief.json.html, /^<p class="rhk">Tuned App Support · \d+ changes?<\/p>/);
  assert.match(brief.json.html, /class="rh(ok|bad)"/, 'the safety check is shown');
  assert.doesNotMatch(brief.json.html, /data-download|Mark as used/, 'download stays on the card and the job page');
});

test('Today: Tailor and download, then I applied, records that copy as the résumé sent', async () => {
  const C = await boot();
  const key = C.key('Application Support Analyst');
  const call = (p, body) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: C.server.address().port, path: p, method: 'POST', headers: { host: `127.0.0.1:${C.server.address().port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${C.server.address().port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(data);
  });
  // The picker sends only the job and the base. No tailoring agent here: your page as approved, and it says why.
  const saved = await call('/api/tune/tailor', { base: 'qa', job: key });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.tailored, false);
  assert.match(saved.json.fallback, /didn't answer \(no model in tests\)/, 'the copy still downloads, and says it is not tailored');
  assert.match((await C.get(`/tune/file/${saved.json.id}`)).text, /^PK/);
  // Applied on another job naming this copy: refused, and the copy is kept.
  const other = await call('/api/action', { key: C.key('QA Analyst'), action: 'applied', tunedId: saved.json.id });
  assert.equal(other.status, 200);
  assert.match(other.json.resumeError, /another job/);
  // Applied without naming a copy (another view, or no download): nothing recorded.
  const plain = await call('/api/action', { key, action: 'applied' });
  assert.equal(plain.json.resume, undefined);
  assert.equal((await call('/api/action', { key, action: 'cleared' })).status, 200);
  // Applied naming it: that copy is the résumé sent.
  const applied = await call('/api/action', { key, action: 'applied', tunedId: saved.json.id });
  assert.equal(applied.status, 200);
  assert.match(applied.json.resume, /^Backend QA \[[0-9a-f]{6}\]/, 'the base you picked, not the recommended one');
  const open = () => C.store.db.prepare("SELECT resume, outcome FROM applications WHERE dedupe_key = ? ORDER BY id DESC").get(key);
  assert.equal(open().resume, applied.json.resume);
  assert.equal((await C.get(`/tune/file/${saved.json.id}`)).status, 404, 'the copy is used up');
  // Undo still undoes: recording the résumé is part of the decision.
  assert.equal((await call('/api/action', { key, action: 'cleared' })).status, 200);
  assert.equal(open().outcome, 'undone');
  assert.equal((await call('/api/tune/tailor', { base: 'qa', job: C.key('Support Analyst') })).status, 400, 'no saved posting: nothing to tailor');
  assert.match((await call('/api/tune/tailor', { base: 'qa', job: C.key('Support Analyst') })).json.error, /no description saved/);
  const page = (await C.get('/')).text;
  assert.match(page, /tuned\[b\.dataset\.key\] = out\.id;/, 'the page keeps the copy it downloaded');
  assert.match(page, /post\('\/api\/tune\/tailor', \{ base: sel\.value, job: b\.dataset\.key \}\)/, 'and tailors the picked base for this job');
  assert.match(page, /tuned\[b\.dataset\.key\] = out\.id;\n    location\.href = '\/tune\/file\/' \+ out\.id;/, 'and downloads it in the same click');
  assert.match(page, /tunedId \? \{ key, action: send, tunedId \}/, 'and names it when you press I applied');
});

test('Applications: each open application names the résumé to use (or the nearest) and the one sent', async () => {
  const sup = A.store.applications.start({ dedupeKey: A.key('Application Support Analyst'), source: 'manual', at: NOW });
  A.store.applications.start({ dedupeKey: A.key('Warehouse Forklift Operator'), source: 'manual', at: NOW });
  const offer = A.store.applications.start({ dedupeKey: 'manual:qa-elsewhere', source: 'manual', title: 'QA Analyst', company: 'Elsewhere', at: NOW });
  A.store.applications.setOutcome(offer.id, 'offer', { at: NOW }); // an offer is still open
  A.store.applications.start({ dedupeKey: 'manual:untitled', source: 'manual', company: 'Nameless', at: NOW }); // nothing to match on
  const ended = A.store.applications.start({ dedupeKey: A.key('QA Analyst'), source: 'manual', at: NOW });
  A.store.applications.setOutcome(ended.id, 'rejected', { at: NOW });
  A.store.applications.setPeople(ended.id, { resume: 'Backend QA [def456] (unchanged)', at: NOW });
  A.store.applications.setPeople(sup.id, { resume: 'App Support [abc123] (unchanged)', at: NOW });
  const r = await A.get('/applications');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/, 'CSP: no style attributes');
  const key = encodeURIComponent(A.key('Application Support Analyst')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(r.text, new RegExp(`Résumé sent: <b>App Support \\[abc123\\] \\(unchanged\\)</b> · Best fit: <a href="/job/${key}#resume">App Support</a> <span class="rfit">fits`));
  assert.match(r.text, /No résumé is a close fit; the nearest is <a href="\/job\/[^"]+#resume">/, 'a job none fits says so');
  assert.match(r.text, /Résumé to use: <a href="\/tune\?base=qa">Backend QA<\/a>/, 'one Clearlist never saw links to the Tune page');
  assert.match(r.text, /<p class="rres">Résumé sent: <b>Backend QA \[def456\] \(unchanged\)<\/b><\/p>/, 'an ended one keeps what was sent, with no pick');
  assert.equal((r.text.match(/class="rres"/g) || []).length, 4, 'no line for the untitled one with no posting');
  // Results by version: the two sends are counted against their versions, the rest are named as missing.
  assert.match(r.text, /<b>App Support<\/b><span class="num">sent 1 · heard back 0 · interviews 0<\/span>/);
  assert.match(r.text, /<b>Backend QA<\/b><span class="num">sent 1 · heard back 1 · interviews 0<\/span>/, 'a rejection is hearing back');
  assert.match(r.text, /applications have no Résumé sent yet/);
  assert.match(r.text, /<datalist id="resumenames">[^]*<option value="App Support"><\/option>/, 'version names are offered for Résumé sent');
  A.store.applications.setPeople(offer.id, { resume: 'App Support old <b>', at: NOW });
  const odd = await A.get('/applications');
  assert.match(odd.text, /1 application names a résumé that isn't one of your versions \(“App Support old &lt;b&gt;”\), so it is not counted/, 'a hand-typed label is named, escaped, never guessed');
});

test('service: by default recommendMany names only résumés that fit; nearest: true keeps the rest', () => {
  const svc = tuneService({ dir: A.dir, store: A.store, now: () => NOW, env: {} });
  const fork = [{ dedupe_key: 'f', title: 'Warehouse Forklift Operator', company: 'Acme', description: DESC }];
  assert.equal(svc.recommendMany(fork).size, 0);
  assert.equal(svc.recommendMany(fork, { nearest: true }).get('f').fits, false);
});

test('Tune page: opened from a job, the base defaults to the best fit, not the first', async () => {
  const r = await A.get(`/tune?job=${encodeURIComponent(A.key('Application Support Analyst'))}`);
  assert.match(r.text, /<option value="support" data-name="App Support" selected>/);
});

test('no résumé bank: the job page and Today still work, and say where résumés come from', async () => {
  const B = await boot({ bank: false });
  const j = await B.get(`/job/${encodeURIComponent(B.key('QA Analyst'))}`);
  assert.equal(j.status, 200);
  assert.match(j.text, /id="resume"[\s\S]*No résumé yet/);
  assert.doesNotMatch(j.text, /data-tune/);
  const t = await B.get('/');
  assert.equal(t.status, 200);
  assert.doesNotMatch(t.text, /class="vres"/);
});

test('service: recommendations follow edits to the bank (cache keyed on the file)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-panel-cache-'));
  try {
    writeSampleBank(dir, new Date(NOW), { second: true });
    const svc = tuneService({ dir, store: A.store, now: () => NOW, env: {} });
    const key = A.key('Application Support Analyst');
    assert.equal(svc.recommend(key).best.id, 'support');
    assert.deepEqual(svc.bases().bases.map((b) => b.id), ['qa', 'support']);
    fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(new Date(NOW))));
    assert.deepEqual(svc.bases().bases.map((b) => b.id), ['qa']);
    assert.equal(svc.recommend(key).best.id, 'qa');
    assert.equal(svc.recommend('no such job'), null);
    const many = svc.recommendMany([{ dedupe_key: 'k', title: 'QA Analyst', company: 'Acme', description: DESC }]);
    assert.equal(many.get('k').name, 'Backend QA');
    fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), '{ not json');
    assert.equal(svc.recommend(key), null, 'a broken bank recommends nothing');
    assert.equal(svc.recommendMany([{ dedupe_key: 'k', title: 'QA Analyst' }]).size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('why: plain lines from the matcher\'s numbers, and the hub shows them', async () => {
  const best = { trackId: 'support', titleHit: 1, held: 2, dontHave: ['Jenkins'], notOnPage: ['Linux'] };
  assert.deepEqual(explain(best, { trackId: 'qa' }, (id) => ({ qa: 'Backend QA' })[id]), [
    'The job title is one of this résumé\'s target roles',
    'You have 2 of the 3 tools the posting requires; missing Jenkins',
    'This résumé doesn\'t show Linux, though you have it: say so in a cover note',
    'Next closest: Backend QA',
  ]);
  assert.deepEqual(explain({ titleHit: 0.5, held: 0, dontHave: [] }, null), [], 'a partial title is the matcher\'s own caution, not repeated');
  assert.match(explain({ titleHit: 0, held: 1, dontHave: ['a', 'b', 'c', 'd'] }, null)[0], /missing a, b, c and 1 more$/);
  assert.deepEqual(explain(null), []);
  const r = await A.get('/');
  assert.match(r.text, /<ul class="rhwhy"><li>.*<li>You have \d+ of the \d+ tools the posting requires/, 'the hub says why');
  assert.match(r.text, /<p class="rhnote" data-hub-picked hidden>Your pick\. The matcher recommends App Support for this job;/, 'a different pick is labelled as yours');
});

test('I have this: Today and the hub link to Résumés › Add a skill; claims no longer change copies', async () => {
  const C = await boot();
  const port = C.server.address().port;
  const call = (p, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  const AWS = 'Amazon Web Services';
  const key = C.key('Application Support Analyst');
  const today = (await C.get('/')).text;
  assert.match(today, /<li class="none"><span class="st">Not evidenced<\/span><div><b>Amazon Web Services<\/b><p>Nothing on your profile mentions this yet<\/p><div class="rqclaim"><a class="ob" href="\/resumes\/add-skill\?term=[^"&]+&amp;back=%2F">I have this<\/a>/, 'a link to Add a skill, named as the tool, back to Today');
  assert.doesNotMatch(today, /data-claim=/, 'no claim button on Today');
  const brief = await call('/api/tune/brief', { base: 'support', job: key });
  assert.match(brief.json.html, /<a class="tgap [a-z]+" href="\/resumes\/add-skill\?term=Amazon%20Web%20Services&amp;back=%2F" title="I have this">Amazon Web Services \+<\/a>/);
  assert.equal((await call('/api/tune/claim', { text: AWS, have: true })).status, 410, 'adding a claim is gone: add a fact instead');
  // An old claim left in the store is not added to a copy any more.
  const svc = tuneService({ dir: C.dir, store: C.store, now: () => NOW, env: {} });
  svc.setClaim(AWS, true);
  const after = await call('/api/tune/brief', { base: 'support', job: key });
  assert.ok(!after.json.html.includes(`Added <b>${AWS}</b>`), 'the tuner no longer reads old claims');
  assert.equal((await call('/api/tune/claim', { text: AWS.toLowerCase(), have: false })).status, 200, 'an old claim can still be dropped');
  const page = await C.get(`/resumes/add-skill?term=${encodeURIComponent(AWS)}&back=${encodeURIComponent('https://evil.example')}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /<input name="term" maxlength="80" required value="Amazon Web Services"/);
  assert.match(page.text, /data-back="\/resumes"/, 'only a path on this site to go back to');
  assert.doesNotMatch(page.text, /\sstyle="/);
});

test('Résumés tab: each résumé as it reads with a download, the skills you said you have with Undo, and copies sent', async () => {
  const C = await boot();
  const port = C.server.address().port;
  const call = (p, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  let r = await C.get('/resumes');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/, 'CSP: no style attributes');
  assert.match(r.text, /<nav class="tabs"[^]*?href="\/resumes"[^]*?Résumés[^]*?<\/nav>/, 'in the main nav');
  assert.match(r.text, /<h2 id="r-support">App Support<\/h2><span class="rst ok">Final<\/span>/);
  assert.match(r.text, /<h2 id="r-qa">Backend QA<\/h2><span class="rst ok">Final<\/span>/);
  assert.match(r.text, /<a class="ob icon" href="\/resumes\/base\/support" aria-label="Download App Support as Word">/);
  assert.match(r.text, /<a class="rthumb" href="\/resumes\/version\/support" tabindex="-1" aria-hidden="true"><div class="rpaper"><p class="rname">/, 'a page thumbnail');
  assert.doesNotMatch(r.text, /Skills you said you have/, 'no old claims: no section');
  const doc = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/resumes/base/support', headers: { host: `127.0.0.1:${port}` } }, (res) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], buf: Buffer.concat(c) })); }).on('error', reject));
  assert.equal(doc.status, 200);
  assert.match(doc.type, /wordprocessingml/);
  assert.equal(doc.buf.subarray(0, 2).toString(), 'PK');
  assert.equal((await C.get('/resumes/base/nope')).status, 404);

  tuneService({ dir: C.dir, store: C.store, now: () => NOW, env: {} }).setClaim('Amazon Web Services', true); // an old claim
  const saved = (await call('/api/tune/save', { base: 'support', job: C.key('Application Support Analyst') })).json;
  tuneService({ dir: C.dir, store: C.store, now: () => NOW, env: {} }).markUsed(saved.id);
  r = await C.get('/resumes');
  assert.match(r.text, /Skills you said you have, to settle · 1[^]*<span>Amazon Web Services<\/span><small>2026-11-21<\/small><a class="cb sm" href="\/resumes\/add-skill\?term=[^"&]+&amp;claim=Amazon%20Web%20Services">Add [^<]+ as a fact<\/a><button type="button" class="ob" data-unclaim="Amazon Web Services">Drop<\/button>/);
  assert.match(r.text, /Copies you sent · 1[^]*<b>Application Support Analyst<\/b> at Acme<small>Nov 21, 2026 · App Support \[[0-9a-f]{6}\][^<]*<\/small><\/div><a class="ob" href="\/tune\/rebuild\/[a-f0-9]{16}">Download<\/a>/);
  assert.match(r.text, /post\('\/api\/tune\/claim', \{ text: b\.dataset\.unclaim, have: false \}\)/, 'Undo sends the take-back');
});

test('Profile › From your résumé: a preview built from confirmed facts beside the profile in use; nothing is saved', async () => {
  const before = (await A.get('/profile')).text;
  const r = await A.get('/profile/from-resume');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/, 'CSP: no style attributes');
  assert.match(r.text, /<h1>Built from your résumé<\/h1>/);
  assert.match(r.text, /<h2 id="pv-skills">Skills<\/h2><table>/, 'skills from the sample facts');
  assert.match(r.text, /<h2>Would leave Today<\/h2>/, 'compared with the profile in use');
  assert.match(r.text, /<h2 id="pv-carried">Carried from your current profile<\/h2><ul>[^]*?<b>Where you will work<\/b>/, 'what the résumé cannot say is carried and listed');
  assert.match(before, /href="\/profile\/from-resume"/, 'linked from Profile');
  const plain = (t) => t.replace(/nonce="[^"]+"/g, '').replace(/<meta name="clearlist-csrf" content="[^"]+">/, '');
  assert.equal(plain((await A.get('/profile')).text), plain(before), 'opening the preview changes nothing');
});

test('What you want: a draft from your versions and profile, a strict save, then the comparison uses it', async () => {
  const C = await boot();
  const port = C.server.address().port;
  const call = (p, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  let r = await C.get('/profile/wants');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/, 'CSP: no style attributes');
  assert.match(r.text, /<input type="checkbox" name="family" value="app_support" checked>/, 'role types pre-ticked');
  assert.match(r.text, /Nothing here is used until you save it and switch/);
  const before = (await C.get('/profile/from-resume')).text;
  assert.match(before, /<a class="cb" href="\/profile\/wants">Say what you want<\/a>/);
  const bad = await call('/api/profile/wants', { targetFamilies: [], eligibleLocations: ['dfw'], hasClearance: false, maxAgeDays: 30 });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /at least one role type/);
  assert.ok(!fs.existsSync(path.join(C.dir, 'wants.json')), 'a refused save writes nothing');
  const ok = await call('/api/profile/wants', { targetFamilies: ['app_support'], eligibleLocations: ['dfw'], hasClearance: false, payFloor: '55,000', avoidTitles: ['Help Desk'], dealBreakers: [], maxAgeDays: 30, skillLevels: {} });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  r = await C.get('/profile/from-resume');
  assert.match(r.text, /<h2 id="pv-wants">What you want<\/h2>[^]*\$55,000 a year[^]*Help Desk/, 'the comparison shows and uses what you want');
  assert.doesNotMatch(r.text, /pv-carried/, 'nothing is carried once you said it');
  assert.match((await C.get('/profile/wants')).text, /Saved 2026-/);
});

test('switching to the résumé profile: only what you saw, then Profile is read-only and Today follows; switching back restores the file', async () => {
  const C = await boot();
  const port = C.server.address().port;
  const call = (p, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  const W = { targetFamilies: ['app_support', 'qa_test'], eligibleLocations: ['dfw', 'remote_us'], hasClearance: false, maxAgeDays: 60 };
  let r = await C.get('/profile/from-resume');
  assert.doesNotMatch(r.text, /data-source="resume"/, 'no switch before What you want is saved');
  assert.equal((await call('/api/profile/source', { source: 'resume', seen: 'x' })).status, 400, 'nothing to switch to yet');
  assert.equal((await call('/api/profile/wants', W)).status, 200);
  r = await C.get('/profile/from-resume');
  const seen = r.text.match(/data-source="resume" data-seen="([a-f0-9]{64})"/)?.[1];
  assert.ok(seen, 'the switch carries the fingerprint of the profile shown');
  assert.equal((await call('/api/profile/source', { source: 'resume', seen: '0'.repeat(64) })).status, 409, 'not a profile you did not see');
  const sw = await call('/api/profile/source', { source: 'resume', seen });
  assert.equal(sw.status, 200, JSON.stringify(sw.json));
  assert.equal(sw.json.source, 'resume');
  assert.equal(JSON.parse(fs.readFileSync(path.join(C.dir, 'settings.json'), 'utf8')).profileSource, 'resume');
  r = await C.get('/profile');
  assert.match(r.text, /Built from your confirmed résumé facts and What you want/);
  assert.doesNotMatch(r.text, /data-adopt|id="pf"/, 'no file editor while the résumé profile is in use');
  const save = await call('/api/profile/save', { draft: {} });
  assert.equal(save.status, 409);
  assert.match(save.json.error, /change skills in Résumés/);
  assert.match((await C.get('/profile/from-resume')).text, /<span class="tag new">in use<\/span>/);
  // Changing what you want rescores Today a moment later, once.
  assert.equal((await call('/api/profile/wants', { ...W, maxAgeDays: 30 })).status, 200);
  await C.app().rescorer.flush();
  const st = C.app().rescorer.state();
  assert.equal(st.why, 'what you want');
  assert.equal(st.problem, null);
  assert.notEqual(st.at, null, 'it rescored');
  await call('/api/profile/wants', { ...W, maxAgeDays: 30 });
  await C.app().rescorer.flush();
  assert.match(C.app().rescorer.state().skipped || '', /nothing that matching uses changed/, 'an unchanged profile is not rescored again');
  // Back to the file: the editor and adopt return.
  const back = await call('/api/profile/source', { source: 'file' });
  assert.equal(back.json.source, 'file');
  assert.doesNotMatch((await C.get('/profile')).text, /Built from your confirmed résumé facts/);
});

test('when the résumé profile breaks, the file takes over and Profile says why', async () => {
  const C = await boot();
  fs.writeFileSync(path.join(C.dir, 'settings.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(C.dir, 'settings.json'), 'utf8')), profileSource: 'resume' }));
  const r = await C.get('/profile');
  assert.match(r.text, /Using your profile file for now<\/b>, because: What you want isn&#39;t saved yet|Using your profile file for now<\/b>, because: What you want isn't saved yet/);
});

test('a broken résumé bank in résumé mode still offers the way back to the profile file', async () => {
  const C = await boot();
  fs.writeFileSync(path.join(C.dir, 'settings.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(C.dir, 'settings.json'), 'utf8')), profileSource: 'resume' }));
  fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), '{ broken');
  const r = await C.get('/profile/from-resume');
  assert.match(r.text, /could not be read/);
  assert.match(r.text, /<form data-source="file">/, 'the switch back is still there');
});

test('an old claim that is a whole posting line offers no Add: only a skill it names can become a fact', async () => {
  const C = await boot();
  const svc = tuneService({ dir: C.dir, store: C.store, now: () => NOW, env: {} });
  svc.setClaim('Experience planning tests and executing functional, progression, regression testing', true);
  const r = await C.get('/resumes');
  assert.match(r.text, /<span>Experience planning tests[^<]*<\/span><small>[^<]*<\/small><small>a posting line, not a skill: drop it, or add the skill it names<\/small><button type="button" class="ob" data-unclaim=/);
});

test('Posting wording: pending pairings across postings in one table; deciding one removes it everywhere', async () => {
  const C = await boot();
  const port = C.server.address().port;
  const call = (p, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { host: `127.0.0.1:${port}`, ...C.app().csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || '{}') }));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
  // Postings long enough to be read, naming things the sample résumé shows by other words, and a different product.
  const long = `We need someone for monitoring and observability of production systems, ticketing in our service desk, CI/CD pipelines and test plans. ${'You will work with a friendly team on support work every day. '.repeat(4)}Experience with GitLab is a plus.`;
  C.store.db.prepare('UPDATE sourced_jobs SET description = ?').run(long);
  const svc = tuneService({ dir: C.dir, store: C.store, now: () => NOW, env: {} });
  const q = svc.pairingQueue();
  assert.ok(q.rows.length > 0, JSON.stringify(q));
  assert.ok(q.rows.every((x) => x.postings <= q.postings), 'a posting counts once, however many versions use it');
  assert.ok(!q.rows.some((x) => /gitlab/i.test(x.jobSays) && !/gitlab/i.test(x.youSay)), 'never a different product');
  assert.ok(q.rows.every((x) => x.preview && x.preview.includes(`(${x.youSay})`) || x.preview.toLowerCase().includes(x.youSay.toLowerCase())), 'only pairs tailoring can actually place, with what it writes');
  const r = await C.get('/resumes/wording');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/);
  const first = q.rows[0];
  assert.ok(r.text.includes(`data-job="${first.jobSays}"`));
  assert.equal((await call('/api/tune/pairing', { job: first.jobSays, resume: first.youSay, decision: 'approved' })).status, 200);
  assert.ok(!svc.pairingQueue().rows.some((x) => x.jobSays === first.jobSays && x.youSay === first.youSay), 'decided once, gone from the queue');
  assert.match((await C.get('/resumes/match')).text, /href="\/resumes\/wording">Decide them<\/a>/, 'reached from Match your postings');
  // A re-read posting (same jobs, same ids, new text) is not served from the cache.
  C.store.db.prepare("UPDATE sourced_jobs SET description = ?, last_seen_at = '2099-01-01T00:00:00Z'").run(`${'You will work with a friendly team on support work every day. '.repeat(6)}`);
  assert.equal(svc.pairingQueue().rows.length, 0, 'the new text names nothing to pair');
});

test('Match your postings: no final version yet is not "All decided"; a broken bank is not either', async () => {
  const C = await boot();
  const bankFile = path.join(C.dir, 'resume', 'bank.json');
  const bank = JSON.parse(fs.readFileSync(bankFile, 'utf8'));
  fs.writeFileSync(bankFile, JSON.stringify({ ...bank, tracks: (bank.tracks || []).map((t) => ({ ...t, page: null })) }));
  const waits = await C.get('/resumes/match');
  assert.match(waits.text, /Approve a version as a whole page first/);
  assert.doesNotMatch(waits.text, /All decided/);
  fs.writeFileSync(bankFile, '{ not json');
  const broken = await C.get('/resumes/match');
  assert.doesNotMatch(broken.text, /All decided|Approve a version as a whole page first/);
});
