// Alerts for a collection that "worked" but brought nothing back, and for one that quit silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { collectionProblems, runStatus } from '../../server/daily/status.js';

const root = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');

/** Writes finished-run files, oldest first, one second apart so their order is clear. */
function logsWith(runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-alerts-'));
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(logs);
  runs.forEach((totals, i) => {
    const f = path.join(logs, `sourcing-run-2026112${i}T140000-aaaaaa.json`);
    fs.writeFileSync(f, JSON.stringify({ runId: `r${i}`, totals }));
    const t = new Date(Date.UTC(2026, 10, 20 + i, 14, 40));
    fs.utimesSync(f, t, t);
  });
  return { dir, logs };
}
const run = (byAts, extra = {}) => ({ fetched: Object.values(byAts).reduce((a, x) => a + x.fetched, 0), boards: { ok: 10, error: 0, empty: 0 }, byAts, ...extra });

test('no alert while every reader keeps bringing jobs back', () => {
  const { logs } = logsWith([run({ lever: { boards: 2, fetched: 70 } }), run({ lever: { boards: 2, fetched: 72 } }), run({ lever: { boards: 2, fetched: 71 } })]);
  assert.deepEqual(collectionProblems(logs), []);
});

test('a reader that found jobs twice and now finds none is named', () => {
  const { logs } = logsWith([
    run({ lever: { boards: 2, fetched: 70 }, greenhouse: { boards: 5, fetched: 9000 } }),
    run({ lever: { boards: 2, fetched: 72 }, greenhouse: { boards: 5, fetched: 9100 } }),
    run({ lever: { boards: 2, fetched: 0 }, greenhouse: { boards: 5, fetched: 9050 } }),
  ]);
  const p = collectionProblems(logs);
  assert.equal(p.length, 1);
  assert.match(p[0], /No jobs came back from Lever boards.*2 checked; usually about 71 jobs/);
});

test('a reader that always finds nothing, or wasn\'t checked this time, is not an alert', () => {
  const { logs } = logsWith([
    run({ jobvite: { boards: 1, fetched: 0 }, workday: { boards: 3, fetched: 100 } }),
    run({ jobvite: { boards: 1, fetched: 0 }, workday: { boards: 3, fetched: 120 } }),
    run({ jobvite: { boards: 1, fetched: 0 }, workday: { boards: 0, fetched: 0 }, lever: { boards: 1, fetched: 5 } }),
  ]);
  assert.deepEqual(collectionProblems(logs), []);
});

test('a finished run that checked boards and found no jobs at all says so, and shows on the page', () => {
  const { dir, logs } = logsWith([run({ lever: { boards: 2, fetched: 70 } }), run({ lever: { boards: 2, fetched: 0 } }, { boards: { ok: 0, error: 3, empty: 4 } })]);
  assert.match(collectionProblems(logs)[0], /checked 4 job boards but brought back no jobs at all/);
  fs.writeFileSync(path.join(logs, 'match-run-2026-11-21.json'), '{}');
  const now = new Date(Date.UTC(2026, 10, 21, 16)).toISOString();
  assert.ok(runStatus({ dir, now }).problems.some((x) => /no jobs at all/.test(x)));
});

test('the collector exits with code 1, and logs why, if it ends before writing its summary', () => {
  // Run the real exit guard from cli.js against a pipeline that never settles.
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
  const ok = spawnSync(process.execPath, ['--input-type=module', '-e', `${script.replace('await new Promise(() => {});', 'finished = true;')}`], { encoding: 'utf8' });
  assert.equal(ok.status, 0, 'a run that finishes exits normally');
});
