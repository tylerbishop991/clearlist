// Safe SQLite backups. The store runs in WAL mode, where recent writes can sit in the -wal file,
// so a plain file copy can be stale or torn. VACUUM INTO writes a complete, consistent copy.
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

/**
 * Back up a store: VACUUM INTO <dir>/sourcing-YYYYMMDD-HHMMSS.db, check the copy's integrity,
 * rotate by count and total size, and copy the new file to `copyTo` (rotated there too) when set.
 * @returns {{ file: string, bytes: number, integrity: string, pruned: string[], copiedTo: string|null }}
 */
export function backupStore(dbFile, { dir, keep = 14, maxMB = 200, copyTo = null, now = new Date() } = {}) {
  const maxBytes = maxMB * 1024 * 1024;
  if (!fs.existsSync(dbFile)) throw new Error(`no store at ${dbFile}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sourcing-${stamp(now)}.db`);
  if (fs.existsSync(file)) throw new Error(`backup already exists: ${file}`);

  const src = new DatabaseSync(dbFile);
  try {
    src.prepare('VACUUM INTO ?').run(file);
  } finally {
    src.close();
  }

  const copy = new DatabaseSync(file, { readOnly: true });
  let integrity;
  try {
    integrity = copy.prepare('PRAGMA integrity_check').get().integrity_check;
  } finally {
    copy.close();
  }
  if (integrity !== 'ok') {
    fs.rmSync(file);
    throw new Error(`backup failed its integrity check: ${integrity}`);
  }

  const pruned = prune(dir, keep, maxBytes);
  let copiedTo = null;
  if (copyTo) {
    fs.mkdirSync(copyTo, { recursive: true });
    copiedTo = path.join(copyTo, path.basename(file));
    fs.copyFileSync(file, copiedTo);
    prune(copyTo, keep, maxBytes);
  }
  return { file, bytes: fs.statSync(file).size, integrity, pruned, copiedTo };
}
