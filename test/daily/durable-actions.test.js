import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { settingsFrom } from '../../server/config.js';

async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-durable-'));
  const store = openStore(':memory:');
  const employer = store.upsertEmployer({ slug: 'example', name: 'Example' });
  const now = '2026-11-21T20:00:00.000Z';
  const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], skills: { sql: { evidence: 'SQL query validation', years: 4 } }, gaps: [], totalYears: 4 };
  store.syncBoardJobs(employer, 'greenhouse', 'example', [makeJob({ ats: 'greenhouse', boardKey: 'example', externalId: '1',
    title: 'QA Analyst', company: 'Example', location: 'Dallas, TX', description: 'Requirements\n- SQL queries\n- SQL validation', postedAt: now, url: 'https://example.invalid/job' })], now);
  rematch({ store, profile, settings: settingsFrom({ matching: { showAt: 0 } }, {}), now });
  const key = store.matchResults()[0].dedupe_key;
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  server.on('request', createApp({ store, dir, port: server.address().port, now: () => now, loadProfile: () => profile }));
  return { store, employer, key, now, base, post: (body) => fetch(`${base}/api/action`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ key, ...body }) }),
    close: async () => { await new Promise((resolve) => server.close(resolve)); store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('decision retries are idempotent and Undo restores the prior state while stale edits conflict', async () => {
  const f = await fixture();
  try {
    const saved = await f.post({ action: 'saved', requestId: 'test-save-0001', expectedActionId: null }).then((r) => r.json());
    const passed = await f.post({ action: 'not_for_me', reason: 'pay', requestId: 'test-pass-0002', expectedActionId: saved.id }).then((r) => r.json());
    const undoBody = { action: 'undo', requestId: 'test-undo-0003', expectedActionId: passed.id };
    const response = await f.post(undoBody);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).decision.action, 'saved');
    const before = f.store.actionHistory(f.key).length;
    assert.equal((await f.post(undoBody)).status, 200);
    assert.equal(f.store.actionHistory(f.key).length, before);
    assert.equal((await f.post({ ...undoBody, action: 'saved' })).status, 409);
    assert.equal((await f.post({ action: 'not_for_me', requestId: 'test-stale-0004', expectedActionId: saved.id })).status, 409);
  } finally { await f.close(); }
});

test('a decision from an old displayed revision is refused when the same listing changes', async () => {
  const f = await fixture();
  try {
    const before = f.store.db.prepare('SELECT * FROM sourced_jobs').get();
    f.store.syncBoardJobs(f.employer, 'greenhouse', 'example', [makeJob({ ats: 'greenhouse', boardKey: 'example', externalId: '1',
      title: 'QA Analyst', company: 'Example', location: 'Dallas, TX', description: 'Requirements\n- Mobile testing required', postedAt: f.now, url: before.url })], f.now);
    const result = await f.post({ action: 'saved', requestId: 'old-source-0001', sourceRevision: before.content_revision });
    assert.equal(result.status, 409);
    assert.equal(f.store.actionHistory(f.key).length, 0);
  } finally { await f.close(); }
});

test('saved decisions remain reachable and reversible after a confirmed source removal', async () => {
  const f = await fixture();
  try {
    const saved = await f.post({ action: 'saved', requestId: 'saved-history-001' }).then((response) => response.json());
    f.store.syncBoardJobs(f.employer, 'greenhouse', 'example', [], '2026-11-21T20:01:00.000Z', { coverage: 'complete' });
    const response = await fetch(`${f.base}/history`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /QA Analyst/);
    assert.match(html, /Saved/);
    assert.equal((await f.post({ action: 'cleared', expectedActionId: saved.id, requestId: 'clear-history-002' })).status, 200);
    assert.equal(f.store.latestActions().has(f.key), false);
  } finally { await f.close(); }
});
