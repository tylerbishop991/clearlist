import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { migrate, schemaShape, schemaChanges } from '../../server/db/migrations.js';
import { MIGRATIONS, openStore } from '../../server/sourcing/store.js';
import { backupStore, prune } from '../../server/db/backup.js';
import { dataDir, loadSettings, repoRoot } from '../../server/config.js';

const version = (db) => db.prepare('PRAGMA user_version').get().user_version;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-db-'));
const shapeOf = (sql) => {
  const db = new DatabaseSync(':memory:');
  db.exec(sql);
  return schemaShape(db);
};

test('migrations are numbered 1..n with no gaps', () => {
  assert.deepEqual(MIGRATIONS.map((m) => m.version), MIGRATIONS.map((_, i) => i + 1));
});

test('every real migration is additive: earlier tables, columns and indexes survive', () => {
  const db = new DatabaseSync(':memory:');
  for (const m of MIGRATIONS) {
    const before = schemaShape(db);
    migrate(db, MIGRATIONS.filter((x) => x.version <= m.version));
    assert.deepEqual(schemaChanges(before, schemaShape(db)), [], `migration ${m.version} ${m.name}`);
  }
});

test('schemaChanges catches the ways a migration can break older code', () => {
  const base = 'CREATE TABLE t (a INTEGER, b TEXT); CREATE INDEX ix_a ON t (a);';
  const ok = (sql) => schemaChanges(shapeOf(base), shapeOf(sql));
  assert.deepEqual(ok(`${base} ALTER TABLE t ADD COLUMN c TEXT; CREATE TABLE u (x); CREATE INDEX ix_b ON t (b); CREATE UNIQUE INDEX ux ON u (x);`), []);
  assert.match(ok(`${base} ALTER TABLE t DROP COLUMN b;`).join(), /column t\.b removed/);
  assert.match(ok(`${base} ALTER TABLE t RENAME COLUMN b TO c;`).join(), /column t\.b removed/);
  assert.match(ok('CREATE TABLE t2 (a INTEGER, b TEXT);').join(), /table t removed/);
  assert.match(ok('CREATE TABLE t (a INTEGER, b TEXT);').join(), /index ix_a removed/);
  assert.match(ok(`${base} CREATE UNIQUE INDEX ux_b ON t (b);`).join(), /new unique index ux_b on existing table t/);
  assert.match(ok('CREATE TABLE t (a INTEGER, b TEXT NOT NULL); CREATE INDEX ix_a ON t (a);').join(), /t\.b became NOT NULL/);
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

test('a failing migration rolls everything back and names the migration', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' }]);
  assert.throws(() => migrate(db, [
    { version: 1, name: 'a', sql: '' },
    { version: 2, name: 'b', sql: 'CREATE TABLE b (x INTEGER);' },
    { version: 3, name: 'bad', sql: 'CREATE TABLE c (x INTEGER); CREATE TABLE a (x INTEGER);' },
  ]), /migration 3 \(bad\) failed/);
  assert.equal(version(db), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('b', 'c')").get().n, 0);
});

test('migrations may not control transactions themselves; trigger bodies are fine', () => {
  const db = new DatabaseSync(':memory:');
  assert.throws(() => migrate(db, [{ version: 1, name: 'sneaky', sql: 'CREATE TABLE p (x);\nCOMMIT;\nCREATE TABLE q (x);' }]), /must not begin, commit or roll back/);
  assert.equal(version(db), 0);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'p'").get().n, 0);
  const trigger = 'CREATE TABLE t (x);\nCREATE TRIGGER tr AFTER INSERT ON t\nBEGIN\n  SELECT 1;\nEND;';
  assert.equal(migrate(db, [{ version: 1, name: 'trigger', sql: trigger }]).applied.length, 1);
});

test('two connections opening a store with a pending migration apply it exactly once', () => {
  const dir = tmp();
  const file = path.join(dir, 's.db');
  const list = [
    { version: 1, name: 'a', sql: 'CREATE TABLE a (x INTEGER);' },
    { version: 2, name: 'b', sql: 'ALTER TABLE a ADD COLUMN y TEXT;' },
  ];
  const one = new DatabaseSync(file);
  const two = new DatabaseSync(file);
  for (const db of [one, two]) db.exec('PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL;');
  migrate(one, list.slice(0, 1));
  migrate(two, list.slice(0, 1));
  // Both saw version 1 earlier; the second must re-read inside its transaction and do nothing.
  assert.deepEqual(migrate(one, list).applied, ['2 b']);
  assert.deepEqual(migrate(two, list).applied, []);
  one.close();
  two.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a store newer than the code is left alone and reported as ahead', () => {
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

test('backupStore writes a consistent copy (WAL included), rotates and copies to a second folder', () => {
  const dir = tmp();
  const file = path.join(dir, 'sourcing.db');
  const store = openStore(file);
  store.upsertEmployer({ slug: 'acme', name: 'Acme' }); // sits in the WAL until a checkpoint
  let r;
  for (const d of ['2026-11-01', '2026-11-02', '2026-11-03']) {
    r = backupStore(file, { dir: path.join(dir, 'b'), keep: 2, copyTo: path.join(dir, 'off'), now: new Date(`${d}T06:00:00Z`) });
  }
  store.close();
  assert.equal(r.integrity, 'ok');
  assert.equal(r.copyError, null);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'b')).sort(), ['sourcing-20261102-060000.db', 'sourcing-20261103-060000.db']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'off')).sort(), ['sourcing-20261102-060000.db', 'sourcing-20261103-060000.db']);
  const copy = new DatabaseSync(r.file, { readOnly: true });
  assert.equal(copy.prepare('SELECT count(*) n FROM employers').get().n, 1);
  assert.equal(copy.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  copy.close();
  assert.throws(() => backupStore(path.join(dir, 'missing.db'), { dir }), /no store/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failed backup leaves nothing behind that rotation could mistake for a backup', () => {
  const dir = tmp();
  const junk = path.join(dir, 'not-a-db.db');
  fs.writeFileSync(junk, 'this is not sqlite');
  fs.mkdirSync(path.join(dir, 'b'));
  const good = path.join(dir, 'b', 'sourcing-20261101-060000.db');
  fs.writeFileSync(good, Buffer.alloc(10));
  assert.throws(() => backupStore(junk, { dir: path.join(dir, 'b'), keep: 1, now: new Date('2026-11-02T06:00:00Z') }));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'b')), ['sourcing-20261101-060000.db']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an unreachable second folder is reported, and the local backup still counts', () => {
  const dir = tmp();
  const file = path.join(dir, 'sourcing.db');
  openStore(file).close();
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'a file where a folder should be');
  const r = backupStore(file, { dir: path.join(dir, 'b'), copyTo: path.join(blocker, 'off') });
  assert.equal(r.integrity, 'ok');
  assert.equal(r.copiedTo, null);
  assert.ok(r.copyError);
  assert.ok(fs.existsSync(r.file));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('prune rotates by total size too, and always keeps the newest', () => {
  const dir = tmp();
  for (const d of ['01', '02', '03']) fs.writeFileSync(path.join(dir, `sourcing-202611${d}-060000.db`), Buffer.alloc(100));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a backup');
  fs.writeFileSync(path.join(dir, 'sourcing-20261204-060000.db.partial'), 'unfinished');
  assert.deepEqual(prune(dir, 10, 250), ['sourcing-20261101-060000.db']);
  assert.deepEqual(prune(dir, 10, 50), ['sourcing-20261102-060000.db']); // newest kept even if over the cap
  assert.deepEqual(fs.readdirSync(dir).sort(), ['notes.txt', 'sourcing-20261103-060000.db', 'sourcing-20261204-060000.db.partial']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('data folder and settings come from the environment and settings.json, and bad limits are refused', () => {
  const dir = tmp();
  const write = (backup) => fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ backup }));
  assert.equal(dataDir({ CLEARLIST_DATA: dir }), path.resolve(dir));
  assert.match(dataDir({}), /data$/);
  assert.deepEqual(loadSettings({ dir, env: {} }).backup, { keep: 14, maxMB: 200, copyTo: null });
  write({ maxMB: 50, copyTo: 'X:/off' });
  assert.deepEqual(loadSettings({ dir, env: {} }).backup, { keep: 14, maxMB: 50, copyTo: 'X:/off' });
  assert.equal(loadSettings({ dir, env: { CLEARLIST_BACKUP_COPY: 'Y:/env' } }).backup.copyTo, 'Y:/env');
  for (const bad of [{ keep: null }, { keep: 0 }, { keep: '3' }, { maxMB: null }, { maxMB: -1 }, { copyTo: '' }, { copyTo: 5 }]) {
    write(bad);
    assert.throws(() => loadSettings({ dir, env: {} }), /backup\./, JSON.stringify(bad));
  }
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ broken');
  assert.throws(() => loadSettings({ dir, env: {} }));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('entry points write runtime data under CLEARLIST_DATA, not the repo', () => {
  const dir = tmp();
  const env = { ...process.env, CLEARLIST_DATA: dir };
  const repoData = path.join(repoRoot, 'data');
  const before = fs.existsSync(repoData) ? fs.readdirSync(repoData).sort() : [];
  const report = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'coverage-report.mjs')], { env, encoding: 'utf8' });
  assert.equal(report.status, 0, report.stderr);
  const backup = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'backup.mjs')], { env, encoding: 'utf8' });
  assert.equal(backup.status, 0, backup.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'sourcing.db')));
  assert.ok(fs.existsSync(path.join(dir, 'reports')));
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 1);
  assert.deepEqual(fs.existsSync(repoData) ? fs.readdirSync(repoData).sort() : [], before);
  const failed = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'backup.mjs'), '--db', path.join(dir, 'missing.db')], { env, encoding: 'utf8' });
  assert.equal(failed.status, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
