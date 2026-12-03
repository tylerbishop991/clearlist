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
  put('scripts/jsearch-run.mjs', stub('jsearch', 5));
  put('scripts/backup.mjs', stub('backup', 0));
  put('scripts/match-run.mjs', stub('match', 2));
  put('scripts/verify-run.mjs', stub('verify', 4));
  put('scripts/daily-summary.mjs', stub('summary', 0));
  const r = spawnSync('cmd.exe', ['/d', '/c', 'call', path.join(root, 'scripts', 'deploy', 'daily-run.cmd'), process.execPath], {
    env: { ...process.env, RC_UPDATE: '2' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const lines = fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/);
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['summary', 'sourcing', 'sourcing', 'jsearch', 'sourcing', 'backup', 'match', 'verify', 'summary'], 'a failed collection is tried once more');
  assert.match(lines[3], /--max-requests 4/);
  assert.match(lines[4], /--kind national --max-minutes 20/);
  assert.match(lines[2], /--max-minutes 30/);
  assert.match(lines[0], /--step update=2 --step sourcing=running/);
  assert.match(lines.at(-1), /--step update=2 --step sourcing=3 --step jsearch=5 --step national=3 --step backup=0 --step match=2 --step verify=4$/);
  assert.match(lines[0], /--step jsearch=running --step national=running/);
  assert.match(lines[0], /--step verify=running/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('daily-run.cmd: a collection that stops early and then succeeds on the retry is recorded as ok', { skip: process.platform !== 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist daily retry '));
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  fs.mkdirSync(path.join(root, 'scripts', 'deploy'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'scripts', 'deploy', 'daily-run.cmd'), path.join(root, 'scripts', 'deploy', 'daily-run.cmd'));
  const calls = path.join(root, 'calls.txt');
  const log = (name) => `const fs = process.getBuiltinModule('fs'); fs.appendFileSync(${JSON.stringify(calls)}, ${JSON.stringify(name)} + ' ' + process.argv.slice(2).join(' ') + '\\n');`;
  // First call exits like a native crash (0xC0000409), the second succeeds.
  put('server/sourcing/cli.js', `${log('sourcing')} const n = fs.readFileSync(${JSON.stringify(calls)}, 'utf8').split(String.fromCharCode(10)).filter((l) => l.startsWith('sourcing ')).length; process.exit(n === 1 ? -1073740791 : 0);`);
  put('scripts/jsearch-run.mjs', `${log('jsearch')} process.exit(0);`);
  put('scripts/backup.mjs', `${log('backup')} process.exit(0);`);
  put('scripts/match-run.mjs', `${log('match')} process.exit(0);`);
  put('scripts/verify-run.mjs', `${log('verify')} process.exit(0);`);
  put('scripts/daily-summary.mjs', `${log('summary')} process.exit(0);`);
  const r = spawnSync('cmd.exe', ['/d', '/c', 'call', path.join(root, 'scripts', 'deploy', 'daily-run.cmd'), process.execPath], { env: { ...process.env, RC_UPDATE: '0' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /sourcing stopped with exit code -1073740791, trying once more/);
  const lines = fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/);
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['summary', 'sourcing', 'sourcing', 'jsearch', 'sourcing', 'backup', 'match', 'verify', 'summary']);
  assert.match(lines.at(-1), /--step sourcing=0 /);
  fs.rmSync(root, { recursive: true, force: true });
});

test('isMain is true through a junction (how the daily runner starts scripts), false for another file', { skip: process.platform !== 'win32' }, async () => {
  const { isMain } = await import('../../server/is-main.js');
  const { pathToFileURL } = await import('node:url');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist junction '));
  fs.mkdirSync(path.join(root, 'v1'));
  fs.writeFileSync(path.join(root, 'v1', 'a.mjs'), '');
  fs.symlinkSync(path.join(root, 'v1'), path.join(root, 'current'), 'junction');
  const url = pathToFileURL(path.join(root, 'v1', 'a.mjs')).href;
  assert.equal(isMain(url, path.join(root, 'current', 'a.mjs')), true);
  assert.equal(isMain(url, path.join(root, 'current', 'b.mjs')), false);
  assert.equal(isMain(url, undefined), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('daily-run.cmd: a collection that succeeds is not run again', { skip: process.platform !== 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist daily once '));
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };
  fs.mkdirSync(path.join(root, 'scripts', 'deploy'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'scripts', 'deploy', 'daily-run.cmd'), path.join(root, 'scripts', 'deploy', 'daily-run.cmd'));
  const calls = path.join(root, 'calls.txt');
  for (const [rel, name] of [['server/sourcing/cli.js', 'sourcing'], ['scripts/jsearch-run.mjs', 'jsearch'], ['scripts/backup.mjs', 'backup'], ['scripts/match-run.mjs', 'match'], ['scripts/verify-run.mjs', 'verify'], ['scripts/daily-summary.mjs', 'summary']]) {
    put(rel, `process.getBuiltinModule('fs').appendFileSync(${JSON.stringify(calls)}, ${JSON.stringify(name)} + String.fromCharCode(10)); process.exit(0);`);
  }
  const r = spawnSync('cmd.exe', ['/d', '/c', 'call', path.join(root, 'scripts', 'deploy', 'daily-run.cmd'), process.execPath], { env: { ...process.env, RC_UPDATE: '0' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/), ['summary', 'sourcing', 'jsearch', 'sourcing', 'backup', 'match', 'verify', 'summary']);
  assert.doesNotMatch(r.stdout, /trying once more/);
  fs.rmSync(root, { recursive: true, force: true });
});
