import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { smoke, verifyLive } from '../../scripts/smoke.mjs';
import { openStore } from '../../server/sourcing/store.js';
import { repoRoot } from '../../server/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-smoke-'));

function liveStore(dir) {
  const file = path.join(dir, 'live', 'sourcing.db');
  const store = openStore(file);
  store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.close();
  return file;
}

test('smoke migrates a copy, keeps every row, leaves the live store and work folder alone', () => {
  const dir = tmp();
  const live = liveStore(dir);
  const before = fs.readFileSync(live);
  const work = path.join(dir, 'work');
  const r = smoke({ from: live, work, previous: repoRoot });
  assert.equal(r.ok, true);
  assert.equal(r.previousChecked, true);
  assert.equal(fs.existsSync(work), false);
  assert.deepEqual(fs.readFileSync(live), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('smoke works on a first install with no store yet', () => {
  const dir = tmp();
  const r = smoke({ from: path.join(dir, 'missing.db'), work: path.join(dir, 'work') });
  assert.equal(r.ok, true);
  assert.equal(r.schemaFrom, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('smoke fails when the previous release cannot read the migrated store', () => {
  const dir = tmp();
  const live = liveStore(dir);
  const previous = path.join(dir, 'previous');
  fs.mkdirSync(path.join(previous, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(previous, 'scripts', 'coverage-report.mjs'), 'process.stderr.write("no such column"); process.exit(1);');
  assert.throws(() => smoke({ from: live, work: path.join(dir, 'work'), previous }), /previous release could not read/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('verifyLive checks integrity read-only, and the CLI reports failures as JSON with exit 1', () => {
  const dir = tmp();
  const live = liveStore(dir);
  assert.equal(verifyLive(live).ok, true);
  const junk = path.join(dir, 'junk.db');
  fs.writeFileSync(junk, 'not sqlite');
  const r = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'smoke.mjs'), '--verify-live', junk], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout.trim()).ok, false);
  const db = new DatabaseSync(live);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
