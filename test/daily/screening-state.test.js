import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { settingsFrom } from '../../server/config.js';

test('Jobs distinguishes saved controls from a failed recheck without changing source sightings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-screening-'));
  const store = openStore(':memory:');
  let now = new Date().toISOString();
  let failProfile = false;
  const profile = { eligibleLocations: ['dfw'], targetFamilies: ['app_support'],
    skills: { sql: { level: 'intermediate', years: 4, evidence: 'SQL query validation' } },
    gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, dealBreakers: [], maxAgeDays: 90 };
  const employer = store.upsertEmployer({ slug: 'sample', name: 'Sample' });
  store.syncBoardJobs(employer, 'greenhouse', 'sample', [makeJob({ ats: 'greenhouse', boardKey: 'sample', externalId: '1',
    title: 'Application Support Analyst', company: 'Sample', location: 'Dallas, TX',
    url: 'https://jobs.example/1', postedAt: now,
    description: 'Requirements\n- SQL experience\n- SQL query skills\n- SQL validation' })], now);
  rematch({ store, profile, settings: settingsFrom({}, {}), now });
  const sightings = () => store.db.prepare('SELECT last_seen_at FROM sourced_jobs').all();
  const before = sightings();
  const originalResults = store.matchResults().map((row) => [row.dedupe_key, row.status, row.score]);
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  server.on('request', createApp({ store, dir, port, now: () => now,
    loadProfile: () => { if (failProfile) throw new Error('profile temporarily unavailable'); return profile; } }));
  const base = `http://127.0.0.1:${port}`;
  const save = () => fetch(`${base}/api/settings`, { method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ rejectRules: { yearsAbove: { max: 7 } } }) }).then((response) => response.json());
  try {
    failProfile = true;
    now = new Date(Date.parse(now) + 60000).toISOString();
    const failed = await save();
    assert.equal(failed.ok, true);
    assert.equal(failed.shown, null);
    const html = await fetch(`${base}/jobs`).then((response) => response.text());
    assert.ok(html.includes('Current settings'));
    assert.ok(html.includes('7 years max'), 'saved setting is visible');
    assert.ok(html.includes('Re-match failed'), 'earlier results must not look rechecked');
    const key = store.matchResults()[0].dedupe_key;
    const detail = await fetch(`${base}/job/${encodeURIComponent(key)}`).then((response) => response.text());
    assert.ok(detail.includes('Re-match failed'), 'direct detail must disclose the failed recheck too');
    assert.deepEqual(store.matchResults().map((row) => [row.dedupe_key, row.status, row.score]), originalResults);
    assert.deepEqual(sightings(), before);
    failProfile = false;
    now = new Date(Date.parse(now) + 60000).toISOString();
    assert.equal((await save()).ok, true);
    assert.ok(!(await fetch(`${base}/jobs`).then((response) => response.text())).includes('Re-match failed'));
    assert.deepEqual(sightings(), before, 'a successful re-match is not a new source sighting');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
