// JSearch (OpenWeb Ninja on RapidAPI): Google for Jobs results, which reach employers whose own
// systems Clearlist may not read (iCIMS, Taleo, SuccessFactors) and LinkedIn/Indeed listings.
//
// Rules this module keeps:
//  - Key: RAPIDAPI_KEY from the environment, else a `RAPIDAPI_KEY=` line in <data folder>/.env.
//    It is sent only as a request header, never logged (redact() covers error text).
//  - robots.txt: jsearch.p.rapidapi.com disallows everything. The owner approved one exception
//    (2026-12-02): GET /search-v2 on that exact host, only with the key set. JSEARCH_ROBOTS_EXCEPTION.
//  - Quota: the free plan allows 200 requests a month. Every request attempted is recorded in
//    api_requests before it is sent; at the cap (default 150 over a rolling 31 days) nothing is sent.
//    One page per query (each page is one request credit), no retries, no redirects.
//  - A feed job is kept only when it leads to the employer's own posting. A posting on an employer
//    board Clearlist reads becomes that board (read by the national pass); one on the employer's own
//    site is stored as ats 'jsearch' with that URL. A job with no employer posting stays a lead
//    (aggregator_leads, state employer_posting_not_found) and is never shown.
import fs from 'node:fs';
import { detectFromUrl } from './ats/detect.js';
import { domainLabel } from './finder.js';
import { makeJob } from './normalize.js';
import { isPublicWebUrl } from './liveness.js';
import { validKey } from './national-seeds.js';

export const SERVICE = 'jsearch';
export const JSEARCH_HOST = 'jsearch.p.rapidapi.com';
export const DEFAULT_MONTHLY_CAP = 150;
export const WINDOW_DAYS = 31;
/** Stop when RapidAPI says this few requests are left on the plan, whatever our own count says. */
export const MIN_REMAINING = 10;
/** A feed job whose employer-board copy closed this recently is not stored: the employer took it down. */
export const BOARD_CLOSED_DAYS = 30;
export const JSEARCH_ROBOTS_EXCEPTION = Object.freeze({ host: JSEARCH_HOST, path: '/search-v2', method: 'GET', header: 'X-RapidAPI-Key' });

/** High-signal queries across QA/SDET, Playwright, SRE/DevOps, and Support in DFW and US-remote (16 queries). */
export const QUERIES = [
  ['sdet_auto', 'SDET QA automation engineer'],
  ['playwright_qa', 'Playwright QA automation engineer'],
  ['devops_eng', 'DevOps engineer CI/CD'],
  ['qa_test', 'QA test engineer'],
  ['sre_devops', 'site reliability engineer'],
  ['app_support', 'application support analyst'],
  ['tech_support', 'technical support engineer'],
  ['it_ops', 'IT operations systems administrator'],
].flatMap(([family, words]) => [
  { key: `${family}:dfw`, query: `${words} in Dallas, TX`, remote: false },
  { key: `${family}:remote`, query: `${words}`, remote: true },
]);

// Job boards and aggregators, by registrable name: a link on one is never the employer's own posting
// (unless the aggregator is the employer). Matching the registrable name, not any label, keeps
// an employer's own talent.acme.com or careers.acme.com.
const AGGREGATORS = new Set(['linkedin', 'indeed', 'glassdoor', 'ziprecruiter', 'monster', 'simplyhired', 'dice', 'careerbuilder', 'talent', 'jooble', 'adzuna', 'lensa', 'builtin', 'snagajob', 'salary', 'bebee', 'jobright', 'learn4good', 'whatjobs', 'jobleads', 'careerjet', 'recruit', 'tallo', 'tealhq', 'theladders', 'hiring', 'wellfound', 'startup', 'remoterocketship', 'himalayas', 'google', 'jobs2careers', 'mediabistro', 'clearancejobs', 'usajobs', 'workingnomads', 'weworkremotely', 'flexjobs', 'virtualvocations', 'ycombinator', 'otta', 'levels', 'jobilize', 'jobgether', 'ladders', 'getwork', 'jobtarget', 'efinancialcareers', 'governmentjobs', 'higheredjobs', 'nexxt', 'resume-library', 'joblist', 'talentify', 'jobcase', 'myjobhelper', 'careerbliss', 'remotefront', 'energyjobline', 'dailyremote', 'jobsora', 'jobvertise', 'womenforhire']);
// exclude_job_publishers is not used: Google drops excluded listings after choosing its 10, so a
// request came back with 1 result instead of 10 (checked live, 2026-12-02).
const isAggregator = (host, employerLabel) => {
  const label = domainLabel(host);
  return AGGREGATORS.has(label) && label !== employerLabel;
};

