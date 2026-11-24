// CLI: npm run source:dfw -- [--limit N] [--only slug,slug] [--rediscover] [--db path] [--seeds path]
// Prints a run summary to stdout; structured logs go to stderr and data/logs/sourcing-<date>.jsonl.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHttpClient } from './http.js';
import { createLogger } from './log.js';
import { openStore } from './store.js';
import { loadSeeds } from './seeds.js';
import { runPipeline } from './pipeline.js';
import { dataPath } from '../config.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const { values } = parseArgs({
  options: {
    limit: { type: 'string' },
    only: { type: 'string' },
    rediscover: { type: 'boolean', default: false },
    db: { type: 'string', default: dataPath('sourcing.db') },
    seeds: { type: 'string', default: path.join(root, 'data', 'seeds', 'dfw-employers.json') },
    concurrency: { type: 'string', default: '8' },
    quiet: { type: 'boolean', default: false },
    'max-minutes': { type: 'string', default: '45' },
  },
});

const day = new Date().toISOString().slice(0, 10);
const logger = createLogger({ file: dataPath('logs', `sourcing-${day}.jsonl`), console: !values.quiet });
const http = createHttpClient({ logger });
const store = openStore(values.db);
if (store.schema.applied.length) logger.info('store migrated', store.schema);
// A store from a newer release still works (migrations are additive), but say so: it usually
// means this release was rolled back.
if (store.schema.ahead) logger.warn('store schema is newer than this release', store.schema);

let employers = loadSeeds(values.seeds);
if (values.only) {
  const want = new Set(values.only.split(',').map((s) => s.trim()));
  employers = employers.filter((e) => want.has(e.slug));
}
// Least recently checked first, so employers deferred by the time budget go first next run.
const lastChecked = new Map(
  store.db.prepare('SELECT e.slug, MAX(b.last_checked_at) t FROM employers e LEFT JOIN employer_boards b ON b.employer_id = e.id GROUP BY e.slug').all().map((r) => [r.slug, r.t || ''])
);
employers.sort((a, b) => (lastChecked.get(a.slug) ?? '').localeCompare(lastChecked.get(b.slug) ?? ''));
if (values.limit) employers = employers.slice(0, Number(values.limit));

// A run can end halfway with little or no trace: a promise that never settles (Node exits 13), or
// another early exit. Any exit before the summary is written is a failure the logs must name, so
// the daily run log and the page say the collection did not finish.
let finished = false;
process.on('exit', (code) => {
  if (finished) return;
  logger.error('sourcing run ended before it finished', { runId: logger.runId, exitCode: code });
  console.error(`sourcing run ended before it finished (no summary written, exit code ${code || 1})`);
  if (!code) process.exitCode = 1;
});

const stats = await runPipeline({ employers, store, http, logger, runId: logger.runId, rediscover: values.rediscover, concurrency: Number(values.concurrency), deadline: Date.now() + Number(values['max-minutes']) * 60000 });
store.close();

const t = stats.totals;
const lines = [
  `run ${stats.runId}: ${t.employers} employers`,
  `discovery: ${Object.entries(t.discovered).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`,
  `boards: ${t.boards.ok} ok, ${t.boards.error} failed; unsupported ATS seen: ${Object.entries(t.unsupportedAts).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`,
  `deferred to next run (time budget): ${t.deferred || 0}`,
  `jobs: ${t.fetched} scanned, ${t.relevant} in target role families, ${t.eligible} DFW or US-remote; ${t.inserted} new, ${t.updated} refreshed, ${t.closed} closed`,
  `http: ${stats.http.requests} requests, ${stats.http.retries} retries, ${stats.http.robotsBlocked} blocked by robots.txt`,
  '',
  ...stats.employers.map((e) => {
    const b = e.boards.map((x) => (x.status === 'ok' ? `${x.ats}:${x.boardKey} ${x.relevant}/${x.total} relevant, ${x.eligible} eligible` : `${x.ats}:${x.boardKey || '?'} ${x.status}${x.error ? ` (${x.error})` : ''}`)).join(' | ');
    return `  ${e.slug.padEnd(24)} ${String(e.discovery).padEnd(11)} ${b || '-'}`;
  }),
];
console.log(lines.join('\n'));
fs.mkdirSync(dataPath('logs'), { recursive: true });
fs.writeFileSync(dataPath('logs', `sourcing-run-${stats.runId}.json`), JSON.stringify(stats, null, 2));
finished = true;
