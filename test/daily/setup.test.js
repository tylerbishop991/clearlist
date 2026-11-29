import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupState, setupCard } from '../../server/daily/setup.js';

const confirmedBank = { original: null, roles: [{ id: 'R1', status: 'confirmed' }], facts: [{ id: 'F1', status: 'confirmed', kind: 'work' }] };

test('a brand-new person starts at uploading their résumé, and Today says so', () => {
  const s = setupState({ bank: { roles: [], facts: [] }, wants: null, active: { profile: null, source: 'file', fallback: null }, finalVersions: 0 });
  assert.equal(s.done, false);
  assert.equal(s.next.id, 'resume');
  const html = setupCard(s);
  assert.match(html, /Finish setting up/);
  assert.match(html, /<a class="cb" href="\/resumes">Upload your résumé<\/a>/);
});

test('each step follows from what exists; versions are optional', () => {
  const read = setupState({ bank: { original: { file: 'r.txt' }, roles: [], facts: [{ status: 'proposed' }] }, wants: null, active: { profile: null, source: 'file', fallback: null } });
  assert.equal(read.next.id, 'confirm');
  const confirmed = setupState({ bank: confirmedBank, wants: null, active: { profile: null, source: 'file', fallback: null } });
  assert.equal(confirmed.next.id, 'wants');
  const said = setupState({ bank: confirmedBank, wants: { version: 1 }, active: { profile: null, source: 'file', fallback: { reason: 'x' } } });
  assert.equal(said.next.id, 'profile');
  const on = setupState({ bank: confirmedBank, wants: { version: 1 }, active: { profile: {}, source: 'resume', fallback: null }, finalVersions: 0 });
  assert.equal(on.done, true, 'a first version is not needed to use Today');
  assert.match(setupCard(on), /Next: make your first version[\s\S]*href="\/resumes">Make your first version/, 'set up without a version: one line points there (found in a first-run walkthrough, where the card vanished)');
  assert.doesNotMatch(setupCard(on), /Finish setting up/);
  const all = setupState({ bank: confirmedBank, wants: { version: 1 }, active: { profile: {}, source: 'resume', fallback: null }, finalVersions: 1 });
  assert.equal(setupCard(all), '', 'no card once a version is final');
});

test('someone already matching on their own profile file counts as set up, even with no original uploaded', () => {
  const s = setupState({ bank: confirmedBank, wants: null, active: { profile: { skills: {} }, source: 'file', fallback: null }, finalVersions: 3 });
  assert.equal(s.done, true);
  const fallback = setupState({ bank: confirmedBank, wants: null, active: { profile: { skills: {} }, source: 'file', fallback: { reason: "What you want isn't saved yet" } } });
  assert.equal(fallback.next.id, 'wants', 'falling back because What you want is missing: that is the next step');
});

test('a fresh install: Today leads with the first setup step, and Jobs still opens', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path'); const http = await import('node:http');
  const { openStore } = await import('../../server/sourcing/store.js');
  const { createApp } = await import('../../server/daily/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-fresh-'));
  const saved = process.env.CLEARLIST_RESUME_DIR; delete process.env.CLEARLIST_RESUME_DIR;
  const store = openStore(':memory:');
  let app;
  const server = http.createServer((q, s) => app(q, s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  app = createApp({ store, dir: path.join(dir, 'data'), port, now: () => '2026-11-27T12:00:00Z', llm: () => { throw new Error('no model'); } });
  const get = (p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); }).on('error', reject));
  try {
    const today = await get('/');
    assert.equal(today.status, 200);
    assert.match(today.text, /Finish setting up[^]*<a class="cb" href="\/resumes">Upload your résumé<\/a>/);
    assert.doesNotMatch(today.text, /\sstyle="/);
    assert.equal((await get('/jobs')).status, 200, 'Jobs is never blocked');
    assert.match((await get('/welcome')).text, /Upload your résumé/);
  } finally {
    server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true });
    if (saved !== undefined) process.env.CLEARLIST_RESUME_DIR = saved;
  }
});

test('review cases: a broken bank says so; résumé mode on the fallback is not done; facts under an unconfirmed job do not count', () => {
  const broken = setupState({ bank: null, bankProblem: 'bank.json is not valid JSON', wants: null, active: { profile: null, source: 'file', fallback: null } });
  assert.equal(broken.next.title, 'Fix your résumé file');
  assert.match(broken.next.text, /not valid JSON/);
  const fb = setupState({ bank: confirmedBank, wants: { version: 1 }, want: 'resume', active: { profile: {}, source: 'file', fallback: { reason: 'no confirmed résumé fact names a skill' } } });
  assert.equal(fb.done, false);
  assert.equal(fb.next.id, 'profile');
  assert.match(fb.next.text, /names a skill/);
  const orphan = setupState({ bank: { roles: [{ id: 'A', status: 'confirmed' }, { id: 'B', status: 'proposed' }], facts: [{ id: 'F1', status: 'confirmed', kind: 'work', roleId: 'B' }] }, wants: null, active: { profile: null, source: 'file', fallback: null } });
  assert.equal(orphan.next.id, 'confirm');
});
