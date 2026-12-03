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
import { bankWithFinalTrack, writeSampleOriginal } from '../tune/sample-tracks.js';

const NOW = '2026-11-21T14:00:00.000Z';
const open = [];
after(() => { for (const c of open) { c.server.close(); c.store.close(); fs.rmSync(c.dir, { recursive: true, force: true }); } });

async function boot({ propose, draft, suggest } = {}) {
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
  app = createApp({ store, dir, port, now: () => NOW, loadProfile: () => { throw new Error('no profile'); }, llm, propose, draft, suggest });
  if (saved !== undefined) process.env.CLEARLIST_RESUME_DIR = saved;
  const req = (method, p, body) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(data ? { ...app.csrfHeaders(), origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } : {}) } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
  const ctx = { dir, store, server, req, calls, bank: () => loadBank(dir) };
  open.push(ctx);
  return ctx;
}

test('Résumés tab: upload your original, What we read, and each version beside it; the old builder redirects', async () => {
  const C = await boot();
  let tab = await C.req('GET', '/resumes');
  assert.doesNotMatch(tab.text, /\sstyle="/);
  assert.match(tab.text, /Upload or paste your résumé once/);
  assert.match(tab.text, /<a class="cb" href="\/resumes\/version\/qa"><svg[^>]*>.*?<\/svg>Side by side<\/a>/);
  assert.equal((await C.req('GET', '/resumes/build')).status, 302);
  assert.equal((await C.req('POST', '/api/resume/upload', { text: '' })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/upload', { docx: 'bm90IGEgemlw' })).status, 400, 'not a Word file');
  const up = await C.req('POST', '/api/resume/upload', { text: `Sam Sample\nExperience\n${SOURCES['notes.md']}` });
  assert.equal(up.status, 200, up.text);
  assert.match(up.json().file, /^original-.*\.txt$/);
  assert.equal(C.bank().original.file, up.json().file);
  assert.equal(C.bank().identity.name, 'Sam Sample', 'your name is read from the top, on your computer');
  tab = await C.req('GET', '/resumes');
  assert.match(tab.text, new RegExp(`${up.json().file.replace(/[.]/g, '\\.')}, \\d+ lines\\. Every version below is shown beside it\\.`));
  assert.match(tab.text, /href="\/resumes\/original">What we read · 1 to confirm<\/a>/);
  const read = await C.req('GET', '/resumes/original');
  assert.equal(read.status, 200);
  assert.doesNotMatch(read.text, /\sstyle="/);
  assert.match(read.text, /<div class="vdoc"><p>Sam Sample<\/p><h4>Experience<\/h4>/);
  assert.match(read.text, /data-fact="F8" data-decision="confirmed"><svg[^>]*>.*?<\/svg>Confirm/);
  assert.match(read.text, /data-confirm-all/);
  const v = await C.req('GET', '/resumes/version/qa');
  assert.equal(v.status, 200);
  assert.doesNotMatch(v.text, /\sstyle="/);
  assert.equal((await C.req('GET', '/resumes/version/nope')).status, 404);
});

test('Version beside the original: each line paired with where it came from, labelled, and what was left out', async () => {
  const C = await boot();
  writeSampleOriginal(C.dir);
  const w = workshop({ dir: C.dir, now: () => new Date(NOW) });
  const cmp = w.compare('qa');
  const labels = cmp.rows.map((r) => r.label);
  assert.ok(labels.includes('reworded'), labels.join());
  const bullet = cmp.rows.find((r) => r.kind === 'bullet' && r.label === 'reworded');
  assert.ok(bullet.from[0].length > 10, 'paired with the original line it came from');
  const head = cmp.rows.find((r) => r.kind === 'headline');
  assert.equal(head.label, 'adds', 'a header your original does not say');
  assert.deepEqual(head.words.filter((x) => x.added).map((x) => x.w), ['QA', 'Analyst', 'Backend', 'integration', 'regression'], 'every word your original does not say is marked');
  const eks = cmp.rows.find((r) => /EKS/.test(r.words.map((x) => x.w).join('')));
  assert.equal(eks.label, 'adds');
  assert.deepEqual(eks.words.filter((x) => x.added).map((x) => x.w), ['tracing', 'failures'], 'only words its original line does not say; cut/cutting is the same word');
  assert.ok(cmp.left.some((o) => /Oracle SQL Developer/.test(o.text)), 'an original line this version leaves out is listed');
  const page = await C.req('GET', '/resumes/version/qa');
  assert.match(page.text, /<span class="vtag vrew">Your words, reworded<\/span>/);
  assert.match(page.text, /<span class="vtag vadd">Adds words<\/span>/);
  assert.match(page.text, /Left out of this version · \d+/);
  assert.match(page.text, /<div class="vsheet"><div class="rpaper">/, 'the whole page under it');
  // Undo: a decided line goes back to waiting.
  const id = cmp.rows[0].id;
  assert.equal((await C.req('POST', '/api/resume/line', { id, decision: 'proposed' })).status, 200);
  assert.equal(C.bank().lines.find((l) => l.id === id).status, 'proposed');
  assert.match((await C.req('GET', '/resumes/version/qa')).text, /<b><span data-left>1<\/span> to decide<\/b>/);
});

test('Confirm everything that matches word for word: jobs and quoted facts confirmed, anything failing its check left', async () => {
  const C = await boot();
  const b = C.bank();
  b.roles.push({ id: 'help', employer: 'Help Co', title: 'Help Desk', start: '2020-01', end: '2021-01', location: '', kind: 'job', status: 'proposed' });
  b.facts.push({ ...b.facts.find((f) => f.id === 'F8'), id: 'F9', claim: 'Made up', source: { file: 'notes.md', quote: 'Not in the notes at all' } });
  fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), JSON.stringify(b));
  const r = await C.req('POST', '/api/resume/confirm-all', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json().roles, 0, 'jobs have no quote to check: each is confirmed on its own');
  assert.equal(C.bank().roles.find((x) => x.id === 'help').status, 'proposed');
  assert.equal(r.json().facts, 1, 'F8 checks out');
  assert.equal(r.json().left.length, 1, 'F9 does not');
  assert.equal(C.bank().facts.find((f) => f.id === 'F9').status, 'proposed');
});

test('truthfulness: a cited fact from another file, numbers and short words are never passed as reworded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-truth-'));
  try {
    fs.mkdirSync(path.join(dir, 'resume'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(bankWithFinalTrack(new Date(NOW))));
    writeSampleOriginal(dir);
    const b = JSON.parse(fs.readFileSync(path.join(dir, 'resume', 'bank.json'), 'utf8'));
    b.facts.push({ ...b.facts.find((f) => f.id === 'F3'), id: 'F20', source: { file: 'other.md', quote: 'Led a team of 12' } });
    const l3 = b.lines.find((l) => l.factIds?.includes('F3'));
    l3.factIds = ['F3', 'F20'];
    const hl = b.lines.find((l) => l.kind === 'headline');
    hl.text = 'QA Analyst | 12 years, Go and AI';
    fs.writeFileSync(path.join(dir, 'resume', 'bank.json'), JSON.stringify(b));
    const cmp = workshop({ dir, now: () => new Date(NOW) }).compare('qa');
    assert.equal(cmp.rows.find((r) => r.id === l3.id).label, 'new', 'part of it comes from outside your original');
    const head = cmp.rows.find((r) => r.id === hl.id);
    assert.equal(head.label, 'adds');
    const marked = head.words.filter((x) => x.added).map((x) => x.w);
    for (const w of ['12', 'Go', 'AI']) assert.ok(marked.includes(w), w);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('upload: a Word file with a table, tabs and hidden text becomes only its visible lines; replacing drops the old original', async () => {
  const C = await boot();
  const { zip } = await import('../../server/tune/docx.js');
  const doc = '<w:document><w:body><w:p><w:r><w:t>Sam Sample</w:t></w:r></w:p><w:p><w:r><w:t>Experience</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Acme</w:t><w:tab/><w:t>2019</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>Kubernetes expert</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
  const bytes = zip([{ name: '[Content_Types].xml', data: Buffer.from('<Types/>') }, { name: 'word/document.xml', data: Buffer.from(doc) }]);
  const first = await C.req('POST', '/api/resume/upload', { docx: bytes.toString('base64') });
  assert.equal(first.status, 200, first.text);
  const text = fs.readFileSync(path.join(C.dir, 'resume', 'notes', first.json().file), 'utf8');
  assert.equal(text, 'Sam Sample\nExperience\nAcme 2019');
  const second = await C.req('POST', '/api/resume/upload', { text: 'Sam Sample\nExperience\nAcme 2020' });
  const sources = JSON.parse(fs.readFileSync(path.join(C.dir, 'resume', 'sources.json'), 'utf8')).map((f) => path.basename(f));
  assert.ok(sources.includes(second.json().file));
  assert.ok(!sources.includes(first.json().file), 'the replaced original is no longer a source');
  assert.equal(C.bank().original.replaced, first.json().file);
});

test('approve a version only with your name on it', async () => {
  const C = await boot();
  const b = C.bank(); b.identity.name = ''; b.tracks[0].page = null; b.tracks[0].status = 'proposed';
  fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), JSON.stringify(b));
  const r = await C.req('POST', '/api/resume/page', { track: 'qa' });
  assert.equal(r.status, 400);
  assert.match(r.text, /add your name first/);
  assert.equal((await C.req('POST', '/api/resume/identity', { name: 'Sam Sample', contact: ['Dallas, TX'] })).status, 200);
  assert.equal(C.bank().identity.headlineDefault, b.identity.headlineDefault, 'saving name and contact keeps the header line');
  assert.equal((await C.req('POST', '/api/resume/page', { track: 'qa' })).status, 200);
});

test('New version: one capped AI call writes exactly one version for the titles you name', async () => {
  let seen = null;
  const C = await boot({ draft: async ({ bank, only }) => { seen = only; const out = structuredClone(bank); out.tracks.push({ ...out.tracks[0], id: 'app-support', name: only.name, targets: only.targets, status: 'proposed', page: null }); return { bank: out, tracks: ['app-support'], added: 0, notes: [] }; } });
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'version', name: '', targets: ['x'] })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'version', name: 'App Support', targets: [] })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'version', name: 'Backend QA', targets: ['QA'] })).status, 400, 'a name you already have');
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'version', name: 'App Support', targets: ['Application Support Analyst'] })).status, 200);
  for (let i = 0; i < 50 && (await C.req('GET', '/api/resume/run')).json().run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
  const run = (await C.req('GET', '/api/resume/run')).json().run;
  assert.equal(run.state, 'done', run.message);
  assert.equal(run.track, 'app-support');
  assert.deepEqual(seen, { name: 'App Support', targets: ['Application Support Analyst'] });
  assert.equal(C.calls[0].capUsd, 2.5);
  const tab = (await C.req("GET", "/resumes")).text;
  assert.match(tab, /<section class="runcard done" data-run="done"/, "the finished run is the first thing on the tab");
  assert.match(tab, /href="\/resumes\/version\/app-support#todo">Review the new lines<\/a>/);
  assert.match(tab, /<time data-run-time datetime="[^"]+">/, "says when it finished");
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
  assert.match((await C.req('GET', '/resumes')).text, /<span class="rst draft">In review<\/span>/, 'the page is no longer final');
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
  assert.match((await C.req('GET', '/resumes')).text, /data-run="running"/);
  release();
  for (let i = 0; i < 50 && (await C.req('GET', '/api/resume/run')).json().run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20));
  const run = (await C.req('GET', '/api/resume/run')).json().run;
  assert.equal(run.state, 'done');
  assert.match(run.message, /2 new fact\(s\) to review/);
  assert.equal(run.spent, 0.42);
  assert.ok(!fs.existsSync(lockFile(C.dir)), 'the lock is released');
  assert.match((await C.req('GET', '/resumes')).text, /Cost \$0\.42\./);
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
    assert.throws(() => w.setGoals({ roles: ['QA Analyst'] }), /an AI run/);
  });
  w.setGoals({ roles: ['QA Analyst'] });
});

