// Alerts for a collection that "worked" but brought nothing back, and for one that quit silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { collectionProblems, runStatus } from '../../server/daily/status.js';

const root = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');

/**
 * A finished run file shaped like the pipeline writes it. `readers` = { ats: [board results] },
 * each result a number of jobs read, 'empty', 'error' or 'deferred'. `employers` = how many the
 * run covered (a full run ~500, a hand run a few).
 */
function run(readers, employers = 500) {
  const rows = Object.entries(readers).map(([ats, boards]) => ({ slug: ats, boards: boards.map((x, i) => (typeof x === 'number'
    ? { ats, boardKey: `${ats}${i}`, status: 'ok', total: x } : { ats, boardKey: `${ats}${i}`, status: x })) }));
  const fetched = rows.flatMap((r) => r.boards).reduce((a, b) => a + (b.total || 0), 0);
  return { runId: 'r', totals: { employers, fetched }, employers: rows };
}
function logsWith(runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-alerts-'));
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(logs);
  runs.forEach((r, i) => {
    const f = path.join(logs, `sourcing-run-2026112${i}T140000-aaaaaa.json`);
    fs.writeFileSync(f, JSON.stringify(r));
    const t = new Date(Date.UTC(2026, 10, 20 + i, 14, 40));
    fs.utimesSync(f, t, t);
  });
  return { dir, logs };
}
const lever = (n) => [n, n, n];
const gh = (n) => [n, n, n, n];

test('no alert while every reader keeps bringing jobs back', () => {
  const { logs } = logsWith([run({ lever: lever(20) }), run({ lever: lever(22) }), run({ lever: lever(21) })]);
  assert.deepEqual(collectionProblems(logs), []);
});

test('a reader that read jobs before and reads none now is named, and stays named while it is broken', () => {
  const ok = run({ lever: lever(24), greenhouse: gh(2000) });
  const broken = run({ lever: [0, 'empty', 0], greenhouse: gh(2000) });
  let p = collectionProblems(logsWith([ok, ok, broken]).logs);
  assert.equal(p.length, 1);
  assert.match(p[0], /No jobs came back from Lever boards.*3 checked; usually about 72 jobs/);
  p = collectionProblems(logsWith([ok, broken, broken, broken]).logs);
  assert.match(p.join(), /Lever/, 'still broken on the third day: still warned');
});

test('a reader whose boards all fail with errors is named too', () => {
  const ok = run({ lever: lever(24), greenhouse: gh(2000) });
  const p = collectionProblems(logsWith([ok, ok, run({ lever: lever(24), greenhouse: ['error', 'error', 'error', 'error'] })]).logs);
  assert.match(p.join(), /Greenhouse boards.*4 checked, 4 failed/);
});

test('a reader that always reads nothing, was deferred, or read only a couple of boards is not an alert', () => {
  const ok = run({ jobvite: [0], workday: lever(100), lever: lever(10) });
  const last = run({ jobvite: [0], workday: ['deferred', 'deferred', 'deferred'], lever: [0, 'deferred', 'deferred'] });
  assert.deepEqual(collectionProblems(logsWith([ok, ok, last]).logs), []);
  const withOthers = run({ jobvite: [0], workday: ['deferred'], lever: [0, 'deferred', 'deferred'], greenhouse: gh(10) });
  assert.deepEqual(collectionProblems(logsWith([ok, ok, withOthers]).logs), []);
});

test('a hand run for a few employers neither raises nor hides an alert', () => {
  const ok = run({ lever: lever(24), greenhouse: gh(2000) });
  const hand = run({ lever: [0, 0, 0] }, 1);
  assert.deepEqual(collectionProblems(logsWith([ok, ok, hand]).logs), [], 'a hand run with an empty Lever board is not "Lever is broken"');
  const broken = run({ lever: lever(24), greenhouse: [0, 0, 'error', 'empty'] });
  assert.match(collectionProblems(logsWith([ok, ok, broken, hand]).logs).join(), /Greenhouse/, 'a hand run after a broken one does not hide it');
});

test('a finished run that read no jobs at all says so, failed boards included, and shows on the page', () => {
  const ok = run({ lever: lever(24) });
  const dead = run({ lever: ['error', 'error', 'error'], sitemap: ['empty', 'empty'] });
  const { dir, logs } = logsWith([ok, dead]);
  assert.match(collectionProblems(logs)[0], /checked 5 job boards \(3 failed\) but brought back no jobs at all/);
  fs.writeFileSync(path.join(logs, 'match-run-2026-11-21.json'), '{}');
  const now = new Date(Date.UTC(2026, 10, 21, 16)).toISOString();
  assert.ok(runStatus({ dir, now }).problems.some((x) => /no jobs at all/.test(x)));
});

test('the collector logs and fails if it ends before writing its summary; a finished run is untouched', () => {
  // Run the real exit guard from cli.js against a pipeline that never settles, and an early exit.
  const src = fs.readFileSync(path.join(root, 'server', 'sourcing', 'cli.js'), 'utf8');
  const guard = src.slice(src.indexOf('let finished = false;'), src.indexOf('const stats = await runPipeline'));
  assert.match(guard, /process\.on\('exit'/);
  const script = `const logger = { runId: 'x', error: (m) => console.error('LOG ' + m) };\n${guard}\nawait new Promise(() => {});\n`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'a hung run never exits as a success');
  assert.match(r.stderr, /LOG sourcing run ended before it finished/);
  const early = spawnSync(process.execPath, ['--input-type=module', '-e', script.replace('await new Promise(() => {});', 'process.exit();')], { encoding: 'utf8' });
  assert.equal(early.status, 1, 'an early clean exit becomes a failure');
  assert.match(early.stderr, /ended before it finished/);
  const ok = spawnSync(process.execPath, ['--input-type=module', '-e', script.replace('await new Promise(() => {});', 'finished = true;')], { encoding: 'utf8' });
  assert.equal(ok.status, 0, 'a run that finishes exits normally');
  assert.doesNotMatch(ok.stderr, /ended before/);
});
