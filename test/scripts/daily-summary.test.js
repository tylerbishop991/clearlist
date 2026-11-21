import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { summarize } from '../../scripts/daily-summary.mjs';
import { repoRoot } from '../../server/config.js';

test('step outcomes: deferred update and skipped steps are fine, failures and a missing profile are not', () => {
  const s = summarize([['update', '2'], ['sourcing', '0'], ['backup', '1'], ['match', '2']], '2026-11-21T12:00:00Z');
  assert.deepEqual(s.steps.map((x) => [x.name, x.ok]), [['update', true], ['sourcing', true], ['backup', false], ['match', false]]);
  assert.match(s.steps[3].note, /no profile/);
  assert.equal(s.steps[2].note, 'exited with 1');
  assert.equal(summarize([['update', 'skipped']]).steps[0].ok, true);
});

test('the CLI writes logs/daily-run-<date>.json under CLEARLIST_DATA', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-summary-'));
  const r = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'daily-summary.mjs'), '--step', 'sourcing=0', '--step', 'match=1'], {
    env: { ...process.env, CLEARLIST_DATA: dir }, encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /problems: match/);
  const files = fs.readdirSync(path.join(dir, 'logs'));
  assert.equal(files.length, 1);
  assert.match(files[0], /^daily-run-\d{4}-\d{2}-\d{2}\.json$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
