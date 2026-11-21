// Safe SQLite backups. The store runs in WAL mode, where recent writes can sit in the -wal file,
// so a plain file copy can be stale or torn. VACUUM INTO writes a complete, consistent copy.
// A backup is written under a temporary name and only renamed to sourcing-*.db once it passes an
// integrity check, so a failed or half-written file can never count as a backup or push out a
// good one during rotation.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = /^sourcing-\d{8}-\d{6}\.db$/;

function stamp(d) {
  return d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

/**
 * Rotate backups in a folder: keep the newest ones while there are at most `keep` of them and
 * they total at most `maxBytes`. The newest is always kept. Returns the names removed.
 */
export function prune(dir, keep, maxBytes = Infinity) {
  const newestFirst = fs.readdirSync(dir).filter((n) => NAME.test(n)).sort().reverse();
  const removed = [];
  let total = 0;
  newestFirst.forEach((n, i) => {
    total += fs.statSync(path.join(dir, n)).size;
    if (i > 0 && (i >= keep || total > maxBytes)) {
      fs.rmSync(path.join(dir, n));
      removed.push(n);
    }
  });
  return removed.reverse();
}

function integrityOf(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare('PRAGMA integrity_check').get().integrity_check;
  } finally {
    db.close();
  }
}

/**
 * Back up a store: VACUUM INTO a temporary file, check its integrity, rename it to
 * <dir>/sourcing-YYYYMMDD-HHMMSS.db, rotate by count and total size, then copy it to `copyTo`
 * (rotated there too) when set. A failed second copy does not fail the backup: it is reported
 * in `copyError`.
 * @returns {{ file: string, bytes: number, integrity: string, pruned: string[], copiedTo: string|null, copyError: string|null }}
 */
export function backupStore(dbFile, { dir, keep = 14, maxMB = 200, copyTo = null, now = new Date() } = {}) {
  if (!fs.existsSync(dbFile)) throw new Error(`no store at ${dbFile}`);
  const maxBytes = maxMB * 1024 * 1024;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sourcing-${stamp(now)}.db`);
  if (fs.existsSync(file)) throw new Error(`backup already exists: ${file}`);
  const partial = `${file}.partial`;

  let integrity;
  try {
    fs.rmSync(partial, { force: true });
    const src = new DatabaseSync(dbFile, { readOnly: true });
    try {
      src.prepare('VACUUM INTO ?').run(partial);
    } finally {
      src.close();
    }
    integrity = integrityOf(partial);
    if (integrity !== 'ok') throw new Error(`backup failed its integrity check: ${integrity}`);
    fs.renameSync(partial, file);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }

  const pruned = prune(dir, keep, maxBytes);
  let copiedTo = null;
  let copyError = null;
  if (copyTo) {
    const target = path.join(copyTo, path.basename(file));
    try {
      fs.mkdirSync(copyTo, { recursive: true });
      fs.copyFileSync(file, `${target}.partial`);
      fs.renameSync(`${target}.partial`, target);
      prune(copyTo, keep, maxBytes);
      copiedTo = target;
    } catch (err) {
      // Best effort: on Linux the cleanup itself throws ENOTDIR when the folder could not be made.
      try { fs.rmSync(`${target}.partial`, { force: true }); } catch { /* nothing was written */ }
      copyError = err.message;
    }
  }
  return { file, bytes: fs.statSync(file).size, integrity, pruned, copiedTo, copyError };
}
