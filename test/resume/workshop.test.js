// The Résumés tab's Build and Edit pages: the résumé agent's steps behind a screen, same rules.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { createApp } from '../../server/daily/app.js';
import { loadBank } from '../../server/resume/facts.js';
import { workshop, withLock, lockFile } from '../../server/resume/workshop.js';
import { SOURCES } from './sample-bank.js';
import { bankWithFinalTrack } from '../tune/sample-tracks.js';

const NOW = '2026-11-21T14:00:00.000Z';
const open = [];
after(() => { for (const c of open) { c.server.close(); c.store.close(); fs.rmSync(c.dir, { recursive: true, force: true }); } });

async function boot({ propose, draft } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-build-'));
  fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(new Date(NOW))));
  fs.writeFileSync(path.join(dir, 'notes.md'), SOURCES['notes.md']);
  fs.writeFileSync(path.join(dir, 'resume', 'sources.json'), JSON.stringify([path.join(dir, 'notes.md')]));
  const store = openStore(':memory:');
  const calls = [];
  const llm = (o) => { calls.push(o); return { spent: 0.42 }; };
  let app;
  const server = http.createServer((req, res) => app(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const saved = process.env.CLEARLIST_RESUME_DIR;
  delete process.env.CLEARLIST_RESUME_DIR;
  app = createApp({ store, dir, port, now: () => NOW, loadProfile: () => { throw new Error('no profile'); }, llm, propose, draft });
  if (saved !== undefined) process.env.CLEARLIST_RESUME_DIR = saved;
  const req = (method, p, body) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(data ? { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } : {}) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
  const ctx = { dir, store, server, req, calls, bank: () => loadBank(dir) };
  open.push(ctx);
  return ctx;
}

test('Build page: notes, facts to review, roles, lines and pages; CSP-safe; linked from the Résumés tab', async () => {
  const C = await boot();
  const tab = await C.req('GET', '/resumes');
  assert.match(tab.text, /<a class="cb" href="\/resumes\/build">Build a résumé<\/a>/);
  assert.match(tab.text, /<a class="ob" href="\/resumes\/build\?track=qa">Edit<\/a>/);
  const r = await C.req('GET', '/resumes/build');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /\sstyle="/);
  for (const h of ['1 · Your notes', '2 · Facts · <span data-left="facts">1</span> to review', '3 · You, and the roles you\'re aiming for', '4 · Lines', '5 · Pages']) assert.ok(r.text.includes(h), h);
  assert.match(r.text, /data-fact="F8" data-decision="confirmed">Confirm/);
  assert.match(r.text, /<textarea id="b-roles" name="roles"[^>]*>QA Analyst\nJunior SRE<\/textarea>/);
  assert.match(r.text, /<b>Backend QA<\/b> <span class="bst approved">final<\/span>/);
  const edit = await C.req('GET', '/resumes/build?track=qa');
  assert.match(edit.text, /<h1>Edit Backend QA<\/h1>/);
  assert.doesNotMatch(edit.text, /1 · Your notes/, 'editing one résumé shows only its lines and page');
});

test('Build steps: confirm a fact, save roles, reword a line (it replaces the old one on the page), approve it, approve the page', async () => {
  const C = await boot();
  assert.equal((await C.req('POST', '/api/resume/fact', { id: 'F8', decision: 'confirmed' })).status, 200);
  assert.equal(C.bank().facts.find((f) => f.id === 'F8').status, 'confirmed');
  assert.equal((await C.req('POST', '/api/resume/fact', { id: '../x', decision: 'confirmed' })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/goals', { roles: ['QA Analyst', ' ', 'Release Analyst'], notes: 'favour testing' })).status, 200);
  assert.deepEqual(C.bank().goals.targetRoles, ['QA Analyst', 'Release Analyst']);
  assert.equal((await C.req('POST', '/api/resume/goals', { roles: [] })).status, 400);

  const t = C.bank().tracks.find((x) => x.id === 'qa');
  const old = t.headlineId;
  const rw = await C.req('POST', '/api/resume/reword', { id: old, text: 'QA Analyst | Regression and integration testing' });
  assert.equal(rw.status, 200, rw.text);
  const newId = rw.json().id;
  assert.notEqual(newId, old);
  let bank = C.bank();
  assert.equal(bank.tracks.find((x) => x.id === 'qa').headlineId, newId, 'your wording takes its place');
  assert.equal(bank.lines.find((l) => l.id === newId).status, 'proposed', 'and waits for your approval');
  assert.match((await C.req('GET', '/resumes')).text, /<span class="rst draft">Draft<\/span>/, 'the page is no longer final');
  assert.equal((await C.req('POST', '/api/resume/page', { track: 'qa' })).status, 400, 'not until every line is approved');
  assert.equal((await C.req('POST', '/api/resume/line', { id: newId, decision: 'approved' })).status, 200);
  assert.equal((await C.req('POST', '/api/resume/page', { track: 'qa' })).status, 200);
  bank = C.bank();
  assert.equal(bank.tracks.find((x) => x.id === 'qa').status, 'approved');
  assert.match((await C.req('GET', '/resumes')).text, /<h2 id="r-qa">Backend QA<\/h2><span class="rst ok">Final<\/span>/);
  assert.equal((await C.req('POST', '/api/resume/line', { id: 'L1; rm', decision: 'approved' })).status, 400);
});

test('AI steps: notes are saved as a source, a step runs in the background with the cost cap, and reports when done', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const C = await boot({
    propose: async ({ sources, llm, previous }) => { await gate; assert.ok(Object.keys(sources).some((n) => n.startsWith('notes-'))); assert.equal(llm.spent, 0.42); return { bank: previous, added: 2, conflicts: [], dropped: [], headlines: [] }; },
    draft: async () => { throw new Error('not used'); },
  });
  assert.equal((await C.req('POST', '/api/resume/notes', { text: '' })).status, 400);
  const n = await C.req('POST', '/api/resume/notes', { text: 'Ran the release checklist every Friday.' });
  assert.equal(n.status, 200);
  assert.ok(fs.existsSync(path.join(C.dir, 'resume', 'notes', n.json().file)));
  const started = await C.req('POST', '/api/resume/run', { kind: 'propose' });
  assert.equal(started.status, 200, started.text);
  assert.equal(C.calls[0].capUsd, 2.5, 'the cap');
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'propose' })).status, 409, 'one at a time');
  assert.equal((await C.req('POST', '/api/resume/fact', { id: 'F8', decision: 'rejected' })).status, 409, 'no edits while it holds the bank');
  assert.match((await C.req('GET', '/resumes/build')).text, /data-run="running"/);
  release();
  for (let i = 0; i < 50 && (await C.req('GET', '/api/resume/run')).json().run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
  const run = (await C.req('GET', '/api/resume/run')).json().run;
  assert.equal(run.state, 'done');
  assert.match(run.message, /2 new fact\(s\) to review/);
  assert.equal(run.spent, 0.42);
  assert.ok(!fs.existsSync(lockFile(C.dir)), 'the lock is released');
  assert.match((await C.req('GET', '/resumes/build')).text, /Cost \$0\.42\./);
});

