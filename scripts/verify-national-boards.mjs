// Re-checks data/seeds/national-boards.json: each board key is fetched on its listed ATS, and one
// that fails is looked for under the same key (and a few spellings) on the other full-feed ATSs.
//   node scripts/verify-national-boards.mjs            report only
//   node scripts/verify-national-boards.mjs --write    also rewrite the seed file: moved boards get
//                                                      their new ATS/key; missing ones lose the dead hint
// Boards that answer but list nothing are kept (a board with no openings today is still a board).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createHttpClient } from '../server/sourcing/http.js';
import * as greenhouse from '../server/sourcing/ats/greenhouse.js';
import * as lever from '../server/sourcing/ats/lever.js';
import * as ashby from '../server/sourcing/ats/ashby.js';
import { repoRoot } from '../server/config.js';
import { isMain } from '../server/is-main.js';

const ADAPTERS = { greenhouse, lever, ashby };

/** Spellings worth trying for one key: as given, without dashes, and with common suffixes dropped. */
export function keyVariants(key) {
  const k = String(key).toLowerCase();
  return [...new Set([k, k.replace(/-/g, ''), k.replace(/(hq|inc|careers|jobs)$/, ''), `${k}hq`])].filter(Boolean);
}

/**
 * Where a board lives now: the candidate with the most postings across every full-feed ATS and
 * spelling ({ ats, boardKey, total }), or null when none lists anything. An empty board is not
 * proof of the right company (an abandoned or someone else's account often is), so it never wins.
 * Only a 404 means "not here": any other failure (network, robots, 5xx) is { error } and the caller
 * keeps the entry as it is.
 */
export async function locate(board, http, adapters = ADAPTERS) {
  let best = null;
  for (const ats of Object.keys(adapters)) {
    for (const key of keyVariants(board.boardKey)) {
      try {
        const { total } = await adapters[ats].fetchJobs(key, { http, company: board.name });
        const listed = ats === board.ats && key === String(board.boardKey).toLowerCase();
        if (total > 0 && (!best || total > best.total || (total === best.total && listed))) best = { ats, boardKey: key, total };
      } catch (err) {
        if (err.status !== 404) return { error: `${ats}:${key} ${err.message}` };
      }
    }
  }
  return best;
}

async function main() {
  const { values } = parseArgs({ options: { write: { type: 'boolean' } } });
  const file = path.join(repoRoot, 'data', 'seeds', 'national-boards.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const http = createHttpClient({ minIntervalMs: 300 });
  const keep = [];
  const report = { ok: 0, moved: [], missing: [], errors: [] };
  for (const b of data.boards) {
    // Workday and the rest are checked by the daily run itself; this only re-homes full-feed boards.
    if (!ADAPTERS[b.ats]) { keep.push(b); report.ok++; continue; }
    const found = await locate(b, http);
    if (found?.error) { report.errors.push(`${b.name}: ${found.error}`); keep.push(b); continue; }
    // Not on any full-feed ATS: keep the employer, drop the dead hint so discovery (from its domain) finds the board.
    if (!found) { report.missing.push(`${b.name} (${b.ats}:${b.boardKey})`); keep.push({ name: b.name, ...(b.domain ? { domain: b.domain } : {}) }); continue; }
    if (found.ats === b.ats && found.boardKey === String(b.boardKey).toLowerCase()) { report.ok++; keep.push(b); continue; }
    report.moved.push(`${b.name}: ${b.ats}:${b.boardKey} -> ${found.ats}:${found.boardKey} (${found.total} postings)`);
    keep.push({ ...b, ats: found.ats, boardKey: found.boardKey });
  }
  console.log(JSON.stringify(report, null, 2));
  if (values.write) {
    fs.writeFileSync(file, JSON.stringify({ ...data, boards: keep }, null, 2) + '\n');
    console.log(`wrote ${keep.length} entries: ${report.moved.length} moved, ${report.missing.length} without a board (kept with their website)`);
  }
}

if (isMain(import.meta.url)) await main();
