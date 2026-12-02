// Sourcing funnel report: node scripts/funnel-report.mjs [--db <sourcing.db>] [--days 12] [--date YYYY-MM-DD] [--json] [--out <file>]
// Opens the store read-only (never migrates it), so it is safe against the live store.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { dataPath } from '../server/config.js';
import { funnelReport, funnelMarkdown } from '../server/sourcing/funnel.js';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: dataPath('sourcing.db') },
    days: { type: 'string', default: '12' },
    date: { type: 'string' },
    json: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});

if (!fs.existsSync(values.db)) {
  console.error(`no store at ${values.db}`);
  process.exit(1);
}
const days = Number(values.days);
if (!Number.isInteger(days) || days < 1 || days > 90) {
  // Match results are kept 90 days: a longer window would count its first kept day as all new.
  console.error('--days must be a whole number from 1 to 90');
  process.exit(1);
}
if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) {
  console.error('--date must look like 2026-12-02');
  process.exit(1);
}

// The store runs in WAL mode: recent writes sit in the -wal file until a checkpoint.
function fileBytes(file) {
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

const db = new DatabaseSync(values.db, { readOnly: true });
let report;
try {
  report = funnelReport(db, { runDate: values.date, days });
} finally {
  db.close();
}
const text = values.json ? JSON.stringify(report, null, 2) : funnelMarkdown(report, { dbBytes: fileBytes(values.db) + fileBytes(`${values.db}-wal`) });
if (values.out) fs.writeFileSync(values.out, text);
else console.log(text);
