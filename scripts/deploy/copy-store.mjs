// Copy a job store safely for the cutover: VACUUM INTO a temporary file, check integrity and
// that every table has the same row count, then rename into place. Never changes the source.
//   node scripts/deploy/copy-store.mjs <from.db> <to.db>
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [from, to] = process.argv.slice(2);
if (!from || !to) {
  console.error('usage: node scripts/deploy/copy-store.mjs <from.db> <to.db>');
  process.exit(2);
}
if (fs.existsSync(to)) {
  console.error(`${to} already exists; not overwriting`);
  process.exit(1);
}
const counts = (db) => Object.fromEntries(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .map(({ name }) => [name, db.prepare(`SELECT count(*) n FROM "${name}"`).get().n]),
);
const partial = `${to}.partial`;
fs.rmSync(partial, { force: true });
const src = new DatabaseSync(from, { readOnly: true });
let before;
try {
  src.prepare('VACUUM INTO ?').run(partial);
  before = counts(src);
} finally {
  src.close();
}
const dst = new DatabaseSync(partial, { readOnly: true });
let integrity;
let after;
try {
  integrity = dst.prepare('PRAGMA integrity_check').get().integrity_check;
  after = counts(dst);
} finally {
  dst.close();
}
if (integrity !== 'ok' || JSON.stringify(before) !== JSON.stringify(after)) {
  fs.rmSync(partial, { force: true });
  console.error(`copy check failed: integrity ${integrity}, before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
  process.exit(1);
}
fs.renameSync(partial, to);
console.log(JSON.stringify(after));
