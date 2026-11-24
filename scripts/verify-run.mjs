// Check that the postings Clearlist shows are still up (server/sourcing/verify.js): today's list,
// saved and applied jobs first, then the rest of the Jobs board within a time budget. Dead postings
// close, so they drop off the pages. Runs in the daily task after matching.
//   node scripts/verify-run.mjs [--db <sourcing.db>] [--budget-minutes 20]
// Writes <data>/logs/verify-run-<date>.json. Exit codes: 0 ok, 1 failed.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { dataPath } from '../server/config.js';
import { createHttpClient } from '../server/sourcing/http.js';
import { verifyPostings } from '../server/sourcing/verify.js';
import { localDate } from '../server/matching/run.js';

const { values } = parseArgs({ options: { db: { type: 'string', default: dataPath('sourcing.db') }, 'budget-minutes': { type: 'string', default: '20' } } });
const budget = Number(values['budget-minutes']);

let store;
try {
  store = openStore(values.db);
  const at = new Date().toISOString();
  const r = await verifyPostings({ store, http: createHttpClient({ maxRetries: 1, maxBytes: 3 * 1024 * 1024 }), budgetMs: (Number.isFinite(budget) && budget >= 0 ? budget : 20) * 60000 });
  console.log(`verify-run: ${r.checked} checked, ${r.live} live, ${r.dead} dead, ${r.unverified} could not be checked, ${r.skipped} left for later (${Math.round(r.ms / 1000)} s)`);
  for (const d of r.deadJobs) console.log(`  dead: ${d.title} (${d.detail || d.reason}) ${d.url}`);
  try {
    fs.mkdirSync(dataPath('logs'), { recursive: true });
    fs.writeFileSync(dataPath('logs', `verify-run-${localDate(at)}.json`), JSON.stringify({ at, ...r }, null, 2));
  } catch (err) {
    console.warn(`verify-run: checks saved, but the log could not be written: ${err.message}`);
  }
} catch (err) {
  console.error(`verify-run FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  store?.close();
}