/** A setting from the environment first, then a `NAME=value` line in <data folder>/.env; null when neither has it. */
export function envValue(name, { env = process.env, envFile } = {}) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`bad setting name ${name}`);
  const fromEnv = String(env[name] || '').trim();
  if (fromEnv) return fromEnv;
  if (!envFile) return null;
  let text;
  try {
    text = fs.readFileSync(envFile, 'utf8');
  } catch {
    return null;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*(.*)$/);
    if (!m || m[1] !== name) continue;
    const value = m[2].replace(/[ \t]+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
    return value || null;
  }
  return null;
}

/**
 * The RapidAPI key, or null: the environment first, then a `RAPIDAPI_KEY=` line in <data folder>/.env.
 * Only a plausible key (letters, digits, - and _, 20 or more) is used, so a stray line is never sent.
 */
export function loadRapidApiKey(opts = {}) {
  const key = envValue('RAPIDAPI_KEY', opts);
  return key && /^[A-Za-z0-9_-]{20,}$/.test(key) ? key : null;
}

/** Text with the key (if any) replaced, for logs and error messages. */
export function redact(text, key) {
  const s = String(text ?? '');
  return key ? s.split(key).join('[key]') : s;
}

export function searchUrl({ query, remote }) {
  // GET /search-v2 (JSearch removed /search in 2026): one page of 10 results, one request credit.
  const p = new URLSearchParams({ query, num_pages: '1', country: 'us', date_posted: 'week' });
  if (remote) p.set('work_from_home', 'true');
  return `https://${JSEARCH_HOST}/search-v2?${p}`;
}

/** Requests recorded for the service over the rolling window (failed ones included). */
export function requestsUsed(db, { at = new Date().toISOString(), windowDays = WINDOW_DAYS } = {}) {
  const since = new Date(Date.parse(at) - windowDays * 86400000).toISOString();
  return db.prepare('SELECT COUNT(*) n FROM api_requests WHERE service = ? AND at >= ?').get(SERVICE, since).n;
}

/** What RapidAPI last reported as left on the plan within the window, or null. */
export function lastRemaining(db, { at = new Date().toISOString(), windowDays = WINDOW_DAYS } = {}) {
  const since = new Date(Date.parse(at) - windowDays * 86400000).toISOString();
  return db.prepare('SELECT remaining FROM api_requests WHERE service = ? AND at >= ? AND remaining IS NOT NULL ORDER BY at DESC, id DESC LIMIT 1').get(SERVICE, since)?.remaining ?? null;
}

/**
 * Record one request before it is sent, or refuse at the cap. Returns { ok, id, used }.
 * BEGIN IMMEDIATE: two runs at once cannot both take the last request.
 */
