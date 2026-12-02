// Finds boards for the DFW employers Clearlist cannot read yet (server/sourcing/finder.js) and
// writes them to data/seeds/found-boards.json, which the DFW run adds as seed hints.
//   node scripts/find-boards.mjs [--db path] [--only slug,slug] [--limit N] [--write]
// Without --write it only prints what it found. The store is opened read-only.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createHttpClient } from '../server/sourcing/http.js';
import { findBoard, unreadEmployers } from '../server/sourcing/finder.js';
import { dataPath, repoRoot } from '../server/config.js';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: dataPath('sourcing.db') },
    only: { type: 'string' },
    limit: { type: 'string' },
    write: { type: 'boolean', default: false },
    out: { type: 'string', default: path.join(repoRoot, 'data', 'seeds', 'found-boards.json') },
  },
});

const db = new DatabaseSync(values.db, { readOnly: true });
let employers = unreadEmployers(db);
db.close();
if (values.only) {
  const want = new Set(values.only.split(',').map((s) => s.trim()));
  employers = employers.filter((e) => want.has(e.slug));
}
if (values.limit) employers = employers.slice(0, Number(values.limit));

const http = createHttpClient();
const previous = fs.existsSync(values.out) ? JSON.parse(fs.readFileSync(values.out, 'utf8')).boards || [] : [];
const found = new Map(previous.map((b) => [b.slug, b]));
const report = { tried: 0, found: 0, errors: [] };
// A few employers at a time: each ATS host is paced by the client, so this only overlaps hosts.
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < employers.length) {
    const e = employers[next++];
    report.tried++;
    const r = await findBoard(e, { http });
    if (r?.error) { report.errors.push(`${e.slug}: ${r.error}`); continue; }
    if (!r) continue;
    report.found++;
    found.set(e.slug, { slug: e.slug, name: e.name, ats: r.ats, boardKey: r.boardKey, total: r.total, texasJobs: r.texasJobs, sampleUrl: r.sampleUrl, foundAt: new Date().toISOString() });
    console.log(`${e.name}: ${r.ats}:${r.boardKey} (${r.total} jobs, ${r.texasJobs} in Texas) ${r.sampleUrl}`);
  }
}));

console.log(`\ntried ${report.tried} employers, found ${report.found} boards, ${report.errors.length} to retry; ${http.stats.requests} requests, ${http.stats.robotsBlocked} blocked by robots.txt`);
for (const err of report.errors) console.log(`  retry: ${err}`);
if (values.write) {
  const doc = {
    _comment: 'Written by scripts/find-boards.mjs. Boards found for DFW employers under their own name on a keyless public job API, accepted only when they list a job in DFW or Texas.',
    generatedAt: new Date().toISOString(),
    boards: [...found.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
  };
  fs.writeFileSync(values.out, JSON.stringify(doc, null, 2) + '\n');
  console.log(`wrote ${doc.boards.length} boards to ${values.out}`);
}
