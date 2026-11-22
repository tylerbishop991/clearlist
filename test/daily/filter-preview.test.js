import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';
import { saveSettings } from '../../server/config.js';

const NOW = '2026-11-21T20:00:00.000Z';
const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], skills: { sql: { evidence: 'Validated SQL transaction results.', level: 'intermediate', years: 4 } },
  gaps: [], totalYears: 4, hasDegree: true, hasClearance: false, dealBreakers: [], maxAgeDays: 90 };

async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-filter-preview-'));
  const store = openStore(':memory:');
  const employer = store.upsertEmployer({ slug: 'sample', name: 'Sample' });
  store.syncBoardJobs(employer, 'greenhouse', 'sample', [3, 5].map((years) => makeJob({ ats: 'greenhouse', boardKey: 'sample', externalId: String(years),
    company: 'Sample', title: years === 3 ? 'QA Analyst' : 'QA Engineer', location: 'Dallas, TX', url: `https://example.invalid/${years}`,
    postedAt: NOW, description: `Requirements\n- ${years}+ years of SQL testing experience\n- SQL query validation\n- SQL reporting experience` })), NOW);
  const settings = saveSettings({ matching: { showAt: 0 }, rejectRules: { yearsAbove: { max: 3 } } }, { dir, env: {} });
  rematch({ store, settings, profile, now: NOW });
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  server.on('request', createApp({ store, dir, port: server.address().port, now: () => NOW, loadProfile: () => profile }));
  return { store, dir, base, post: (route, body) => fetch(`${base}${route}`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    close: async () => { await new Promise((resolve) => server.close(resolve)); store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('previewing a filter compares the same jobs without saving settings or replacing scores', async () => {
  const f = await fixture();
  try {
    const settings = fs.readFileSync(path.join(f.dir, 'settings.json'), 'utf8');
    const scores = f.store.matchResults();
    const sightings = f.store.db.prepare('SELECT id, last_seen_at FROM sourced_jobs').all();
    const response = await f.post('/api/settings/preview', { rejectRules: { yearsAbove: { max: 5 } } });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.counts.current.shown, 1);
    assert.equal(result.counts.preview.shown, 2);
    assert.equal(result.added[0].title, 'QA Engineer');
    assert.equal(result.removed.length, 0);
    assert.equal(typeof result.baseline, 'string');
    assert.equal(fs.readFileSync(path.join(f.dir, 'settings.json'), 'utf8'), settings);
    assert.deepEqual(f.store.matchResults(), scores);
    assert.deepEqual(f.store.db.prepare('SELECT id, last_seen_at FROM sourced_jobs').all(), sightings);
  } finally { await f.close(); }
});
