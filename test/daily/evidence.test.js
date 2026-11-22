import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';
import { createApp, rematch } from '../../server/daily/app.js';

const NOW = '2026-11-21T12:00:00.000Z';

test('a persisted match keeps named tools and alternative skills honest on Jobs and Today', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-evidence-'));
  const store = openStore(':memory:');
  const profile = { targetFamilies: ['qa_test'], eligibleLocations: ['dfw'], totalYears: 4,
    hasDegree: false, hasClearance: false, gaps: [], dealBreakers: [], maxAgeDays: 45,
    skills: {
      'api-testing': { level: 'intermediate', years: 4, evidence: 'XML API validation (Postman still developing)' },
      python: { level: 'intermediate', years: 4, evidence: 'Written Python test scripts' },
      sql: { level: 'intermediate', years: 4, evidence: 'SQL validation queries' },
      linux: { level: 'intermediate', years: 4, evidence: 'Linux troubleshooting' },
      powershell: { level: 'intermediate', years: 4, evidence: 'Written PowerShell scripts' },
    } };
  const employer = store.upsertEmployer({ slug: 'sample', name: 'Sample' });
  const posting = makeJob({ ats: 'greenhouse', boardKey: 'sample', externalId: '1', company: 'Sample',
    title: 'QA Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: NOW,
    description: 'Requirements\n- API testing experience\n- Python or Java experience\n- SQL experience\n- Linux experience\n- PowerShell experience\n- Postman experience required' });
  store.syncBoardJobs(employer, 'greenhouse', 'sample', [posting], NOW);
  rematch({ store, profile, settings: { matching: { showAt: 0 } }, now: NOW });
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  server.on('request', createApp({ store, dir, port, now: () => NOW, loadProfile: () => profile }));
  try {
    const row = store.matchResults()[0];
    assert.ok(row.credited_skills.includes('powershell'), 'all supported skills survive persistence');
    assert.ok(!row.credited_skills.includes('postman') && !row.credited_skills.includes('java'));
    assert.doesNotMatch(row.shown_because.join('\n'), /still developing/i);
    for (const pathname of ['/jobs', '/']) {
      const response = await fetch(`http://127.0.0.1:${port}${pathname}`);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.equal(/class="(?:ch|chip) have">(?:✓ )?(?:Postman|Java)<\/span>/.test(html), false,
        `${pathname} must not claim an unheld tool or alternative`);
      assert.ok(/class="(?:ch|chip) have">(?:✓ )?PowerShell<\/span>/.test(html),
        `${pathname} retains supported skills beyond the explanation limit`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
