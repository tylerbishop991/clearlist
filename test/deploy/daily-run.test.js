// Runs scripts/deploy/daily-run.cmd for real (Windows only) against stub steps, to check that
// every step runs after a failure and that each exit code reaches the summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { repoRoot } from '../../server/config.js';

test('daily-run.cmd runs every step and records each exit code', { skip: process.platform !== 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist daily run '));
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  fs.mkdirSync(path.join(root, 'scripts', 'deploy'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'scripts', 'deploy', 'daily-run.cmd'), path.join(root, 'scripts', 'deploy', 'daily-run.cmd'));
  const calls = path.join(root, 'calls.txt');
  const stub = (name, code) => `process.getBuiltinModule('fs').appendFileSync(${JSON.stringify(calls)}, ${JSON.stringify(name)} + ' ' + process.argv.slice(2).join(' ') + '\\n'); process.exit(${code});`;
  put('server/sourcing/cli.js', stub('sourcing', 3));
  put('scripts/backup.mjs', stub('backup', 0));
  put('scripts/match-run.mjs', stub('match', 2));
  put('scripts/daily-summary.mjs', stub('summary', 0));
  const r = spawnSync('cmd.exe', ['/d', '/c', 'call', path.join(root, 'scripts', 'deploy', 'daily-run.cmd'), process.execPath], {
    env: { ...process.env, RC_UPDATE: '2' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const lines = fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/);
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['summary', 'sourcing', 'backup', 'match', 'summary']);
  assert.match(lines[0], /--step update=2 --step sourcing=running/);
  assert.match(lines.at(-1), /--step update=2 --step sourcing=3 --step backup=0 --step match=2/);
  fs.rmSync(root, { recursive: true, force: true });
});
