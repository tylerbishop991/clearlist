import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp, rematch } from '../../server/daily/app.js';
import { loadSettings } from '../../server/config.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { openStore } from '../../server/sourcing/store.js';

const proof = 'Validated SQL ledgers against audit totals';
const start = '2026-11-21T20:00:00.000Z';

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-m2-review-'));
  const store = openStore(':memory:');
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ matching: { showAt: 0 } }));
  const employer = store.upsertEmployer({ slug: 'fictional', name: 'Fictional Ledger' });
  const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], totalYears: 3, gaps: [],
    skills: { sql: { evidence: proof, years: 3 } } };
  const clock = { at: start };
  function source(externalId, title = 'QA Analyst', description = 'Requirements\n- SQL queries\n- SQL validation') {
    return makeJob({ ats: 'greenhouse', boardKey: 'fictional', externalId, title, description,
      company: 'Fictional Ledger', location: 'Dallas, TX', postedAt: clock.at, url: `https://example.invalid/${externalId}` });
  }
  const sync = (jobs, options) => store.syncBoardJobs(employer, 'greenhouse', 'fictional', jobs, clock.at, options);
  const score = () => rematch({ store, profile, settings: loadSettings({ dir }), now: clock.at });
  sync([source('1')]);
  score();
  const key = store.matchResults()[0].dedupe_key;
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  server.on('request', createApp({ store, dir, port, now: () => clock.at, loadProfile: () => profile }));
  const base = `http://127.0.0.1:${port}`;
  const post = (url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  async function html(url) {
    const res = await fetch(`${base}${url}`);
    assert.equal(res.status, 200, url);
    return res.text();
  }
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { key, store, profile, file, clock, sync, score, source, post, html };
}

test('changing a profile exclusion suppresses cached proof on every listing route and in a new decision', async (t) => {
  const f = await setup(t);
  const routes = ['/jobs', `/job/${encodeURIComponent(f.key)}`, '/'];
  for (const route of routes) assert.ok((await f.html(route)).includes(proof), `fixture shows positive evidence on ${route}`);
  const context = f.store.db.prepare('SELECT run_context FROM match_results').get().run_context;
  f.store.db.prepare('UPDATE match_results SET run_context = NULL').run();
  for (const route of routes) assert.ok(!(await f.html(route)).includes(proof), `missing profile context exposed stored proof on ${route}`);
  assert.ok(f.store.db.prepare('SELECT shown_because FROM match_results').get().shown_because.includes(proof), 'the historical evidence remains on disk');
  f.store.db.prepare('UPDATE match_results SET run_context = ?').run(context);
  f.profile.gaps.push('sql');
  for (const route of routes) assert.ok(!(await f.html(route)).includes(proof), `old positive evidence survived on ${route}`);
  const reply = await f.post('/api/action', { key: f.key, action: 'applied', requestId: 'review-applied-1', expectedActionId: null });
  assert.equal(reply.status, 200, 'a user may record their real application');
  assert.equal(f.store.actionHistory(f.key)[0].score, null, 'an action cannot turn a stale score into an application fact');
});

test('changing requirements under the same posting ID invalidates the old filter preview and displayed decision', async (t) => {
  const f = await setup(t);
  const draft = { rejectRules: { yearsAbove: { max: 7 } } };
  const before = fs.readFileSync(f.file, 'utf8');
  const preview = await f.post('/api/settings/preview', draft);
  assert.equal(preview.status, 200);
  const { baseline } = await preview.json();
  const posting = () => f.store.db.prepare('SELECT id, content_revision FROM sourced_jobs WHERE dedupe_key = ?').get(f.key);
  const first = posting();
  const directRoute = `/job/${encodeURIComponent(f.key)}`;
  for (const route of ['/jobs', directRoute]) assert.ok((await f.html(route)).includes(`data-copy-revision="${first.content_revision}"`), `source revision on ${route}`);
  f.clock.at = '2026-11-21T20:01:00.000Z';
  f.sync([f.source('1', 'QA Analyst', 'Requirements\n- Docker\n- Selenium')]);
  const saved = await f.post('/api/settings', { ...draft, baseline });
  assert.equal(saved.status, 409);
  assert.equal(fs.readFileSync(f.file, 'utf8'), before);
  const direct = await f.html(directRoute);
  assert.ok(direct.includes('Selenium'), 'the old link resolves to the revised posting');
  assert.ok(!direct.includes(proof));
  const decision = { key: f.key, jobId: first.id, action: 'saved', expectedActionId: null, sourceRevision: first.content_revision, requestId: 'review-old-first' };
  assert.equal((await f.post('/api/action', decision)).status, 409, 'the original card cannot decide against changed content');
  assert.deepEqual(f.store.actionHistory(f.key), []);
  const revised = posting();
  assert.equal(revised.id, first.id);
  assert.ok(revised.content_revision > first.content_revision);
  const retry = { ...decision, sourceRevision: revised.content_revision, requestId: 'review-after-update' };
  assert.equal((await f.post('/api/action', retry)).status, 200);
  f.clock.at = '2026-11-21T20:02:00.000Z';
  f.sync([f.source('1', 'QA Analyst', 'Requirements\n- Java')]);
  assert.equal((await f.post('/api/action', retry)).status, 200, 'confirmed write stays replayable across later revisions');
  assert.equal(f.store.actionHistory(f.key).length, 1);
});

