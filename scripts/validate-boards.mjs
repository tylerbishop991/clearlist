// Builds data/seeds/national-employers.json, the national pass's seed list, from published ATS slug
// lists (server/sourcing/national-seeds.js). Each candidate board is read once through the polite
// client; it is kept only when it lists a role-family job in DFW or US-remote. Boards the store
// already holds are skipped. Results go to a resumable state file, one JSON line per board.
//   node scripts/validate-boards.mjs --feashliaa <dir> --lastround <csv> [--ats a,b] [--limit N]
//        [--db path] [--state file] [--write] [--max-seeds N] [--out file]
// The lists are downloaded by hand once (see docs/MORE-JOBS-PLAN.md, D9) and never committed.
// --limit caps the boards checked this run; run it again to continue where it stopped.
// --write turns the state file into the seed list (best boards first, at most --max-seeds).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createHttpClient } from '../server/sourcing/http.js';
import { takenBoards, isTransient } from '../server/sourcing/finder.js';
import { SEED_ADAPTERS, SOURCES, parseFeashliaa, parseLastRound, mergeCandidates, checkBoard, toSeed } from '../server/sourcing/national-seeds.js';
import { dataPath, repoRoot } from '../server/config.js';

const { values } = parseArgs({
  options: {
    feashliaa: { type: 'string' },
    lastround: { type: 'string' },
    ats: { type: 'string', default: Object.keys(SEED_ADAPTERS).join(',') },
    limit: { type: 'string' },
    db: { type: 'string', default: dataPath('sourcing.db') },
    state: { type: 'string', default: dataPath('national-seed-checks.jsonl') },
    write: { type: 'boolean', default: false },
    'max-seeds': { type: 'string' },
    out: { type: 'string', default: path.join(repoRoot, 'data', 'seeds', 'national-employers.json') },
  },
});

const wanted = values.ats.split(',').map((a) => a.trim()).filter(Boolean);
for (const a of wanted) if (!SEED_ADAPTERS[a]) throw new Error(`unknown ATS "${a}" (known: ${Object.keys(SEED_ADAPTERS).join(', ')})`);

const lists = [];
if (values.feashliaa) {
  for (const ats of wanted) {
    const file = path.join(values.feashliaa, `${ats}.json`);
    if (fs.existsSync(file)) lists.push(parseFeashliaa(ats, JSON.parse(fs.readFileSync(file, 'utf8'))));
  }
}
if (values.lastround) lists.push(parseLastRound(fs.readFileSync(values.lastround, 'utf8')).filter((c) => wanted.includes(c.ats)));
// Boards on both lists first: two sources agreeing makes a live board likelier.
const candidates = mergeCandidates(...lists).sort((a, b) => b.via.length - a.via.length);

// The state file: the latest result per board. A transient failure is tried again next run.
const idOf = (c) => `${c.ats}|${c.boardKey.toLowerCase()}`;
const results = new Map();
if (fs.existsSync(values.state)) {
  for (const line of fs.readFileSync(values.state, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      results.set(r.id, r);
    } catch {
      // A line cut short by a crash: that board is checked again.
    }
  }
}

const db = new DatabaseSync(values.db, { readOnly: true });
const taken = new Set([...takenBoards(db)].map((k) => k.toLowerCase()));
db.close();

let todo = candidates.filter((c) => !taken.has(idOf(c)) && (!results.has(idOf(c)) || results.get(idOf(c)).transient));
if (values.limit) todo = todo.slice(0, Number(values.limit));
console.error(`${candidates.length} candidates, ${taken.size} boards already in the store, ${results.size} checked before; checking ${todo.length}`);

const http = createHttpClient({});
const out = fs.createWriteStream(values.state, { flags: 'a' });
const report = { checked: 0, kept: 0, gone: 0, retry: 0 };
// One worker per ATS: each API host is paced by the client, so this only overlaps hosts.
const byAts = Map.groupBy(todo, (c) => c.ats);
await Promise.all([...byAts.values()].map(async (queue) => {
  for (const c of queue) {
    const base = { id: idOf(c), ats: c.ats, boardKey: c.boardKey, name: c.name, via: c.via, at: new Date().toISOString() };
    let r;
    try {
      r = { ...base, ...(await checkBoard(c, { http })) };
      if (r.eligible > 0) report.kept++;
    } catch (err) {
      const transient = isTransient(err);
      r = { ...base, error: String(err.message).slice(0, 200), transient };
      if (transient) report.retry++;
      else report.gone++;
    }
    results.set(r.id, r);
    out.write(JSON.stringify(r) + '\n');
    if (++report.checked % 100 === 0) console.error(`… ${report.checked}/${todo.length} checked, ${report.kept} kept, ${report.gone} gone, ${report.retry} to retry, ${http.stats.requests} requests`);
  }
}));
await new Promise((resolve) => out.end(resolve));
console.log(`checked ${report.checked}: ${report.kept} kept, ${report.gone} gone or empty-handed, ${report.retry} to retry; ${http.stats.requests} requests, ${http.stats.robotsBlocked} blocked by robots.txt`);

if (values.write) {
  const kept = [...results.values()].filter((r) => r.eligible > 0 && !taken.has(r.id)).sort((a, b) => b.eligible - a.eligible || a.id.localeCompare(b.id));
  const max = values['max-seeds'] ? Number(values['max-seeds']) : kept.length;
  const seen = new Set();
  const employers = [];
  for (const r of kept) {
    const seed = toSeed(r, r, r.at);
    if (seen.has(seed.slug)) continue;
    seen.add(seed.slug);
    employers.push(seed);
    if (employers.length >= max) break;
  }
  const doc = {
    _comment: 'Written by scripts/validate-boards.mjs. National boards from published ATS slug lists, each read live and kept only when it listed a role-family job in DFW or US-remote. Read nightly by `node server/sourcing/cli.js --kind national`.',
    generatedAt: new Date().toISOString(),
    sources: Object.values(SOURCES),
    attribution: 'Board slugs in part from the LastRound AI ATS Company Directory (CC-BY-4.0) and feashliaa/job-board-aggregator (MIT).',
    counts: { candidates: candidates.length, checked: results.size, kept: kept.length, written: employers.length },
    employers,
  };
  const tmp = `${values.out}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, values.out);
  console.log(`wrote ${employers.length} national employers to ${values.out}`);
}