export function reserveRequest(db, { cap = DEFAULT_MONTHLY_CAP, queryKey = null, at = new Date().toISOString(), windowDays = WINDOW_DAYS } = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const used = requestsUsed(db, { at, windowDays });
    const left = lastRemaining(db, { at, windowDays });
    if (used >= cap || (left != null && left <= MIN_REMAINING)) {
      db.exec('COMMIT');
      return { ok: false, used };
    }
    const id = Number(db.prepare('INSERT INTO api_requests (service, query_key, at) VALUES (?, ?, ?)').run(SERVICE, queryKey, at).lastInsertRowid);
    db.exec('COMMIT');
    return { ok: true, id, used: used + 1 };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function finishRequest(db, id, { status, results = null, remaining = null }) {
  db.prepare('UPDATE api_requests SET status = ?, results = ?, remaining = ? WHERE id = ?').run(status, results, remaining, id);
}

/** Queries least recently run first (never-run ones first, in list order). */
export function dueQueries(db, n) {
  const last = new Map(db.prepare("SELECT query_key, MAX(at) t FROM api_requests WHERE service = ? GROUP BY query_key").all(SERVICE).map((r) => [r.query_key, r.t]));
  return QUERIES.map((q, i) => ({ q, i, t: last.get(q.key) || '' })).sort((a, b) => a.t.localeCompare(b.t) || a.i - b.i).slice(0, n).map((x) => x.q);
}

const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/**
 * Where a feed job's own employer posting is:
 *  { state: 'board', url, ats, boardKey }       an employer board Clearlist reads
 *  { state: 'employer_posting', url, ats }      the employer's own ATS or site (ats may be null)
 *  { state: 'employer_posting_not_found' }      only aggregator links
 * A link counts when it is on a known ATS, on the employer's own website (same registrable name), or,
 * since /search-v2 leaves employer_website empty, on a domain named after the employer
 * (jobsearch.childrens.com for "Children's Health"). `is_direct` alone is not trusted: aggregators
 * mark their own apply pages direct.
 */
export function resolveEmployerPosting(item) {
  const links = [...(Array.isArray(item?.apply_options) ? item.apply_options : []).map((o) => o?.apply_link), item?.job_apply_link]
    .filter((u) => typeof u === 'string' && /^https:\/\//i.test(u) && isPublicWebUrl(u));
  const label = domainLabel(item?.employer_website || '');
  let own = null;
  for (const url of links) {
    if (isAggregator(hostOf(url), label)) continue;
    const d = detectFromUrl(url);
    if (d?.supported && d.boardKey) return { state: 'board', url, ats: d.ats, boardKey: d.boardKey };
    if (d && !own) own = { state: 'employer_posting', url, ats: d.ats };
  }
  if (own) return own;
  for (const url of links) {
    const host = domainLabel(hostOf(url));
    if (isAggregator(hostOf(url), label)) continue;
    if ((label && host === label) || namedAfter(host, item?.employer_name)) return { state: 'employer_posting', url, ats: null };
  }
  return { state: 'employer_posting_not_found' };
}

// Legal forms and joining words: left out of the name a domain is compared with.
const LEGAL_WORDS = new Set(['the', 'inc', 'llc', 'llp', 'lp', 'ltd', 'co', 'corp', 'corporation', 'company', 'plc', 'of', 'and', 'a', 'at']);
// First words that are places or common words: a domain that is only this word is someone else's
// (texas.gov for Texas Instruments, united.com for United Rentals).
const COMMON_FIRST_WORDS = new Set(['texas', 'dallas', 'plano', 'irving', 'frisco', 'arlington', 'denton', 'american', 'america', 'united', 'first', 'national', 'general', 'global', 'premier', 'southwest', 'southern', 'north', 'south', 'east', 'west', 'central', 'remote', 'health', 'care', 'bank', 'city', 'state', 'county', 'university', 'college', 'jobs', 'careers', 'staffing', 'tech']);
// What may follow the full name on an employer's own careers domain ("acmecareers").
const CAREERS_SUFFIX = /^(careers?|jobs|hr|talent|recruiting|work)$/;
const squash = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

/**
 * True when a domain's registrable name is the employer's own: the full name ("christushealth"),
 * the full name plus a careers word ("acmecareers"), or a leading part of the name that goes past
 * its first word ("ecuhealth" for ECU Health Medical Center). The first word alone counts only when
 * it is 5+ letters and not a place or common word ("childrens" for Children's Health; not "texas").
 * Job boards named after a place or word ("dallasjobs", "texasjobs", "hcareers") never match, and
 * "Jobs via Dice"-style relay names are never an employer.
 */
export function namedAfter(domainName, employerName) {
  const d = squash(domainName);
  if (d.length < 4) return false;
  if (/\bvia\b/i.test(String(employerName || ''))) return false;
  const all = String(employerName || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9']+/).map((w) => w.replace(/'/g, '')).filter(Boolean);
  const words = all.filter((w) => !LEGAL_WORDS.has(w));
  if (!words.length) return false;
  const first = words[0];
  // The name with its joining words ("bankofamerica") and without them or legal forms ("acme").
  const withJoins = all.filter((w, i) => !LEGAL_WORDS.has(w) || (['of', 'and'].includes(w) && i > 0 && i < all.length - 1)).join('');
  for (const full of new Set([words.join(''), withJoins])) {
    if (d === full) return full.length >= 4;
    if (d.startsWith(full) && CAREERS_SUFFIX.test(d.slice(full.length))) return true;
  }
  const full = words.join('');
  if (!full.startsWith(d)) return false;
  if (d.length > first.length) return d.length >= 5 && d.startsWith(first);
  return d === first && first.length >= 5 && !COMMON_FIRST_WORDS.has(first);
}

/** Candidate ATS board slugs derived from an employer name ("RocketQA, Inc." -> ["rocketqa", "rocket-qa"]). */
function candidateSlugs(employerName) {
  if (!employerName || /\bvia\b/i.test(String(employerName))) return [];
  const words = String(employerName).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((w) => w && !LEGAL_WORDS.has(w));
  if (!words.length) return [];
  const joined = words.join('');
  const dashed = words.join('-');
  const first = words[0];
  const out = [];
  for (const s of [joined, dashed, first.length >= 5 && !COMMON_FIRST_WORDS.has(first) ? first : '']) {
    if (s && s.length >= 3 && s.length <= 50 && !out.includes(s)) out.push(s);
  }
  return out.slice(0, 2);
}

/**
 * Probe public ATS JSON endpoints (Ashby, Greenhouse, Lever) for an employer whose feed listing only
 * carried aggregator links (LinkedIn/Indeed). Respects robots.txt via `boardHttp` (never sends RapidAPI key).
 */
export async function probeEmployerBoard(employerName, { boardHttp, cache = null } = {}) {
  if (!boardHttp) return null;
  const slugs = candidateSlugs(employerName);
  if (!slugs.length) return null;
  const cacheKey = slugs[0];
  if (cache && cache.has(cacheKey)) return cache.get(cacheKey);
  const probes = [
    ['ashby', (s) => `https://api.ashbyhq.com/posting-api/job-board/${s}`, (j) => Array.isArray(j?.jobs) && j.jobs.length > 0, (s) => `https://jobs.ashbyhq.com/${s}`],
    ['greenhouse', (s) => `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`, (j) => Array.isArray(j?.jobs) && j.jobs.length > 0, (s) => `https://job-boards.greenhouse.io/${s}`],
    ['lever', (s) => `https://api.lever.co/v0/postings/${s}?mode=json`, (j) => Array.isArray(j) && j.length > 0, (s) => `https://jobs.lever.co/${s}`],
    ['workable', (s) => `https://apply.workable.com/api/v1/widget/accounts/${s}`, (j) => Array.isArray(j?.jobs) && j.jobs.length > 0, (s) => `https://apply.workable.com/${s}`],
  ];
  let hit = null;
  for (const slug of slugs) {
    for (const [ats, apiUrl, hasJobs, boardUrl] of probes) {
      try {
        const r = await boardHttp.request(apiUrl(slug), { headers: { Accept: 'application/json' }, timeoutMs: 3500 });
        if (r.status === 200 && hasJobs(JSON.parse(r.text))) {
          hit = { state: 'board', ats, boardKey: slug, url: boardUrl(slug) };
          break;
        }
      } catch { /* 404, timeout or robots disallow: try next */ }
    }
    if (hit) break;
  }
  if (cache) cache.set(cacheKey, hit);
  return hit;
}

/** "Plano, TX" / "Remote" / "Toronto, ON, CA" from a feed item's place fields. */
export function feedLocation(item) {
  const country = String(item?.job_country || '').toUpperCase();
  const place = [item?.job_city, item?.job_state].filter(Boolean).join(', ');
  const parts = [place || (item?.job_is_remote ? 'Remote' : ''), country && country !== 'US' ? country : ''].filter(Boolean);
  return parts.join(', ');
}

/** A feed item as a Clearlist job (ats 'jsearch'); the URL is the employer's own posting. */
export function feedJob(item, url) {
  return makeJob({
    ats: SERVICE,
    boardKey: SERVICE,
    externalId: item.job_id,
    company: item.employer_name,
    title: item.job_title,
    location: feedLocation(item),
    isRemote: Boolean(item.job_is_remote) && (!item.job_country || String(item.job_country).toUpperCase() === 'US'),
    url,
    postedAt: item.job_posted_at_datetime_utc,
    description: item.job_description,
    employmentType: item.job_employment_type,
  });
}

/** Store or refresh one lead (every feed job is kept as a lead, whatever became of it). */
function upsertLead(db, item, { queryKey, state, resolved, dedupeKey, at }) {
  db.prepare(`
    INSERT INTO aggregator_leads (source, external_id, query_key, employer_name, employer_website, title, location, posted_at, apply_options,
      state, employer_url, ats, board_key, dedupe_key, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, external_id) DO UPDATE SET query_key = excluded.query_key, title = excluded.title, location = excluded.location,
      posted_at = excluded.posted_at, apply_options = excluded.apply_options, state = excluded.state, employer_url = excluded.employer_url,
      ats = excluded.ats, board_key = excluded.board_key, dedupe_key = excluded.dedupe_key, last_seen_at = excluded.last_seen_at
  `).run(SERVICE, String(item.job_id), queryKey, item.employer_name ?? null, item.employer_website ?? null, item.job_title ?? null, feedLocation(item),
    item.job_posted_at_datetime_utc ?? null, JSON.stringify(item.apply_options ?? []), state, resolved.url ?? null, resolved.ats ?? null, resolved.boardKey ?? null, dedupeKey, at, at);
}

/**
 * One JSearch pass: up to `maxRequests` of the least recently run queries, never past the monthly
 * cap. Returns { requests, results, stored, boards: [{ ats, boardKey, name, url }], leads: {state: n}, stopped }.
 * `http` must be a client with the JSearch robots exception, no retries.
 */
export async function runJsearch({ store, http, boardHttp = null, key, maxRequests = 4, cap = DEFAULT_MONTHLY_CAP, logger = null, now = () => new Date().toISOString() }) {
  const db = store.db;
  const probeCache = new Map();
  const out = { requests: 0, results: 0, stored: 0, boards: [], leads: {}, stopped: null };
  const jobs = [];
  const seen = [];
  // The employer board's copy of the same job: open means the feed adds nothing; closed lately means
  // the employer took it down, whatever Google still lists.
  const boardTwin = db.prepare("SELECT closed_at FROM sourced_jobs WHERE dedupe_key = ? AND ats <> 'jsearch' ORDER BY closed_at IS NULL DESC, closed_at DESC LIMIT 1");
  const closedSince = new Date(Date.parse(now()) - BOARD_CLOSED_DAYS * 86400000).toISOString();
  for (const q of dueQueries(db, maxRequests)) {
    const slot = reserveRequest(db, { cap, queryKey: q.key, at: now() });
    if (!slot.ok) {
      out.stopped = slot.used >= cap ? `monthly cap reached (${slot.used} of ${cap} requests in ${WINDOW_DAYS} days)` : `RapidAPI reported ${lastRemaining(db)} requests left on the plan`;
      break;
    }
    out.requests++;
    let res;
    try {
      res = await http.request(searchUrl(q), { headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': JSEARCH_HOST, Accept: 'application/json' }, maxRedirects: 0 });
    } catch (err) {
      finishRequest(db, slot.id, { status: `error ${err.status || ''}`.trim() });
      logger?.warn?.('jsearch request failed', { query: q.key, err: redact(err.message, key) });
      // Out of quota or not subscribed: stop for today rather than spend more attempts.
      if (err.status === 429 || err.status === 403 || err.status === 401) {
        out.stopped = `JSearch answered ${err.status}`;
        break;
      }
      continue;
    }
    const remainingHeader = res.headers?.get?.('x-ratelimit-requests-remaining');
    const remaining = remainingHeader != null && /^\d+$/.test(remainingHeader) ? Number(remainingHeader) : null;
    let data = [];
    try {
      // /search-v2 answers { data: { jobs: [...], cursor } }; the old /search answered { data: [...] }.
      const body = JSON.parse(res.text)?.data;
      data = Array.isArray(body?.jobs) ? body.jobs : Array.isArray(body) ? body : [];
      if (!data.length && body && !Array.isArray(body) && !Array.isArray(body.jobs)) {
        logger?.warn?.('jsearch answer has no job list', { query: q.key, fields: Object.keys(body).slice(0, 10) });
      }
    } catch {
      logger?.warn?.('jsearch answer was not JSON', { query: q.key });
    }
    finishRequest(db, slot.id, { status: 'ok', results: data.length, remaining });
    out.results += data.length;
    const at = now();
    for (const item of data) {
      if (!item?.job_id || !item?.job_title) continue;
      let resolved;
      try {
        resolved = resolveEmployerPosting(item);
      } catch (err) {
        logger?.warn?.('jsearch item skipped', { query: q.key, err: redact(err.message, key) });
        continue;
      }
      let job;
      try {
        job = feedJob(item, resolved.url || `https://${JSEARCH_HOST}/job/${encodeURIComponent(item.job_id)}`);
      } catch {
        continue;
      }
      if (resolved.state === 'employer_posting_not_found' && boardHttp && job.roleFamily) {
        const probed = await probeEmployerBoard(item.employer_name, { boardHttp, cache: probeCache });
        if (probed) resolved = probed;
      }
      let state;
      const twin = job.roleFamily ? boardTwin.get(job.dedupeKey) : null;
      if (!job.roleFamily) state = 'filtered';
      else if (twin && !twin.closed_at) state = 'matched';
      else if (twin && twin.closed_at >= closedSince) state = 'closed_on_board';
      else if (resolved.state === 'board') state = 'board_added';
      else state = resolved.state;
      upsertLead(db, item, { queryKey: q.key, state, resolved, dedupeKey: job.dedupeKey, at });
      out.leads[state] = (out.leads[state] || 0) + 1;
      seen.push(String(item.job_id));
      if (state === 'employer_posting') jobs.push(job);
      if (state === 'board_added') out.boards.push({ ats: resolved.ats, boardKey: resolved.boardKey, name: item.employer_name || null, url: resolved.url });
    }
    if (remaining != null && remaining <= MIN_REMAINING) {
      out.stopped = `RapidAPI reports ${remaining} requests left on the plan`;
      break;
    }
  }
  if (seen.length) {
    store.syncBoardJobs(null, SERVICE, SERVICE, jobs, now(), { seen, complete: false });
    // A feed row's absence from today's few searches says nothing: feed rows close by age instead.
    db.prepare("UPDATE sourced_jobs SET missing_since = NULL, missed_reads = 0 WHERE ats = 'jsearch' AND closed_at IS NULL").run();
    out.stored = jobs.length;
  }
  out.closed = closeStaleFeedJobs(store, { now });
  return out;
}

/**
 * Close feed rows the feed has not listed for `staleDays` (unless a posting check found them live),
 * and any not listed for `liveDays`. Runs on every pass, also one that sent no request (no key, cap).
 * Returns how many closed.
 */
export function closeStaleFeedJobs(store, { now = () => new Date().toISOString(), staleDays = 3, liveDays = 14 } = {}) {
  const db = store.db;
  const at = now();
  const cut = (d) => new Date(Date.parse(at) - d * 86400000).toISOString();
  const rows = db.prepare(`SELECT id FROM sourced_jobs WHERE ats = 'jsearch' AND closed_at IS NULL
    AND ((last_seen_at < ? AND COALESCE(check_state, '') <> 'live') OR last_seen_at < ?)`).all(cut(staleDays), cut(liveDays));
  const close = db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'feed_stale' WHERE id = ?");
  const event = db.prepare("INSERT INTO job_events (job_id, event, at) VALUES (?, 'closed', ?)");
  for (const r of rows) {
    close.run(at, r.id);
    event.run(r.id, at);
  }
  return rows.length;
}

/**
 * Add boards found through feed jobs to <data>/jsearch-boards.json, a national seed list the
 * national pass reads besides data/seeds/national-employers.json. Boards already in the store or
 * the file are skipped. Written beside the target and renamed.
 */
export function addFeedBoards(file, boards, { taken = new Set(), toSeed, at = new Date().toISOString() }) {
  let doc = { employers: [] };
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const have = new Set((doc.employers || []).flatMap((e) => (e.boardHints || []).map((h) => `${h.ats}|${String(h.boardKey).toLowerCase()}`)));
  let added = 0;
  for (const b of boards) {
    const id = `${b.ats}|${String(b.boardKey).toLowerCase()}`;
    if (have.has(id) || taken.has(id) || !validKey(b.ats, b.boardKey)) continue;
    have.add(id);
    doc.employers = [...(doc.employers || []), toSeed({ ats: b.ats, boardKey: b.boardKey, name: b.name, via: ['jsearch'] }, { total: null, eligible: 1, sampleUrl: b.url }, at)];
    added++;
  }
  if (added) {
    doc._comment = 'Written by scripts/jsearch-run.mjs: employer boards found through JSearch feed jobs. Read by the national pass.';
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    fs.renameSync(tmp, file);
  }
  return added;
}
