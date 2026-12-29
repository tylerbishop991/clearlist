// National seed list: candidate boards from published ATS slug lists, each checked live before use.
//
// Sources (downloaded once, kept outside the repo; each slug is only a candidate):
//  - feashliaa/job-board-aggregator (MIT): data/<ats>_companies.json, a JSON array of board keys.
//  - LastRound AI "ATS Company Directory" (CC-BY-4.0, attribution in the seed file):
//    CSV with ats_vendor, company_name, board_slug, last_crawled.
// A board is kept only when its live public API lists at least one role-family job in DFW or US-remote.
import { classifyRole } from './classify.js';
import * as greenhouse from './ats/greenhouse.js';
import * as lever from './ats/lever.js';
import * as ashby from './ats/ashby.js';
import * as workday from './ats/workday.js';
import * as workable from './ats/workable.js';
import * as rippling from './ats/rippling.js';

export const SEED_ADAPTERS = { greenhouse, lever, ashby, workday, workable, rippling };
export const ELIGIBLE = new Set(['dfw', 'remote_us']);
export const SOURCES = {
  feashliaa: { name: 'feashliaa/job-board-aggregator', url: 'https://github.com/feashliaa/job-board-aggregator', license: 'MIT' },
  lastround: { name: 'LastRound AI ATS Company Directory', url: 'https://datahub.io/lastroundai-hiring-data/lastroundai-hiring-data/ats-directory', license: 'CC-BY-4.0' },
};

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** True for a board key worth a request: plain characters only (Workday keys are tenant|wd|site). */
export function validKey(ats, key) {
  const k = String(key || '');
  if (ats === 'workday') {
    const parts = k.split('|');
    return parts.length === 3 && parts.every((p) => KEY_RE.test(p));
  }
  return KEY_RE.test(k);
}

/** Candidates from one feashliaa list (a JSON array of keys) for one ATS. */
export function parseFeashliaa(ats, list) {
  if (!Array.isArray(list)) throw new Error(`feashliaa ${ats} list is not an array`);
  return list.filter((k) => typeof k === 'string' && validKey(ats, k)).map((boardKey) => ({ ats, boardKey, name: null, via: 'feashliaa' }));
}

/** Split one CSV line, with double-quoted fields ("a ""b""" -> a "b"). */
export function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** Candidates from the LastRound CSV. Rows for ATSs Clearlist cannot read are left out. */
export function parseLastRound(csv) {
  // One row per line: no board slug or vendor holds a line break, so a quoted name with one only
  // costs that row. A byte-order mark (Excel, some exports) is dropped.
  const lines = String(csv || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const head = splitCsvLine(lines.shift() || '');
  const col = (n) => head.indexOf(n);
  const [a, n, s] = [col('ats_vendor'), col('company_name'), col('board_slug')];
  if (a < 0 || s < 0) throw new Error('LastRound CSV lacks ats_vendor or board_slug');
  const out = [];
  for (const line of lines) {
    const f = splitCsvLine(line);
    const ats = String(f[a] || '').trim().toLowerCase();
    const boardKey = String(f[s] || '').trim();
    if (!SEED_ADAPTERS[ats] || !validKey(ats, boardKey)) continue;
    out.push({ ats, boardKey, name: (n >= 0 && f[n]?.trim()) || null, via: 'lastround' });
  }
  return out;
}

/** One candidate per board (keys compared without case); a named entry wins, and every list it came from is kept. */
export function mergeCandidates(...lists) {
  const by = new Map();
  for (const c of lists.flat()) {
    const id = `${c.ats}|${c.boardKey.toLowerCase()}`;
    const prev = by.get(id);
    if (!prev) by.set(id, { ...c, via: [c.via] });
    else {
      if (!prev.via.includes(c.via)) prev.via.push(c.via);
      if (!prev.name && c.name) prev.name = c.name;
    }
  }
  return [...by.values()];
}

/**
 * Read one candidate board through its public API (no detail pages) and count the jobs that could
 * show: a role family, in DFW or US-remote. Returns { total, eligible, sampleUrl } or throws.
 */
export async function checkBoard(c, { http, adapters = SEED_ADAPTERS, logger = null }) {
  const adapter = adapters[c.ats];
  if (!adapter) throw new Error(`no reader for ${c.ats}`);
  // Workday picks its own searches: one when its sitemap lists the whole board, more without one.
  const { jobs, total } = await adapter.fetchJobs(c.boardKey, { http, company: c.name || c.boardKey, logger, maxDetails: 0, content: false });
  const eligible = jobs.filter((j) => ELIGIBLE.has(j.locClass) && !classifyRole(j.title).excluded && j.roleFamily);
  return { total, eligible: eligible.length, sampleUrl: eligible[0]?.url || null };
}

/**
 * "ats|boardkey" (lower case) of every board a DFW employer holds and has not retired. National
 * employers' boards are left out: they came from an earlier seed list and must stay in the next one.
 */
export function dfwBoards(db) {
  return new Set(db.prepare(`SELECT lower(b.ats || '|' || b.board_key) AS k FROM employer_boards b JOIN employers e ON e.id = b.employer_id
    WHERE b.status <> 'retired' AND e.provenance NOT LIKE '%"source":"national"%'`).all().map((r) => r.k));
}

/** The national employer slug for a board: prefixed by ATS, so it never equals a DFW employer's slug. */
export function seedSlug(ats, boardKey) {
  const prefix = { greenhouse: 'gh', lever: 'lv', ashby: 'ab', workday: 'wd', workable: 'wk', rippling: 'rp' }[ats] || ats;
  return `${prefix}-${String(boardKey).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
}

/** The seed employer for a validated board, in the shape loadSeeds and the national pass expect. */
export function toSeed(c, result, checkedAt) {
  return {
    slug: seedSlug(c.ats, c.boardKey),
    name: c.name || c.boardKey.split('|')[0],
    domain: null,
    provenance: { source: 'national', via: c.via, checkedAt, eligibleJobs: result.eligible, totalJobs: result.total, sampleUrl: result.sampleUrl },
    boardHints: [{ ats: c.ats, boardKey: c.boardKey }],
  };
}
