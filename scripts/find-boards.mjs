// Finds candidate boards for the DFW employers Clearlist cannot read yet (server/sourcing/finder.js)
// and writes them to data/seeds/found-boards.json as unapproved entries. The DFW run takes only
// entries marked "approved": true (open the sample posting first); deleting or unapproving an entry
// retires the board on the next run.
//   node scripts/find-boards.mjs [--db path] [--only slug,slug] [--limit N] [--ats a,b] [--interval-ms N] [--write]
// Workable rate-limits at one request a second: run it on its own with --ats workable --interval-ms 4000.
// Without --write it only prints what it found. The store is opened read-only.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createHttpClient } from '../server/sourcing/http.js';
import { findBoard, unreadEmployers, takenBoards, FINDER_ADAPTERS } from '../server/sourcing/finder.js';
import { dataPath, repoRoot } from '../server/config.js';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: dataPath('sourcing.db') },
    only: { type: 'string' },
    limit: { type: 'string' },
    write: { type: 'boolean', default: false },
    ats: { type: 'string' },
    'interval-ms': { type: 'string' },
    out: { type: 'string', default: path.join(repoRoot, 'data', 'seeds', 'found-boards.json') },
  },
});

const db = new DatabaseSync(values.db, { readOnly: true });
let employers = unreadEmployers(db);
const taken = takenBoards(db);
db.close();
if (values.only) {
  const want = new Set(values.only.split(',').map((s) => s.trim()));
  employers = employers.filter((e) => want.has(e.slug));
}
if (values.limit) employers = employers.slice(0, Number(values.limit));

const previous = fs.existsSync(values.out) ? JSON.parse(fs.readFileSync(values.out, 'utf8')).boards || [] : [];
const found = new Map(previous.map((b) => [b.slug, b]));
// A board already suggested for one employer is never offered for another.
for (const b of previous) taken.add(`${b.ats}|${b.boardKey}`);

const adapters = values.ats ? Object.fromEntries(values.ats.split(',').map((a) => a.trim()).map((a) => {
  if (!FINDER_ADAPTERS[a]) throw new Error(`unknown ATS "${a}" (known: ${Object.keys(FINDER_ADAPTERS).join(', ')})`);
  return [a, FINDER_ADAPTERS[a]];
})) : FINDER_ADAPTERS;
const http = createHttpClient(values['interval-ms'] ? { minIntervalMs: Number(values['interval-ms']) } : {});
const report = { tried: 0, found: 0, errors: [] };
let next = 0;
// A few employers at a time: each ATS host is paced by the client, so this only overlaps hosts.
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < employers.length) {
    const e = employers[next++];
    const own = found.get(e.slug);
    const r = await findBoard(e, { http, adapters, taken: own ? new Set([...taken].filter((k) => k !== `${own.ats}|${own.boardKey}`)) : taken });
    report.tried++;
    if (report.tried % 25 === 0) console.error(`… ${report.tried}/${employers.length} employers, ${report.found} found, ${http.stats.requests} requests`);
    if (r?.error) { report.errors.push(`${e.slug}: ${r.error}`); continue; }
    if (!r) continue;
    taken.add(`${r.ats}|${r.boardKey}`);
    report.found++;
    // A re-found board keeps its approval; a different board for the same employer starts unapproved.
    const approved = own && own.ats === r.ats && own.boardKey === r.boardKey ? own.approved === true : false;
    found.set(e.slug, { slug: e.slug, name: e.name, ats: r.ats, boardKey: r.boardKey, total: r.total, dfwJobs: r.dfwJobs, sampleUrl: r.sampleUrl, foundAt: new Date().toISOString(), approved });
    console.log(`${e.name}: ${r.ats}:${r.boardKey} (${r.total} jobs, ${r.dfwJobs} in DFW) ${r.sampleUrl}`);
  }
}));

console.log(`\ntried ${report.tried} employers, found ${report.found} boards, ${report.errors.length} to retry; ${http.stats.requests} requests, ${http.stats.robotsBlocked} blocked by robots.txt`);
for (const err of report.errors) console.log(`  retry: ${err}`);
if (values.write) {
  const doc = {
    _comment: 'Written by scripts/find-boards.mjs. Candidate boards for DFW employers, found under their own name on a keyless public job API and listing jobs in DFW. The DFW run uses only entries with "approved": true; remove or unapprove an entry to retire its board.',
    generatedAt: new Date().toISOString(),
    boards: [...found.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
  };
  // Written beside the target and renamed, so a crash never leaves half a file for the run to read.
  const tmp = `${values.out}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, values.out);
  console.log(`wrote ${doc.boards.length} boards to ${values.out}`);
}
