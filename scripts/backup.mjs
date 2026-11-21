// Back up the job store safely (VACUUM INTO) into <data>/backups, rotated by count and size.
//   node scripts/backup.mjs [--db <sourcing.db>]
// Limits and an optional second folder come from <data>/settings.json:
//   "backup": { "keep": 14, "maxMB": 200, "copyTo": null }   (or CLEARLIST_BACKUP_COPY)
// Exit code 1 if the backup fails.
import { parseArgs } from 'node:util';
import { dataPath, loadSettings } from '../server/config.js';
import { backupStore } from '../server/db/backup.js';

const { values } = parseArgs({ options: { db: { type: 'string', default: dataPath('sourcing.db') } } });
const { backup } = loadSettings();
try {
  const r = backupStore(values.db, { dir: dataPath('backups'), keep: backup.keep, maxMB: backup.maxMB, copyTo: backup.copyTo });
  console.log(`backup ok: ${r.file} (${Math.round(r.bytes / 1024)} KB, integrity ${r.integrity}; limits ${backup.keep} files / ${backup.maxMB} MB)`);
  if (r.copiedTo) console.log(`copied to ${r.copiedTo}`);
  // The local backup is good either way; a failed second copy is a warning, not a failure.
  if (r.copyError) console.warn(`warning: second copy to ${backup.copyTo} failed: ${r.copyError}`);
  if (r.pruned.length) console.log(`removed ${r.pruned.length} old backup(s)`);
} catch (err) {
  console.error(`backup FAILED: ${err.message}`);
  process.exit(1);
}