test('an older shown result alone cannot start a decision after leaving the current run', async (t) => {
  const f = await setup(t);
  f.profile.maxAgeDays = 90;
  const old = { ...f.source('1'), postedAt: '2026-08-24T20:00:00.000Z' };
  f.sync([old]);
  f.score();
  assert.equal(f.store.matchResults()[0].status, 'shown');
  f.clock.at = '2026-11-24T20:00:00.000Z';
  f.sync([f.source('2', 'QA Integration Tester')]);
  f.score();
  assert.ok(!f.store.matchResults().some((r) => r.dedupe_key === f.key), 'new run excludes the old posting');
  assert.equal(f.store.db.prepare('SELECT status FROM match_results WHERE dedupe_key = ?').get(f.key)?.status, 'shown', 'the historical match is retained');
  assert.equal(f.store.db.prepare('SELECT closed_at FROM sourced_jobs WHERE dedupe_key = ?').get(f.key).closed_at, null);
  for (const action of ['cleared', 'saved']) {
    const reply = await f.post('/api/action', { key: f.key, action, requestId: `review-old-${action}`, expectedActionId: null });
    assert.ok([400, 409].includes(reply.status), `unowned old ${action} returned ${reply.status}`);
  }
  assert.deepEqual(f.store.actionHistory(f.key), []);
});

test('a recently observed but now rejected role leaves the active discovery lists before another matching run', async (t) => {
  const f = await setup(t);
  const title = 'Executive Director of Fictional Ledger';
  const board = f.store.db.prepare('SELECT id FROM employer_boards WHERE board_key = ?').get('fictional');
  f.clock.at = '2026-11-21T20:05:00.000Z';
  f.store.commitBoardAttempt(f.store.beginBoardAttempt(board.id, f.clock.at), { coverage: 'partial',
    observedIds: ['1'], rejections: [{ externalId: '1', title, location: 'Dallas, TX', url: 'https://example.invalid/1', reason: 'excluded title', nearMiss: false }], seenAt: f.clock.at });
  const row = f.store.db.prepare('SELECT source_fit_ready, closed_at FROM sourced_jobs WHERE dedupe_key = ?').get(f.key);
  assert.equal(row.source_fit_ready, 0);
  assert.equal(row.closed_at, null);
  for (const route of ['/jobs', '/jobs?fresh=recent', '/']) {
    assert.ok(!(await f.html(route)).includes(title), `previously shown role survived in the discovery list on ${route}`);
  }
  assert.ok((await f.html(`/job/${encodeURIComponent(f.key)}`)).includes(title), 'the stable link still resolves');
  f.sync([], { coverage: 'complete' });
  assert.ok(!(await f.html('/')).includes(title), 'a complete board removal cannot create a new Today review task');
});

test('Undo after source removal can restore an earlier application with its original date', async (t) => {
  const f = await setup(t);
  const action = (name, id, requestId) => f.post('/api/action', { key: f.key, action: name, expectedActionId: id, requestId });
  const applied = await action('applied', null, 'review-initial-apply');
  assert.equal(applied.status, 200);
  f.clock.at = '2026-11-21T21:00:00.000Z';
  const saved = await action('saved', (await applied.json()).id, 'review-save-applied');
  assert.equal(saved.status, 200);
  const savedId = (await saved.json()).id;
  f.clock.at = '2026-11-22T20:00:00.000Z';
  f.sync([], { coverage: 'complete' });
  assert.equal((await action('applied', savedId, 'review-new-apply')).status, 409, 'a new live submission is unavailable');
  const undo = await action('undo', savedId, 'review-restore-apply');
  assert.equal(undo.status, 200, 'Undo restores the owned earlier decision');
  assert.equal((await undo.json()).decision.action, 'applied');
  assert.equal(f.store.applications.openFor(f.key).applied_at, start);
});
