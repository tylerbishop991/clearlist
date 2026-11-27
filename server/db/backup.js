// Safe SQLite backups. The store runs in WAL mode, where recent writes can sit in the -wal file,
// so a plain file copy can be stale or torn. VACUUM INTO writes a complete, consistent copy.
// A backup is written under a temporary name and only renamed to sourcing-*.db once it passes an
// integrity check, so a failed or half-written file can never count as a backup or push out a
// good one during rotation.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = /^sourcing-\d{8}-\d{6}\.db$/;
const PROFILE_NAME = /^profile-\d{8}-\d{6}\.json$/;

function stamp(d) {
  return d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

/**
 * Rotate backups in a folder: keep the newest ones while there are at most `keep` of them and
 * they total at most `maxBytes`. The newest is always kept. Returns the names removed.
 */
export function prune(dir, keep, maxBytes = Infinity, name = NAME) {
  const newestFirst = fs.readdirSync(dir).filter((n) => name.test(n)).sort().reverse();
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

/**
 * Back up the profile Clearlist owns (Profile → Make it Clearlist's own): one JSON file with the
 * current profile and every saved version, <dir>/profile-YYYYMMDD-HHMMSS.json, kept and rotated
 * like the store's backups (and copied to copyTo when set). Before the profile is owned it lives
 * in its original file outside Clearlist, so there is nothing to do: returns null.
 * Restore: copy "profile" to <data>/profile.json, each of "versions" to
 * <data>/profile-versions/NNNN.json, and "wants" to <data>/wants.json (see docs/DEPLOY.md).
 */
/** wants.json for the bundle; a damaged one is kept as its text, so the rest of the bundle is still saved. */
function readWants(file) {
  const text = fs.readFileSync(file, 'utf8');
  try { return JSON.parse(text); } catch { return { damaged: true, text }; }
}

export function backupProfile(dataDir, { dir, keep = 14, copyTo = null, now = new Date() } = {}) {
  const own = path.join(dataDir, 'profile.json');
  // What you want (wants.json) rides in the same bundle: it is the other half of your matching profile.
  const wantsFile = path.join(dataDir, 'wants.json');
  const hasOwn = fs.existsSync(own), hasWants = fs.existsSync(wantsFile);
  if (!hasOwn && !hasWants) return null;
  const vdir = path.join(dataDir, 'profile-versions');
  const versions = fs.existsSync(vdir)
    ? fs.readdirSync(vdir).filter((n) => /^\d{4}\.json$/.test(n)).sort().map((n) => JSON.parse(fs.readFileSync(path.join(vdir, n), 'utf8')))
    : [];
  const bundle = { kind: 'clearlist-profile-backup', at: now.toISOString(), profile: hasOwn ? JSON.parse(fs.readFileSync(own, 'utf8')) : null, versions, wants: hasWants ? readWants(wantsFile) : null };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `profile-${stamp(now)}.json`);
  if (fs.existsSync(file)) throw new Error(`backup already exists: ${file}`);
  fs.writeFileSync(`${file}.partial`, `${JSON.stringify(bundle, null, 2)}\n`);
  fs.renameSync(`${file}.partial`, file);
  const pruned = prune(dir, keep, Infinity, PROFILE_NAME);
  let copiedTo = null;
  let copyError = null;
  if (copyTo) {
    const target = path.join(copyTo, path.basename(file));
    try {
      fs.mkdirSync(copyTo, { recursive: true });
      fs.copyFileSync(file, target);
      prune(copyTo, keep, Infinity, PROFILE_NAME);
      copiedTo = target;
    } catch (err) { copyError = err.message; }
  }
  return { file, versions: versions.length, pruned, copiedTo, copyError };
}