test('AI steps: a failure is reported with what it spent; a draft needs roles first', async () => {
  const C = await boot({ draft: async () => { throw new Error('the "lines" answer was cut off'); } });
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'nope' })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'draft' })).status, 200);
  for (let i = 0; i < 50 && (await C.req('GET', '/api/resume/run')).json().run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
  const run = (await C.req('GET', '/api/resume/run')).json().run;
  assert.equal(run.state, 'failed');
  assert.match(run.message, /cut off/);
  const w = workshop({ dir: C.dir, llm: () => ({ spent: 0 }), propose: null, draft: null });
  const b = C.bank(); b.goals.targetRoles = []; fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), JSON.stringify(b));
  assert.throws(() => w.start('draft'), /roles you are aiming for/);
});

test('the bank lock is shared with the command line: a change waits for a running step', async () => {
  const C = await boot();
  const w = workshop({ dir: C.dir });
  await withLock(C.dir, async () => {
    assert.throws(() => w.setGoals({ roles: ['QA Analyst'] }), /paid run/);
  });
  w.setGoals({ roles: ['QA Analyst'] });
});

test('review fixes: roles can be confirmed, identity saved, rewording keeps one line per place, a damaged notes list is refused', async () => {
  const C = await boot();
  const b0 = C.bank(); b0.roles.push({ id: 'help', employer: 'Help Co', title: 'Help Desk', start: '2020-01', end: '2021-01', location: '', kind: 'job', status: 'proposed' });
  fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), JSON.stringify(b0));
  const page = (await C.req('GET', '/resumes/build')).text;
  assert.match(page, /Jobs and schooling · 1 to review/);
  assert.match(page, /data-fact="role:help" data-decision="confirmed">Confirm/);
  assert.equal((await C.req('POST', '/api/resume/fact', { id: 'role:help', decision: 'confirmed' })).status, 200);
  assert.equal(C.bank().roles.find((r) => r.id === 'help').status, 'confirmed');

  assert.equal((await C.req('POST', '/api/resume/identity', { name: '  Sam   Sample ', headline: 'QA Analyst', contact: ['Dallas, TX', '', 'sam@example.com'] })).status, 200);
  assert.deepEqual(C.bank().identity, { ...C.bank().identity, name: 'Sam Sample', headlineDefault: 'QA Analyst', contact: ['Dallas, TX', 'sam@example.com'] });
  assert.equal((await C.req('POST', '/api/resume/identity', { name: '' })).status, 400);

  const t = C.bank().tracks.find((x) => x.id === 'qa');
  const [b1, b2] = t.bulletIds;
  const same = C.bank().lines.find((l) => l.id === b1).text;
  assert.equal((await C.req('POST', '/api/resume/reword', { id: b1, text: same })).status, 400, 'the same wording');
  assert.equal((await C.req('POST', '/api/resume/reword', { id: b1, text: `${same.toUpperCase()}!` })).status, 400, 'only case or punctuation');
  const sib = C.bank().lines.find((l) => l.id === b2).text;
  assert.equal((await C.req('POST', '/api/resume/reword', { id: b1, text: sib })).status, 200);
  const ids = C.bank().tracks.find((x) => x.id === 'qa').bulletIds;
  assert.equal(ids.filter((x) => x === b2).length, 1, 'never twice on one page');
  const multi = await C.req('POST', '/api/resume/reword', { id: t.headlineId, text: 'QA Analyst |\n## Not a heading' });
  assert.equal(C.bank().lines.find((l) => l.id === multi.json().id).text, 'QA Analyst | ## Not a heading', 'one line, whitespace collapsed');

  fs.writeFileSync(path.join(C.dir, 'resume', 'sources.json'), '[ "x", ');
  assert.equal((await C.req('POST', '/api/resume/notes', { text: 'More notes' })).status, 409);
  assert.equal(fs.readFileSync(path.join(C.dir, 'resume', 'sources.json'), 'utf8'), '[ "x", ', 'left for you to fix, not replaced');
});

test('notes files never overwrite each other, even saved in the same millisecond', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-notes-'));
  try {
    const w = workshop({ dir, now: () => new Date(NOW) });
    const a = w.addNotes('first'), b = w.addNotes('second');
    assert.notEqual(a.file, b.file);
    assert.equal(fs.readFileSync(path.join(dir, 'resume', 'notes', a.file), 'utf8'), 'first');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'resume', 'sources.json'), 'utf8')).length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
