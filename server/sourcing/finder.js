// Board finder: for a DFW employer whose careers pages led to no board Clearlist can read, try the
// public job APIs that need no key (Greenhouse, Lever, Ashby, Workable, Breezy) under a few
// spellings of the company's name and website. Every request goes through the polite http client
// (robots.txt, per-host pacing); a 404 just means "not under this name".
//
// A same-named account of another company is the risk, so a board is only a candidate when it lists
// jobs in DFW itself (Houston or Austin is not enough): two or more, or one when the key is the
// company's full name of two or more words. Candidates are written unapproved: the DFW run takes
// only entries a person (or a reviewer) marked "approved": true after opening the sample posting.
import fs from 'node:fs';
import * as greenhouse from './ats/greenhouse.js';
import * as lever from './ats/lever.js';
import * as ashby from './ats/ashby.js';
import * as workable from './ats/workable.js';
import * as breezy from './ats/breezy.js';

export const FINDER_ADAPTERS = { greenhouse, lever, ashby, workable, breezy };

const SUFFIX = /\b(inc|incorporated|corp|corporation|co|company|llc|lp|llp|ltd|plc|holdings?|group|the|n\.?a\.?)\b\.?/gi;
// Second-level suffixes whose registrable label is one further left (acme.co.uk -> acme).
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'ac']);
const GENERIC_LABELS = new Set(['global', 'office', 'investors', 'careers', 'jobs', 'www', 'corporate', 'group', 'home', 'about', 'info']);

/** The registrable label of a website: "investors.michaels.com" -> "michaels", "acme.co.uk" -> "acme". */
export function domainLabel(domain) {
  const parts = String(domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').split('.').filter(Boolean);
  if (parts.length < 2) return '';
  const i = parts.length >= 3 && SECOND_LEVEL.has(parts.at(-2)) && parts.at(-1).length === 2 ? parts.length - 3 : parts.length - 2;
  const label = parts[i].replace(/[^a-z0-9-]/g, '');
  // Brand TLDs ("global.fujitsu") leave a generic word where the name should be.
  return GENERIC_LABELS.has(label) ? '' : label;
}

/**
 * Board keys worth trying for one employer, each with how strong a name it is: the full name
 * without legal suffixes (joined and dashed; "strong" when it has two or more words) and the
 * website's registrable label ("weak"). Keys under 4 characters are left out.
 */
export function candidateKeys({ name, domain }) {
  const base = String(name || '').toLowerCase().replace(/&/g, ' and ').replace(SUFFIX, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const words = base.split(' ').filter(Boolean);
  const strong = words.length >= 2;
  const out = new Map();
  for (const k of [words.join(''), words.join('-')]) if (k) out.set(k, strong);
  const label = domainLabel(domain);
  if (label && !out.has(label)) out.set(label, false);
  return [...out].filter(([k]) => k.replace(/-/g, '').length >= 4).map(([key, isStrong]) => ({ key, strong: isStrong }));
}

/** Errors that are not proof the board is absent: the employer is tried again next time. */
export function isTransient(err) {
  if (err.name === 'RobotsDisallowedError') return /unreachable/.test(err.message);
  return err.status === 403 || err.status >= 429 || /fetch failed|timed? ?out|ECONNRESET|ECONNREFUSED/i.test(err.message);
}

/**
 * The best candidate board for one employer ({ ats, boardKey, total, dfwJobs, sampleUrl }), null when
 * none qualifies, or { error } when an ATS failed transiently (then nothing is accepted for this
 * employer this time, so a same-named account elsewhere cannot win while the real one is down).
 * `taken` holds "ats|boardKey" already read for another employer: never offered twice.
 */
export async function findBoard(employer, { http, adapters = FINDER_ADAPTERS, logger = null, taken = new Set() }) {
  let best = null;
  let error = null;
  for (const [ats, adapter] of Object.entries(adapters)) {
    for (const { key, strong } of candidateKeys(employer)) {
      if (taken.has(`${ats}|${key}`)) continue;
      try {
        const { jobs, total } = await adapter.fetchJobs(key, { http, company: employer.name, logger, maxDetails: 0 });
        const dfw = jobs.filter((j) => j.locClass === 'dfw');
        if (dfw.length >= (strong ? 1 : 2) && (!best || dfw.length > best.dfwJobs)) {
          best = { ats, boardKey: key, total, dfwJobs: dfw.length, sampleUrl: dfw[0].url };
        }
      } catch (err) {
        if (isTransient(err)) error ||= `${ats}:${key} ${err.message}`;
      }
    }
  }
  return error ? { error } : best;
}

/** Employers in the DFW list with no board read successfully, most recently refreshed by a run. */
export function unreadEmployers(db) {
  return db.prepare(`SELECT e.slug, e.name, e.domain FROM employers e
    WHERE provenance NOT LIKE '%"source":"national"%'
      AND NOT EXISTS (SELECT 1 FROM employer_boards b WHERE b.employer_id = e.id AND b.status = 'ok')
      AND e.updated_at >= strftime('%Y-%m-%dT%H:%M:%fZ', (SELECT MAX(updated_at) FROM employers WHERE provenance NOT LIKE '%"source":"national"%'), '-3 days')
    ORDER BY e.name COLLATE NOCASE`).all();
}

/** "ats|boardKey" of every board an employer holds and has not retired. */
export function takenBoards(db) {
  return new Set(db.prepare("SELECT ats || '|' || board_key AS k FROM employer_boards WHERE status <> 'retired'").all().map((r) => r.k));
}

/**
 * Seed employers with the approved found boards added as hints (data/seeds/found-boards.json,
 * written by scripts/find-boards.mjs), marked `via: 'found-board'` so the run retires the board
 * when its entry is removed or unapproved. A hint the seed already has is not added twice. A missing
 * file changes nothing; an unreadable one is reported and ignored (it never stops the run).
 */
export function withFoundBoards(employers, file, logger = null) {
  let found = [];
  try {
    found = (JSON.parse(fs.readFileSync(file, 'utf8')).boards || []).filter((b) => b.approved === true);
  } catch (err) {
    if (err.code !== 'ENOENT') logger?.warn?.('found-boards file unreadable, ignored', { file, err: err.message });
  }
  const bySlug = new Map();
  for (const b of found) (bySlug.get(b.slug) || bySlug.set(b.slug, []).get(b.slug)).push({ ats: b.ats, boardKey: b.boardKey, via: 'found-board' });
  return employers.map((e) => {
    const extra = (bySlug.get(e.slug) || []).filter((h) => !(e.boardHints || []).some((x) => x.ats === h.ats && x.boardKey === h.boardKey));
    return extra.length ? { ...e, boardHints: [...(e.boardHints || []), ...extra] } : e;
  });
}
