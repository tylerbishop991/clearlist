// Board finder: for a DFW employer whose careers pages led to no board Clearlist can read, try the
// public job APIs that need no key (Greenhouse, Lever, Ashby, Workable, Breezy) under a few
// spellings of the company's name and website. A board is accepted only when it lists at least one
// job in DFW or elsewhere in Texas: a same-named account of another company rarely has one, and a
// DFW employer's own board almost always does. Every request goes through the polite http client
// (robots.txt, per-host pacing); a 404 just means "not under this name".
import fs from 'node:fs';
import * as greenhouse from './ats/greenhouse.js';
import * as lever from './ats/lever.js';
import * as ashby from './ats/ashby.js';
import * as workable from './ats/workable.js';
import * as breezy from './ats/breezy.js';

export const FINDER_ADAPTERS = { greenhouse, lever, ashby, workable, breezy };

const SUFFIX = /\b(inc|incorporated|corp|corporation|co|company|llc|lp|llp|ltd|plc|holdings?|group|the|n\.?a\.?)\b\.?/gi;

/** Board keys worth trying for one employer: name without legal suffixes (joined and dashed) and the website's first label. */
export function candidateKeys({ name, domain }) {
  const base = String(name || '').toLowerCase().replace(/&/g, ' and ').replace(SUFFIX, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  const words = base.split(' ').filter(Boolean);
  const label = String(domain || '').toLowerCase().replace(/^www\d?\./, '').split('.')[0].replace(/[^a-z0-9-]/g, '');
  const keys = [words.join(''), words.join('-'), label];
  // Short keys ("ti", "aa") belong to too many other accounts to tell apart.
  return [...new Set(keys)].filter((k) => k && k.replace(/-/g, '').length >= 4);
}

const inTexas = (j) => j.locClass === 'dfw' || j.locClass === 'texas';

/**
 * The best board for one employer ({ ats, boardKey, total, texasJobs, sampleUrl }), null when none
 * qualifies, or { error } when an ATS failed for a reason other than 404 (the employer is retried
 * on the next pass rather than written off).
 */
export async function findBoard(employer, { http, adapters = FINDER_ADAPTERS, logger = null }) {
  let best = null;
  let error = null;
  for (const [ats, adapter] of Object.entries(adapters)) {
    for (const key of candidateKeys(employer)) {
      try {
        const { jobs, total } = await adapter.fetchJobs(key, { http, company: employer.name, logger, maxDetails: 0 });
        const texas = jobs.filter(inTexas);
        if (total > 0 && texas.length && (!best || texas.length > best.texasJobs)) {
          best = { ats, boardKey: key, total, texasJobs: texas.length, sampleUrl: texas[0].url };
        }
      } catch (err) {
        // Robots.txt, a rate limit, a 5xx or a network failure is not proof the board is absent: the
        // employer is tried again next time. A 404, a missing host, a redirect to a sign-up page or a
        // page that is not a job list is.
        const transient = err.status >= 429 || err.name === 'RobotsDisallowedError' || /fetch failed|timed? ?out|ECONNRESET|ECONNREFUSED/i.test(err.message);
        if (transient) error ||= `${ats}:${key} ${err.message}`;
      }
    }
  }
  return best || (error ? { error } : null);
}

/** Employers in the DFW list with no board read successfully, most recently refreshed by a run. */
export function unreadEmployers(db) {
  return db.prepare(`SELECT e.slug, e.name, e.domain FROM employers e
    WHERE provenance NOT LIKE '%"source":"national"%'
      AND NOT EXISTS (SELECT 1 FROM employer_boards b WHERE b.employer_id = e.id AND b.status = 'ok')
      AND e.updated_at >= strftime('%Y-%m-%dT%H:%M:%fZ', (SELECT MAX(updated_at) FROM employers WHERE provenance NOT LIKE '%"source":"national"%'), '-3 days')
    ORDER BY e.name COLLATE NOCASE`).all();
}

/**
 * Seed employers with the found boards added as hints (data/seeds/found-boards.json, written by
 * scripts/find-boards.mjs). A hint the seed list already has is not added twice; a missing or
 * unreadable file changes nothing.
 */
export function withFoundBoards(employers, file) {
  let found = [];
  try {
    found = JSON.parse(fs.readFileSync(file, 'utf8')).boards || [];
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`cannot read ${file}: ${err.message}`);
  }
  const bySlug = new Map();
  for (const b of found) (bySlug.get(b.slug) || bySlug.set(b.slug, []).get(b.slug)).push({ ats: b.ats, boardKey: b.boardKey });
  return employers.map((e) => {
    const extra = (bySlug.get(e.slug) || []).filter((h) => !(e.boardHints || []).some((x) => x.ats === h.ats && x.boardKey === h.boardKey));
    return extra.length ? { ...e, boardHints: [...(e.boardHints || []), ...extra] } : e;
  });
}