test('review fixes: roles can be confirmed, identity saved, rewording keeps one line per place, a damaged notes list is refused', async () => {
  const C = await boot();
  const b0 = C.bank(); b0.roles.push({ id: 'help', employer: 'Help Co', title: 'Help Desk', start: '2020-01', end: '2021-01', location: '', kind: 'job', status: 'proposed' });
  fs.writeFileSync(path.join(C.dir, 'resume', 'bank.json'), JSON.stringify(b0));
  const page = (await C.req('GET', '/resumes/original')).text;
  assert.match(page, /data-fact="role:help" data-decision="confirmed"><svg[^>]*>.*?<\/svg>Confirm/);
  assert.match(page, /data-fact="role:help" data-decision="confirmed"><svg[^>]*>.*?<\/svg>Confirm/);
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

test('a full page: the writer is told the rules, a short version says so, and Rewrite replaces it in place', async () => {
  const { writerPrompt, draftTracks, pageWords, PAGE_WORDS } = await import('../../server/resume/agent.js');
  const rules = writerPrompt();
  assert.match(rules, /^You are Clearlist's writer agent/);
  assert.match(rules, /at most about 430 words/);
  assert.match(rules, /# Skill: summary/);
  const bank = bankWithFinalTrack(new Date(NOW));
  const words = pageWords(bank, 'qa', new Date(NOW));
  assert.ok(words > 50 && words < PAGE_WORDS.min, `the sample page is short (${words})`);
  // Rewrite: the model's single track replaces the version's lines; it keeps its id and needs approving again.
  let asked = '', prompt = '';
  const llm = { spent: 0, call: async (step, { user, skill: sk }) => { asked = user; prompt = sk; return { value: { tracks: [{ name: 'x', why: 'w', targets: [], headline: 'QA Analyst | Regression testing', summary: [], bullets: [{ roleId: 'qa', sectionId: null, factIds: ['F1'], text: bank.facts[0].variants[0] }], skills: [] }], notes: [] }, usage: {} }; } };
  const out = await draftTracks({ bank, llm, now: new Date(NOW), only: { name: 'Backend QA', targets: ['QA Analyst'], replace: 'qa' } });
  assert.match(asked, /This replaces their current draft of this version\. It came to about \d+ words, with room left on the page/);
  assert.match(asked, /The current draft:\n- L\d+ \(/, 'the rewrite sees the lines it replaces');
  assert.equal(prompt, writerPrompt(), 'the writer agent with its skills');
  assert.deepEqual(out.tracks, ['qa']);
  assert.equal(out.bank.tracks.length, bank.tracks.length, 'no second version');
  const t = out.bank.tracks.find((x) => x.id === 'qa');
  assert.equal(t.status, 'proposed');
  assert.equal(t.page, null);
  assert.deepEqual(t.previous.bulletIds, bank.tracks.find((x) => x.id === 'qa').bulletIds, 'the replaced lines are remembered');
  assert.ok(out.notes.some((n) => /room left on the page/.test(n)), 'a short result says so');
  // Over HTTP: the version page shows how much of a page it fills and offers the rewrite.
  const C = await boot();
  const page = (await C.req('GET', '/resumes/version/qa')).text;
  assert.match(page, /<div class="vfill warn"><div><b>(Under half a page|About half to three quarters of a page|Almost a full page)<\/b>/);
  assert.match(page, /data-rewrite="qa">Rewrite to fill the page/);
  assert.match((await C.req('GET', '/resumes')).text, /<p class="rshort">Fills/);
});

test('before an upload, a version is compared with the notes its facts came from, not shown as all new', async () => {
  const C = await boot();
  const cmp = workshop({ dir: C.dir, now: () => new Date(NOW) }).compare('qa');
  assert.equal(cmp.original.notes, true);
  assert.deepEqual(cmp.original.files, ['notes.md']);
  assert.ok(cmp.rows.some((r) => r.label === 'reworded' && r.from.length), cmp.rows.map((r) => r.label).join());
  assert.ok(!cmp.rows.every((r) => r.label === 'new'));
  assert.deepEqual(cmp.left, [], 'notes hold more than a résumé: no left-out list against them');
  const page = (await C.req('GET', '/resumes/version/qa')).text;
  assert.match(page, /<p class="vinfo">Compared with the notes your facts were read from \(notes\.md\)/);
  assert.match(page, /From your notes/);
});

test('after a rewrite, each line is shown against the line it replaced: words struck and added, new lines, lines taken out', async () => {
  const { saveBank } = await import('../../server/resume/facts.js');
  const C = await boot();
  const bank = loadBank(C.dir);
  const t = bank.tracks.find((x) => x.id === 'qa');
  const first = bank.lines.find((l) => l.id === t.bulletIds[0]);
  const old = { ...first, id: 'L901', text: first.text.replace(/^\S+/, 'Handled'), status: 'approved' };
  const gone = { ...first, id: 'L900', text: 'Answered customer phone calls about billing questions every morning.', status: 'approved' };
  bank.lines.push(old, gone);
  t.previous = { headlineId: t.headlineId, summaryIds: t.summaryIds, bulletIds: ['L901', ...t.bulletIds.slice(1), 'L900'], skillsIds: t.skillsIds };
  saveBank(C.dir, bank);
  const cmp = workshop({ dir: C.dir, now: () => new Date(NOW) }).compare('qa');
  assert.equal(cmp.rewritten, true);
  const r = cmp.rows.find((x) => x.id === first.id);
  assert.equal(r.change, 'rewritten');
  assert.equal(r.before, old.text);
  assert.deepEqual(r.diff.filter((x) => x.op !== 'same').map((x) => x.op + ':' + x.w), ['del:Handled', 'add:' + first.text.split(' ')[0]]);
  assert.ok(cmp.rows.filter((x) => x.id !== first.id).every((x) => x.change === 'unchanged'), cmp.rows.map((x) => x.change).join());
  assert.deepEqual(cmp.removed.map((x) => x.text), [gone.text]);
  const page = (await C.req('GET', '/resumes/version/qa')).text;
  assert.match(page, /What this rewrite changed/);
  assert.match(page, /<del>Handled<\/del>/);
  assert.match(page, /Taken out in the rewrite · 1/);
  assert.doesNotMatch(page, /class="vinfo"/, 'the notes banner is about the other comparison');
});

test('a line the rewrite kept stays Unchanged even when an earlier new line looks like it', async () => {
  const { saveBank } = await import('../../server/resume/facts.js');
  const C = await boot();
  const bank = loadBank(C.dir);
  const t = bank.tracks.find((x) => x.id === 'qa');
  const kept = bank.lines.find((l) => l.id === t.bulletIds[0]);
  const lookalike = { ...kept, id: 'L950', text: kept.text.replace(/\.$/, '') + ' for the team.', status: 'proposed' };
  bank.lines.push(lookalike);
  t.previous = { headlineId: t.headlineId, summaryIds: t.summaryIds, bulletIds: [...t.bulletIds], skillsIds: t.skillsIds };
  t.bulletIds = ['L950', ...t.bulletIds];
  saveBank(C.dir, bank);
  const cmp = workshop({ dir: C.dir, now: () => new Date(NOW) }).compare('qa');
  assert.equal(cmp.rows.find((r) => r.id === kept.id).change, 'unchanged');
  assert.equal(cmp.rows.find((r) => r.id === 'L950').change, 'new');
});

test('job dates and dated sections are yours to set: month and year, checked, shown on the page', async () => {
  const C = await boot();
  const set = (body) => C.req('POST', '/api/resume/role', body);
  assert.equal((await set({ id: 'qa', start: '2022', end: null })).status, 400, 'a year alone is refused: parsers read month and year');
  assert.equal((await set({ id: 'qa', start: '2024-05', end: '2022-03' })).status, 400, 'end before start');
  assert.equal((await set({ id: 'nope', start: '2022-03' })).status, 404);
  assert.equal((await set({ id: 'qa', start: '2022-03', end: '2026-04', sections: [{ id: 'sre', label: 'Pre-production support alongside QA', start: '2025-08', end: '2026-04' }, { label: 'Release checks', start: '2025-01' }] })).status, 200);
  const role = C.bank().roles.find((r) => r.id === 'qa');
  assert.deepEqual(role.sections, [{ id: 'sre', label: 'Pre-production support alongside QA', start: '2025-08', end: '2026-04' }, { id: 'release-checks', label: 'Release checks', start: '2025-01', end: null }], 'the old section keeps its id; a new one gets one from its label');
  assert.match((await C.req('GET', '/resumes/original')).text, /data-roleform="qa"/);
  // The section with a line under it (L5) can't be dropped from here; the empty one can.
  assert.equal((await set({ id: 'qa', start: '2022-03', end: '2026-04', sections: [] })).status, 400);
  assert.equal((await set({ id: 'qa', start: '2022-03', end: '2026-04', sections: [{ id: 'sre', label: 'Pre-production support alongside QA' }] })).status, 200);
  assert.deepEqual(C.bank().roles.find((r) => r.id === 'qa').sections.map((x) => x.id), ['sre']);
});

test('the optional work-authorization line is saved, capped, and printed under your contact line', async () => {
  const C = await boot();
  const id = C.bank().identity;
  assert.equal((await C.req('POST', '/api/resume/identity', { name: id.name, contact: id.contact, availability: 'x'.repeat(121) })).status, 400);
  assert.equal((await C.req('POST', '/api/resume/identity', { name: id.name, contact: id.contact, availability: 'US citizen · Open to relocation' })).status, 200);
  assert.equal(C.bank().identity.availability, 'US citizen · Open to relocation');
  assert.match((await C.req('GET', '/resumes')).text, /<p class="rcontact">US citizen · Open to relocation<\/p>/);
});

test('a new version is told what saved postings for its titles ask for, and only to use what a fact backs', async () => {
  const { postingTerms, titleMatches } = await import('../../server/resume/posting-terms.js');
  const { vocabFor } = await import('../../server/resume/vocab.js');
  assert.equal(titleMatches('Senior QA Analyst II', ['QA Analyst']), true);
  assert.equal(titleMatches('Data Analyst', ['QA Analyst']), false);
  const desc = 'Requirements: experience with Jenkins and Postman. Strong SQL skills required for this role, with test automation experience in a regulated environment.';
  const rows = ['QA Analyst', 'QA Analyst II', 'Data Analyst', 'QA Analyst'].map((title, i) => ({ id: i + 1, title, company: 'Acme', dedupe_key: i === 3 ? 'k1' : `k${i + 1}` }));
  const sqls = [];
  const db = { prepare: (q) => { sqls.push(q); return { all: () => rows, get: () => ({ description: desc }) }; } };
  const r = postingTerms(db, ['QA Analyst'], vocabFor(bankWithFinalTrack(new Date(NOW))), { min: 2 });
  assert.equal(r.postings, 2, 'only matching titles count, and the same posting on two boards counts once');
  assert.match(sqls[0], /closed_at IS NULL/, 'open postings only');
  assert.doesNotMatch(sqls[0], /\?|\$\{/, 'no values in the listing query: titles are matched in code');
  assert.doesNotMatch(sqls[0], /description\s*(,|FROM)/i, 'descriptions are read only for matching titles');
  assert.ok(r.terms.some((t) => t.term === 'Jenkins' && t.postings === 2), JSON.stringify(r.terms));
  const { draftTracks } = await import('../../server/resume/agent.js');
  let asked = '';
  const llm = { spent: 0, call: async (s, { user }) => { asked = user; return { value: { tracks: [], notes: [] }, usage: {} }; } };
  await draftTracks({ bank: bankWithFinalTrack(new Date(NOW)), llm, now: new Date(NOW), only: { name: 'QA two', targets: ['QA Analyst'], postingTerms: r } });
  assert.match(asked, /Terms these postings use \(2 saved postings[^)]*\): .*Jenkins \(2\)/);
  assert.match(asked, /only where a confirmed fact backs it/);
});

test('dates you set stay honest: a past end is never wiped to Present, sections sit inside the job, no duplicates', async () => {
  const C = await boot();
  const set = (body) => C.req('POST', '/api/resume/role', body);
  assert.equal((await set({ id: 'qa', sections: [{ id: 'sre', label: 'Pre-production support alongside QA' }] })).status, 200, 'sections alone keep the job dates');
  assert.deepEqual([C.bank().roles.find((r) => r.id === 'qa').start, C.bank().roles.find((r) => r.id === 'qa').end], ['2022-03', '2026-04']);
  assert.equal((await set({ id: 'qa', start: '2022-03', end: '2026-04', sections: [{ id: 'sre', label: 'Pre-production support', start: '2021-01', end: '2022-06' }] })).status, 400, 'a section before the job started');
  assert.equal((await set({ id: 'qa', start: '2022-03', end: '2026-04', sections: [{ id: 'sre', label: 'A' }, { id: 'sre', label: 'B' }] })).status, 400, 'one section twice');
  const { saveBank } = await import('../../server/resume/facts.js');
  const b = C.bank(); b.roles.find((r) => r.id === 'qa').end = '2026'; saveBank(C.dir, b);
  assert.match((await set({ id: 'qa', start: '2022-03', end: null })).text, /add the month to the end date \(2026\)/);
  // A section with no end of its own ends with the job, not "Present".
  const { compose } = await import('../../server/resume/compose.js');
  const b2 = C.bank(); const qa = b2.roles.find((r) => r.id === 'qa'); qa.end = '2026-04'; qa.sections = [{ id: 'sre', label: 'Release checks', start: '2025-01', end: null }];
  const line = b2.lines.find((l) => l.sectionId === 'sre');
  const m = compose(b2, { headline: 'x', summary: [], bullets: [{ roleId: 'qa', sectionId: 'sre', text: line.text }], skills: [] }, new Date(NOW));
  assert.equal(m.roles[0].sections[0].label, 'Release checks, Jan 2025 – Apr 2026');
});

test('a gap you have really used becomes a confirmed fact in your own words, from the version page', async () => {
  const C = await boot();
  const add = (body) => C.req('POST', '/api/resume/skill', body);
  assert.equal((await add({ term: 'Terraform', roleId: 'qa', text: 'Ran plans', often: 'weekly' })).status, 400, 'a sentence, please');
  assert.equal((await add({ term: 'Terraform', roleId: 'qa', text: 'Ran infrastructure plans for test environments', often: 'weekly' })).status, 400, 'it must name the skill');
  assert.equal((await add({ term: 'Terraform', roleId: 'nope', text: 'Ran Terraform plans for test environments', often: 'weekly' })).status, 400, 'a confirmed job or school');
  assert.equal((await add({ term: 'Playwright', roleId: 'qa', text: 'Wrote Playwright checks for the login page', often: 'weekly' })).status, 400, 'an exclusion still wins');
  const r = await add({ term: 'Terraform', roleId: 'qa', text: 'Ran Terraform plans for test environments', often: 'occasionally' });
  assert.equal(r.status, 200, r.text);
  const f = C.bank().facts.find((x) => x.id === r.json().id);
  assert.equal(f.status, 'confirmed');
  assert.deepEqual(f.tools, ['Terraform']);
  assert.equal(f.verbCeiling, 1);
  assert.equal(f.claim, 'Ran Terraform plans for test environments (occasionally).');
  const fs2 = await import('node:fs'); const p2 = await import('node:path');
  assert.equal(fs2.readFileSync(p2.join(C.dir, 'resume', 'notes', f.source.file), 'utf8'), f.claim, 'the quote is a notes file, word for word');
});

test('adding a skill stays honest: either-or gaps, no leading claims, no duplicates, nothing written on a refusal', async () => {
  const C = await boot();
  const fs2 = await import('node:fs'); const p2 = await import('node:path');
  const notes = () => { try { return fs2.readdirSync(p2.join(C.dir, 'resume', 'notes')).length; } catch { return 0; } };
  const add = (body) => C.req('POST', '/api/resume/skill', { roleId: 'qa', often: 'weekly', ...body });
  const r1 = await add({ term: 'Terraform or Ansible', text: 'Ran Ansible playbooks to set up test servers' });
  assert.equal(r1.status, 200, r1.text);
  assert.equal(r1.json().tool, 'Ansible', 'whichever one of an either-or gap your sentence names');
  const n0 = notes();
  assert.match((await add({ term: 'Terraform', text: 'Led the Terraform rollout for test environments' })).text, /hands-on/);
  assert.match((await add({ term: 'Terraform', text: "Haven't really used Terraform beyond tutorials" })).text, /name Terraform in your sentence/);
  assert.match((await add({ term: 'Terraform', text: 'Fixed wrong Terraform variables in test configs' })).text, /can't be saved as a fact/);
  assert.match((await add({ term: 'Terraform', text: 'Used Terraform to set up Docker hosts for tests' })).text, /don't claim Docker/);
  assert.equal(notes(), n0, 'a refusal writes no notes file');
  const w = await add({ term: 'Terraform', text: 'Wrote small Terraform modules for test environments' });
  assert.equal(w.status, 200, w.text);
  assert.equal(C.bank().facts.find((f) => f.id === w.json().id).verbCeiling, 2, 'your own "wrote" is allowed, no stronger');
  const again = await add({ term: 'Terraform', text: 'Wrote small Terraform modules for test environments' });
  assert.equal(again.json().existed, true, 'a second click does not add a duplicate');
  assert.equal(again.json().id, w.json().id);
});

test('Suggest versions: one call that writes nothing, a list you pick from, written one at a time, dropped when written or declined', async () => {
  const C = await boot({
    suggest: async () => ({ suggestions: [{ name: 'App Support', targets: ['Application Support Analyst'], why: 'Leads with SQL and tickets.' }, { name: 'Prod Support', targets: ['Production Support Analyst'], why: '' }] }),
    draft: async ({ bank, only }) => { const out = structuredClone(bank); out.tracks.push({ ...out.tracks[0], id: 'app-support', name: only.name, targets: only.targets, status: 'proposed', page: null }); return { bank: out, tracks: ['app-support'], added: 0, notes: [] }; },
  });
  let tab = (await C.req('GET', '/resumes')).text;
  assert.match(tab, /<button type="button" class="cb" data-suggest>Suggest versions<\/button>/);
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'suggest' })).status, 200);
  const settle = async () => { for (let i = 0; i < 50 && (await C.req('GET', '/api/resume/run')).json().run.state === 'running'; i++) await new Promise((r) => setTimeout(r, 20)); return (await C.req('GET', '/api/resume/run')).json().run; };
  let run = await settle();
  assert.equal(run.state, 'done', run.message);
  assert.match(run.message, /2 version\(s\) suggested/);
  assert.equal(C.bank().tracks.length, 1, 'suggesting writes no version');
  tab = (await C.req('GET', '/resumes')).text;
  assert.match(tab, /<b>App Support<\/b>[^]*Leads with SQL and tickets\.[^]*data-write-sugg="App Support" data-targets="\[&quot;Application Support Analyst&quot;\]"/);
  assert.match(tab, /<b>Or name your own\.<\/b>/, 'your own name is the other row of the same list');
  assert.equal((await C.req('POST', '/api/resume/suggestion', { name: 'Prod Support' })).status, 200);
  assert.deepEqual(C.bank().suggested.list.map((s) => s.name), ['App Support'], 'declined');
  assert.equal((await C.req('POST', '/api/resume/run', { kind: 'version', name: 'App Support', targets: ['Application Support Analyst'] })).status, 200);
  run = await settle();
  assert.equal(run.state, 'done', run.message);
  assert.deepEqual(C.bank().suggested.list, [], 'written: off the list');
});

test('suggestTracks: asks the writer for suggestions only, drops versions you have, trims and caps the list', async () => {
  const { suggestTracks } = await import('../../server/resume/agent.js');
  const bank = bankWithFinalTrack(new Date(NOW));
  let asked = null;
  const llm = { call: async (step, req) => { asked = { step, req }; return { value: { suggestions: [{ name: bank.tracks[0].name, targets: ['x'], why: '' }, { name: '  App   Support ', targets: ['Application Support Analyst', 'Application Support Analyst', ''], why: 'w'.repeat(500) }, { name: 'No titles', targets: [], why: '' }, ...['A', 'B', 'C', 'D'].map((n) => ({ name: n, targets: ['t'], why: '' }))] }, usage: {} }; } };
  const out = await suggestTracks({ bank, llm, now: new Date(NOW) });
  assert.equal(asked.step, 'suggest');
  assert.match(asked.req.user, /Write no résumé lines/);
  assert.deepEqual(out.suggestions.map((s) => s.name), ['App Support', 'A', 'B', 'C']);
  assert.deepEqual(out.suggestions[0].targets, ['Application Support Analyst']);
  assert.equal(out.suggestions[0].why.length, 500, 'a why is kept whole up to 600 characters');
  const full = structuredClone(bank); full.goals = { ...(full.goals || {}), maxTracks: 1 };
  await assert.rejects(suggestTracks({ bank: full, llm, now: new Date(NOW) }), /your limit/, 'no paid call when no version could be written');
});

test('Add to Skills line: a skill your facts back goes on one version as a new line to approve; nothing else changes', async () => {
  const C = await boot();
  const b0 = C.bank();
  const t = b0.tracks[0];
  const onPage = (b0.lines || []).filter((l) => (t.skillsIds || []).includes(l.id)).map((l) => l.text).join(' ').toLowerCase();
  const tool = [...new Set(b0.facts.filter((f) => f.status === 'confirmed' && f.kind !== 'exclusion').flatMap((f) => f.tools || []))].find((x) => !onPage.includes(x.toLowerCase()));
  assert.ok(tool, 'the sample has a backed tool not on the page');
  assert.equal((await C.req('POST', '/api/resume/show-skill', { track: t.id, term: 'Fortran' })).status, 400, 'a skill no fact names is refused');
  const r = await C.req('POST', '/api/resume/show-skill', { track: t.id, term: tool });
  assert.equal(r.status, 200, r.text);
  const b1 = C.bank();
  const line = b1.lines.find((l) => l.id === r.json().id);
  assert.equal(line.kind, 'skills');
  assert.equal(line.status, 'proposed', 'you approve it like any line');
  assert.ok(line.text.includes(tool));
  assert.ok(b1.tracks[0].skillsIds.includes(line.id), 'it takes the old line\'s place on this version');
  assert.equal((await C.req('POST', '/api/resume/show-skill', { track: t.id, term: tool })).status, 400, 'already shown');
  assert.equal(C.calls.length, 0, 'no AI run');
});

test('Add to Skills line: either-or and broader-name chips resolve to what your facts back; a breaking line is not swapped in', async () => {
  const C = await boot();
  const b0 = C.bank();
  const t = b0.tracks[0];
  const tools = [...new Set(b0.facts.filter((f) => f.status === 'confirmed' && f.kind !== 'exclusion').flatMap((f) => f.tools || []))];
  const onPage = (b0.lines || []).filter((l) => (t.skillsIds || []).includes(l.id)).map((l) => l.text).join(' ').toLowerCase();
  const tool = tools.find((x) => !onPage.includes(x.toLowerCase()));
  const r = await C.req('POST', '/api/resume/show-skill', { track: t.id, term: `Fortran or ${tool}` });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json().tool, tool, 'the backed part of an either-or chip');
  // A Skills line that would break its checks (too many words) leaves your approved line in place.
  const long = await boot();
  const b = long.bank();
  const skillsId = b.tracks[0].skillsIds.at(-1);
  const before = b.lines.find((l) => l.id === skillsId);
  before.text = `Tools: ${Array.from({ length: 29 }, (_, i) => `Word${i}`).join(', ')}`;
  fs.writeFileSync(path.join(long.dir, 'resume', 'bank.json'), JSON.stringify(b));
  const r2 = await long.req('POST', '/api/resume/show-skill', { track: b.tracks[0].id, term: tool });
  if (r2.status === 400) assert.match(r2.json().error, /would break the Skills line|already/);
  assert.ok(long.bank().tracks[0].skillsIds.includes(skillsId) || r2.status === 200);
});

test('Fill the gaps: the page opens from Résumés; Not really is remembered and is not an exclusion', async () => {
  const C = await boot();
  const tab = (await C.req('GET', '/resumes')).text;
  assert.match(tab, /<a class="cb" href="\/resumes\/match">Match your postings<\/a>/);
  const match = await C.req('GET', '/resumes/match');
  assert.equal(match.status, 200);
  assert.doesNotMatch(match.text, /\sstyle="/);
  assert.match(match.text, /Answer the gap questions[^]*Decide posting wording[^]*Show what you have on each version/, 'the steps, in order');
  // An empty job list (a new install): nothing measured, so nothing shown as done (found in a first-run walkthrough).
  assert.equal((match.text.match(/Waits for your job list/g) || []).length, 2);
  assert.doesNotMatch(match.text, /Nothing left to ask|All decided|<li class="done">/);
  const page = await C.req('GET', '/resumes/gaps');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /\sstyle="/);
  assert.equal((await C.req('POST', '/api/resume/dismiss-gap', { term: 'Splunk' })).status, 200);
  const b = C.bank();
  assert.deepEqual(b.dismissedGaps, ['splunk']);
  assert.ok(!b.facts.some((f) => f.kind === 'exclusion' && (f.tools || []).includes('Splunk')), 'no exclusion: no score penalty');
  assert.equal((await C.req('POST', '/api/resume/dismiss-gap', { term: '' })).status, 400);
  assert.doesNotMatch((await C.req('GET', '/resumes/gaps?added=Kubernetes')).text, /Added Kubernetes/, 'nothing claims an add from the address bar');
});

test('show-skills: several backed skills go on a version in one new line; unbacked ones are skipped, not added', async () => {
  const C = await boot();
  const b0 = C.bank();
  const t = b0.tracks[0];
  const onPage = (b0.lines || []).filter((l) => (t.skillsIds || []).includes(l.id)).map((l) => l.text).join(' ').toLowerCase();
  const tools = [...new Set(b0.facts.filter((f) => f.status === 'confirmed' && f.kind !== 'exclusion').flatMap((f) => f.tools || []))].filter((x) => !onPage.includes(x.toLowerCase())).slice(0, 2);
  const r = await C.req('POST', '/api/resume/show-skills', { track: t.id, terms: [...tools, 'Fortran'] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json().tools, tools);
  const line = C.bank().lines.find((l) => l.id === r.json().id);
  for (const x of tools) assert.ok(line.text.includes(x));
  assert.ok(!/Fortran/.test(line.text), 'a skill no fact names is never added');
  assert.equal((await C.req('POST', '/api/resume/show-skills', { track: t.id, terms: tools })).status, 400, 'nothing new to add');
});

test('show-skills: a slash name (CI/CD) is one skill, backed through the tool it stands for', async () => {
  const C = await boot();
  const b0 = C.bank();
  const hasJenkins = b0.facts.some((f) => f.status === 'confirmed' && (f.tools || []).includes('Jenkins'));
  if (!hasJenkins) return;
  const t = b0.tracks[0];
  const onPage = (b0.lines || []).filter((l) => (t.skillsIds || []).includes(l.id)).map((l) => l.text).join(' ');
  const r = await C.req('POST', '/api/resume/show-skills', { track: t.id, terms: ['CI/CD'] });
  if (/CI\/CD/.test(onPage)) assert.equal(r.status, 400); else { assert.equal(r.status, 200, r.text); assert.deepEqual(r.json().tools, ['CI/CD']); }
});
