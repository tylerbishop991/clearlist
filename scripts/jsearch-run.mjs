// JSearch pass (server/sourcing/jsearch.js): a few Google for Jobs searches a day, kept under the
// free plan's monthly quota. Run by scripts/deploy/daily-run.cmd after sourcing; safe to run by hand.
//   node scripts/jsearch-run.mjs [--max-requests N] [--cap N] [--db path] [--status] [--dry-run]
// --status   prints requests used in the last 31 days, the cap, and what RapidAPI last said is left.
// --dry-run  prints the queries that would run, sends nothing.
// Without a key (RAPIDAPI_KEY, or a RAPIDAPI_KEY= line in <data folder>/.env) it does nothing and
// exits 0. Setup: docs/JSEARCH-SETUP.md.
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createHttpClient } from '../server/sourcing/http.js';
import { createLogger } from '../server/sourcing/log.js';
import { openStore } from '../server/sourcing/store.js';
import { takenBoards } from '../server/sourcing/finder.js';
import { toSeed } from '../server/sourcing/national-seeds.js';
import { closeStaleFeedJobs, envValue, loadRapidApiKey, redact, runJsearch, addFeedBoards, dueQueries, requestsUsed, DEFAULT_MONTHLY_CAP, WINDOW_DAYS, JSEARCH_ROBOTS_EXCEPTION, SERVICE } from '../server/sourcing/jsearch.js';
import { dataPath } from '../server/config.js';

const { values } = parseArgs({
  options: {
    'max-requests': { type: 'string', default: '4' },
    cap: { type: 'string', default: envValue('JSEARCH_MONTHLY_CAP', { envFile: dataPath('.env') }) || String(DEFAULT_MONTHLY_CAP) },
    db: { type: 'string', default: dataPath('sourcing.db') },
    status: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
  },
});
const cap = Number(values.cap);
const maxRequests = Number(values['max-requests']);
if (!Number.isInteger(cap) || cap < 0 || cap > 200) throw new Error('--cap must be a whole number from 0 to 200 (the free plan allows 200 a month)');
if (!Number.isInteger(maxRequests) || maxRequests < 0) throw new Error('--max-requests must be a whole number');

if (values.status) {
  const db = new DatabaseSync(values.db, { readOnly: true });
  let used = 0;
  let last = null;
  try {
    used = requestsUsed(db);
    last = db.prepare("SELECT at, remaining FROM api_requests WHERE service = ? AND remaining IS NOT NULL ORDER BY at DESC LIMIT 1").get(SERVICE);
  } catch {
    // No api_requests table yet: nothing has run.
  }
  console.log(`JSearch: ${used} of ${cap} requests used in the last ${WINDOW_DAYS} days (${Math.max(cap - used, 0)} left before Clearlist stops).`);
  console.log(last ? `RapidAPI's own count on ${last.at}: ${last.remaining} requests left on your plan this month.` : 'RapidAPI has not reported a count yet.');
  process.exit(0);
}

const store = openStore(values.db);
const key = loadRapidApiKey({ envFile: dataPath('.env') });
if (!key) {
  // Jobs from earlier passes still leave once the feed stops listing them.
  const closed = closeStaleFeedJobs(store);
  console.log(`JSearch: no RAPIDAPI_KEY set, skipped (see docs/JSEARCH-SETUP.md)${closed ? `; closed ${closed} feed jobs no longer listed` : ''}.`);
  process.exit(0);
}

if (values['dry-run']) {
  console.log(`would run: ${dueQueries(store.db, maxRequests).map((q) => q.key).join(', ')} (used ${requestsUsed(store.db)} of ${cap})`);
  process.exit(0);
}

const day = new Date().toISOString().slice(0, 10);
const logger = createLogger({ file: dataPath('logs', `jsearch-${day}.jsonl`), console: false });
// No retries (each one would spend a request) and the robots.txt exception the owner approved.
const http = createHttpClient({ logger, maxRetries: 0, robotsExceptions: [JSEARCH_ROBOTS_EXCEPTION] });
const boardHttp = createHttpClient({ logger, maxRetries: 0 });
try {
  const r = await runJsearch({ store, http, boardHttp, key, maxRequests, cap, logger });
  const added = addFeedBoards(dataPath('jsearch-boards.json'), r.boards, { taken: new Set([...takenBoards(store.db)].map((k) => k.toLowerCase())), toSeed });
  logger.info('jsearch pass done', { ...r, boards: r.boards.length, boardsAdded: added });
  console.log(`JSearch: ${r.requests} requests, ${r.results} results, ${r.stored} stored with the employer's own posting, ${added} new employer boards; ${r.closed} closed as no longer listed; leads ${JSON.stringify(r.leads)}${r.stopped ? `; stopped: ${r.stopped}` : ''}`);
  console.log(`JSearch: ${requestsUsed(store.db)} of ${cap} requests used in the last ${WINDOW_DAYS} days.`);
} catch (err) {
  console.error(`JSearch pass failed: ${redact(err.message, key)}`);
  process.exitCode = 1;
}
