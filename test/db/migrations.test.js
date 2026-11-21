import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate, NON_ADDITIVE } from '../../server/db/migrations.js';
import { MIGRATIONS, openStore } from '../../server/sourcing/store.js';
import { backupStore, prune } from '../../server/db/backup.js';
import { dataDir, loadSettings } from '../../server/config.js';

const version = (db) => db.prepare('PRAGMA user_version').get().user_version;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-db-'));

test('migrations are numbered 1..n with no gaps', () => {
  assert.deepEqual(MIGRATIONS.map((m) => m.version), MIGRATIONS.map((_, i) => i + 1));
});

test('migrations after the baseline are additive only', () => {
  for (const m of MIGRATIONS.slice(1)) assert.doesNotMatch(m.sql, NON_ADDITIVE, `migration ${m.version} ${m.name}`);
  assert.match('ALTER TABLE x RENAME TO y', NON_ADDITIVE);
  assert.match('DROP TABLE x', NON_ADDITIVE);
  assert.doesNotMatch('ALTER TABLE x ADD COLUMN y TEXT', NON_ADDITIVE);
});

test('migrate applies new versions once, in order, and a re-run does nothing', () => {
  const db = new DatabaseSync(':memory:');
  const list = [
    { version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' },
    { version: 2, name: 'b', sql: 'ALTER TABLE a ADD COLUMN y TEXT;' },
  ];
  assert.deepEqual(migrate(db, list), { from: 0, to: 2, applied: ['1 a', '2 b'], ahead: false });
  assert.deepEqual(migrate(db, list), { from: 2, to: 2, applied: [], ahead: false });
  assert.equal(version(db), 2);
});

test('a failing migration rolls back and keeps the old version', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' }]);
  assert.throws(() => migrate(db, [
    { version: 1, name: 'a', sql: '' },
    { version: 2, name: 'bad', sql: 'CREATE TABLE b (x INTEGER); CREATE TABLE a (x INTEGER);' },
  ]), /migration 2 \(bad\) failed/);
  assert.equal(version(db), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'b'").get().n, 0);
});

test('a store newer than the code is left alone (rolled-back release)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA user_version = 9');
  assert.deepEqual(migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' }]), { from: 9, to: 9, applied: [], ahead: true });
});

test('a store made before versioning upgrades to version 1 with its data intact', () => {
  const dir = tmp();
  const file = path.join(dir, 'old.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(MIGRATIONS[0].sql); // what openStore used to run, with no user_version
  legacy.prepare("INSERT INTO employers (slug, name, provenance, updated_at) VALUES ('acme', 'Acme', '{}', 'x')").run();
  legacy.close();
  const store = openStore(file);
  assert.deepEqual(store.schema, { from: 0, to: MIGRATIONS.length, applied: MIGRATIONS.map((m) => `${m.version} ${m.name}`), ahead: false });
  assert.equal(store.db.prepare('SELECT count(*) n FROM employers').get().n, 1);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('backupStore writes a consistent copy (WAL included), prunes and copies off-site', () => {
  const dir = tmp();
  const file = path.join(dir, 'sourcing.db');
  const store = openStore(file);
  store.upsertEmployer({ slug: 'acme', name: 'Acme' }); // sits in the WAL until a checkpoint
  const days = ['2026-11-01', '2026-11-02', '2026-11-03'];
  let r;
  for (const d of days) r = backupStore(file, { dir: path.join(dir, 'b'), keep: 2, copyTo: path.join(dir, 'off'), now: new Date(`${d}T06:00:00Z`) });
  store.close();
  assert.equal(r.integrity, 'ok');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'b')).sort(), ['sourcing-20261102-060000.db', 'sourcing-20261103-060000.db']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'off')).sort(), ['sourcing-20261102-060000.db', 'sourcing-20261103-060000.db']);
  const copy = new DatabaseSync(r.file, { readOnly: true });
  assert.equal(copy.prepare('SELECT count(*) n FROM employers').get().n, 1);
  assert.equal(copy.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  copy.close();
  assert.throws(() => backupStore(path.join(dir, 'missing.db'), { dir }), /no store/);
  assert.deepEqual(prune(path.join(dir, 'b'), 5), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('prune rotates by total size too, and always keeps the newest', () => {
  const dir = tmp();
  for (const d of ['01', '02', '03']) fs.writeFileSync(path.join(dir, `sourcing-202611${d}-060000.db`), Buffer.alloc(100));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a backup');
  assert.deepEqual(prune(dir, 10, 250), ['sourcing-20261101-060000.db']);
  assert.deepEqual(prune(dir, 10, 50), ['sourcing-20261102-060000.db']); // newest kept even if over the cap
  assert.deepEqual(fs.readdirSync(dir).sort(), ['notes.txt', 'sourcing-20261103-060000.db']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('data folder and settings come from the environment and settings.json', () => {
  const dir = tmp();
  assert.equal(dataDir({ CLEARLIST_DATA: dir }), path.resolve(dir));
  assert.match(dataDir({}), /data$/);
  assert.deepEqual(loadSettings({ dir, env: {} }).backup, { keep: 14, maxMB: 200, copyTo: null });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ backup: { maxMB: 50, copyTo: 'X:/off' } }));
  assert.deepEqual(loadSettings({ dir, env: {} }).backup, { keep: 14, maxMB: 50, copyTo: 'X:/off' });
  assert.equal(loadSettings({ dir, env: { CLEARLIST_BACKUP_COPY: 'Y:/env' } }).backup.copyTo, 'Y:/env');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ broken');
  assert.throws(() => loadSettings({ dir, env: {} }));
  fs.rmSync(dir, { recursive: true, force: true });
});
