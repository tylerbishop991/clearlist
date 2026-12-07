// Sourcing pipeline: seed employers -> careers discovery -> ATS adapters -> normalize/filter -> SQLite.
// Each employer and each board is isolated: one failure is logged and counted, never fatal.
import { discoverBoards } from './careers.js';
import { getAdapter, UNSUPPORTED_REASON } from './ats/index.js';
import { ELIGIBLE_LOCATIONS } from './classify.js';
import { toRejection } from './normalize.js';
import { silentLogger } from './log.js';
import { SHORT_READ } from './store.js';

// One request returns the whole board. Other adapters search or page with caps, so their reads
// count as complete only when they say so (`complete: true`).
const FULL_FEED_ATS = new Set(['greenhouse', 'lever', 'ashby']);

/**
 * Whether a read lists the whole board, so a job missing from it has really gone. A read much
 * smaller than the board's last complete read (20+ postings) counts as partial too: boards rarely
 * lose 30% overnight, but a throttled or broken read often does. When the smaller size repeats on
 * the next read (within 10%), the board really did shrink and it becomes the new baseline.
 */
export function readIsComplete(ats, { complete, total = 0 }, goodTotal, lastTotal = null) {
  if (!(complete ?? FULL_FEED_ATS.has(ats))) return false;
  if (!(goodTotal >= 20 && total < SHORT_READ * goodTotal)) return true;
  return lastTotal != null && lastTotal < SHORT_READ * goodTotal && Math.abs(total - lastTotal) <= 0.1 * Math.max(total, lastTotal);
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// The lean (national) pass keeps only role-family jobs in these classes: the ones that can be shown,
// and "unknown", which the matcher still looks at. Everything else on a national board is never shown,
// so storing it would only grow the store.
export const LEAN_LOCATIONS = new Set([...ELIGIBLE_LOCATIONS, 'unknown']);

// ATSs whose rate limits span every tenant: their boards are fetched one at a time in a side lane.
const LANE_ATS = new Set(['workday']);

function emptyTotals() {
  return { employers: 0, discovered: { found: 0, unsupported: 0, not_found: 0, blocked: 0, skipped: 0, cooldown: 0 }, boards: { ok: 0, error: 0 }, fetched: 0, relevant: 0, eligible: 0, inserted: 0, updated: 0, closed: 0, byAts: {}, unsupportedAts: {} };
}

/**
 * @param {object} p
 * @param {object[]} p.employers  seed employers ({ slug, name, domain, careersUrl?, boardHints?, provenance })
 * @param {object} p.store        from openStore()
 * @param {object} p.http         from createHttpClient()
 * @param {object} [p.logger]
 * @param {string} p.runId
 * @param {boolean} [p.rediscover] re-run careers discovery even when a working board is known
 * @param {number} [p.concurrency]
 * @param {Function} [p.discover]  injectable for tests
 * @param {boolean} [p.lean]       the national pass: seed-hint boards only (no careers discovery), a
 *   board another employer already owns is skipped (so a job never changes owner), only role-family
 *   jobs in LEAN_LOCATIONS are stored, no rejections, a board answering 404 is retired at once, and
 *   the run is not recorded in sourcing_runs (the status and freshness come from the DFW run only).
 */
export async function runPipeline({ employers, store, http, logger = silentLogger, runId, rediscover = false, rediscoverAfterDays = 7, concurrency = 4, deadline = null, discover = discoverBoards, now = () => new Date().toISOString(), lean = false }) {
  const totals = emptyTotals();
  const perEmployer = [];
  const laneTasks = [];
  const lanes = new Map();
  const inLane = (name, fn) => {
    const next = (lanes.get(name) || Promise.resolve()).then(fn, fn);
    lanes.set(name, next.catch(() => {}));
    return next;
  };
  if (!lean) store.startRun(runId);
  logger.info('sourcing run started', { employers: employers.length, lean });

  await pool(employers, concurrency, async (seed) => {
    const log = logger.child({ employer: seed.slug });
    // Time budget: employers not started before the deadline are deferred to the next run.
    if (deadline && Date.now() > deadline) {
      perEmployer.push({ slug: seed.slug, name: seed.name, discovery: 'deferred', boards: [], errors: [] });
      totals.deferred = (totals.deferred || 0) + 1;
      return;
    }
    const row = { slug: seed.slug, name: seed.name, discovery: 'skipped', boards: [], errors: [] };
    perEmployer.push(row);
    totals.employers++;
    try {
      const employerId = store.upsertEmployer(seed);
      for (const h of seed.boardHints || []) {
        if (boardOwnedElsewhere(store.db, employerId, h, { nationalOnly: !lean })) {
          row.boards.push({ ats: h.ats, boardKey: h.boardKey, status: 'owned' });
          totals.boards.owned = (totals.boards.owned || 0) + 1;
          continue;
        }
        // The national seed list keeps a hint after its board 404s; upserting it would revive the board.
        if (lean && store.boardsFor(employerId).some((b) => b.ats === h.ats && b.board_key === h.boardKey && b.status === 'retired')) continue;
        store.upsertBoard(employerId, { ats: h.ats, boardKey: h.boardKey, url: h.url, supported: Boolean(getAdapter(h.ats)), discoveredVia: h.via || 'seed-hint' });
      }
      // A board from a seed hint the seed list no longer has, whose address answers 404, is retired:
      // never fetched again (discovery finding it again brings it back). A board that failed for any
      // other reason (a 503, a timeout) is only a hiccup and stays.
      const hinted = new Set((seed.boardHints || []).map((h) => `${h.ats}|${h.boardKey}`));
      for (const b of store.boardsFor(employerId)) {
        if (b.discovered_via === 'seed-hint' && b.status === 'error' && /HTTP 404\b/.test(b.last_error || '') && !hinted.has(`${b.ats}|${b.board_key}`)) store.retireBoard(b);
        // A board the finder suggested is retired as soon as its entry leaves found-boards.json (or is
        // unapproved), whatever its status: that is how a wrong match is undone.
        else if (b.discovered_via === 'found-board' && b.status !== 'retired' && !hinted.has(`${b.ats}|${b.board_key}`)) store.retireBoard(b);
      }

      const hasWorking = () => store.boardsFor(employerId).some((b) => b.supported && b.board_key && b.status !== 'error' && b.status !== 'retired');
      let discovered = false;
      const runDiscovery = async () => {
        discovered = true;
        const result = await discover(seed, { http, logger: log });
        store.recordDiscovery(employerId, runId, result);
        row.discovery = result.status;
        for (const b of result.boards) {
          store.upsertBoard(employerId, { ats: b.ats, boardKey: b.boardKey, url: b.foundOn || b.url, supported: b.supported && Boolean(b.boardKey) && Boolean(getAdapter(b.ats)), discoveredVia: 'discovery' });
          if (!b.supported) totals.unsupportedAts[b.ats] = (totals.unsupportedAts[b.ats] || 0) + 1;
        }
        log.info('discovery finished', { status: result.status, boards: result.boards.map((b) => `${b.ats}:${b.boardKey ?? '?'}`), pages: result.visited.length });
      };
      // Discovery costs several page loads, so an employer with no readable board is re-checked
      // only every rediscoverAfterDays (careers sites rarely change ATS).
      const last = store.lastDiscoveryAt(employerId);
      // An employer that has since been given a website is due at once: its last try had nowhere to start.
      const startedBlind = Boolean(seed.domain) && store.lastDiscoveryPages?.(employerId) === 0;
      const discoveryDue = !last || startedBlind || Date.parse(now()) - Date.parse(last) > rediscoverAfterDays * 86400000;
      // noDiscovery: this employer's boards are fixed by the seed (see employer-sites.js).
      const fixed = lean || Boolean(seed.noDiscovery);
      if (fixed) row.discovery = 'skipped';
      else if (rediscover || (!hasWorking() && discoveryDue)) await runDiscovery();
      else if (!hasWorking()) row.discovery = 'cooldown';

      const attempted = new Set();
      const fetchPending = async () => {
        let ok = 0;
        for (const board of store.boardsFor(employerId)) {
          if (attempted.has(board.id) || board.status === 'retired') continue;
          // The first employer to hold a board keeps it, so its jobs never change owner or key: the
          // national pass leaves any board another employer reads, and the DFW run leaves a board a
          // national employer already reads (its jobs still show; coverage counts the board as read).
          // Checked at read time too: discovery may have found the board since the hints.
          if (boardOwnedElsewhere(store.db, employerId, { ats: board.ats, boardKey: board.board_key }, { nationalOnly: !lean })) {
            attempted.add(board.id);
            row.boards.push({ ats: board.ats, boardKey: board.board_key, status: 'owned' });
            totals.boards.owned = (totals.boards.owned || 0) + 1;
            continue;
          }
          attempted.add(board.id);
          if (LANE_ATS.has(board.ats) && board.supported && board.board_key) {
            // Rate-limited ATSs run in their own single lane so they never hold the shared workers.
            laneTasks.push(
              inLane(board.ats, async () => {
                if (deadline && Date.now() > deadline) return deferBoard(board);
                const okLane = await fetchBoard(board);
                // A stale hint (e.g. a renamed Workday site) still gets the discovery fallback.
                if (!okLane && !discovered && discoveryDue && !hasWorking()) {
                  log.info('lane board failed, running careers discovery');
                  await runDiscovery();
                  await fetchPending();
                }
                return okLane;
              })
            );
            ok++;
            continue;
          }
          if (await fetchBoard(board)) ok++;
        }
        return ok;
      };
      const deferBoard = (board) => {
        row.boards.push({ ats: board.ats, boardKey: board.board_key, status: 'deferred' });
        totals.boards.deferred = (totals.boards.deferred || 0) + 1;
        return false;
      };
      const fetchBoard = async (board) => {
        if (!board.supported || !board.board_key) {
          row.boards.push({ ats: board.ats, boardKey: board.board_key, status: 'unsupported', reason: UNSUPPORTED_REASON[board.ats] || 'no board key' });
          return false;
        }
        const adapter = getAdapter(board.ats);
        const blog = log.child({ ats: board.ats, board: board.board_key });
        const started = Date.now();
        try {
          const fetched = await adapter.fetchJobs(board.board_key, { http, company: seed.name, logger: blog });
          const { jobs, total, rejected = [] } = fetched;
          const inFamily = jobs.filter((j) => j.roleFamily);
          const relevant = lean ? inFamily.filter((j) => LEAN_LOCATIONS.has(j.locClass)) : inFamily;
          const eligible = relevant.filter((j) => ELIGIBLE_LOCATIONS.has(j.locClass));
          // Full-feed adapters return every posting; the others report their title rejects separately.
          const rejects = lean ? [] : [...jobs.filter((j) => !j.roleFamily).map(toRejection), ...rejected];
          if (lean) totals.notStored = (totals.notStored || 0) + inFamily.length - relevant.length;
          const complete = readIsComplete(board.ats, fetched, board.good_total, board.last_job_count);
          const seen = [...jobs, ...rejected].flatMap((j) => [j.externalId, ...(j.aliases || [])]);
          const sync = store.syncBoardJobs(employerId, board.ats, board.board_key, relevant, now(), { seen, complete });
          if (!lean) store.syncBoardRejections(employerId, board.ats, board.board_key, rejects, now());
          totals.rejected = (totals.rejected || 0) + rejects.length;
          store.markBoard(board.id, { status: 'ok', jobCount: total, goodTotal: complete ? total : null });
          const b = { ats: board.ats, boardKey: board.board_key, status: 'ok', total, relevant: relevant.length, eligible: eligible.length, ...sync, ms: Date.now() - started };
          row.boards.push(b);
          totals.boards.ok++;
          totals.fetched += total;
          totals.relevant += relevant.length;
          totals.eligible += eligible.length;
          totals.inserted += sync.inserted;
          totals.updated += sync.updated;
          totals.closed += sync.closed;
          totals.filtered = (totals.filtered || 0) + sync.filtered;
          totals.missing = (totals.missing || 0) + sync.missing;
          if (sync.held) totals.held = (totals.held || 0) + 1;
          if (!complete) totals.partial = (totals.partial || 0) + 1;
          const a = (totals.byAts[board.ats] ||= { boards: 0, fetched: 0, relevant: 0, eligible: 0 });
          a.boards++;
          a.fetched += total;
          a.relevant += relevant.length;
          a.eligible += eligible.length;
          blog.info('board fetched', { total, relevant: relevant.length, eligible: eligible.length, ...sync, ms: b.ms });
          return true;
        } catch (err) {
          // A sitemap fallback that finds no job sitemap is an expected outcome, not a failure.
          if (err.code === 'NO_SITEMAP') {
            store.markBoard(board.id, { status: 'empty', error: err.message });
            row.boards.push({ ats: board.ats, boardKey: board.board_key, status: 'empty' });
            totals.boards.empty = (totals.boards.empty || 0) + 1;
            return false;
          }
          store.markBoard(board.id, { status: 'error', error: `${err.name}: ${err.message}`.slice(0, 500) });
          // A national board that answers 404 is gone (the company left the ATS or renamed the board).
          if (lean && /HTTP 404\b/.test(err.message)) {
            store.retireBoard({ ...board, last_error: err.message });
            totals.boards.retired = (totals.boards.retired || 0) + 1;
          }
          row.boards.push({ ats: board.ats, boardKey: board.board_key, status: 'error', error: err.message });
          row.errors.push(err.message);
          totals.boards.error++;
          blog.warn('board fetch failed', { err, ms: Date.now() - started });
          return false;
        }
      };

      // Known boards first; if none of them work (stale hint, moved ATS), discover once and retry.
      if ((await fetchPending()) === 0 && !fixed && !discovered && discoveryDue) {
        log.info('no known board worked, running careers discovery');
        await runDiscovery();
        await fetchPending();
      }
      totals.discovered[row.discovery] = (totals.discovered[row.discovery] || 0) + 1;
    } catch (err) {
      row.errors.push(err.message);
      log.error('employer failed', { err });
    }
  });

  // Lane tasks can queue more lane tasks (discovery fallback), so drain until empty.
  while (laneTasks.length) await Promise.all(laneTasks.splice(0));
  const stats = { runId, totals, http: { ...http.stats }, employers: perEmployer.sort((a, b) => a.slug.localeCompare(b.slug)) };
  if (!lean) store.finishRun(runId, stats);
  logger.info('sourcing run finished', { totals, http: http.stats });
  return stats;
}

/**
 * Whether another employer holds this (ats, board_key) and has not retired it. nationalOnly: only an
 * employer from the national seed list counts (the DFW run's own employers keep their behaviour).
 */
function boardOwnedElsewhere(db, employerId, { ats, boardKey }, { nationalOnly = false } = {}) {
  return Boolean(db.prepare(`SELECT 1 FROM employer_boards b JOIN employers e ON e.id = b.employer_id
    WHERE b.ats = ? AND b.board_key = ? COLLATE NOCASE AND b.employer_id <> ? AND b.status <> 'retired'
      ${nationalOnly ? `AND e.provenance LIKE '%"source":"national"%'` : ''} LIMIT 1`).get(ats, boardKey ?? '', employerId));
}

/** Map stored jobs onto the candidate shape that discover.js / daily.js already score. */
export function toCandidates(rows) {
  return rows.map((r) => ({
    source: `Direct:${r.ats}`,
    company: r.company,
    title: r.title,
    location: r.location,
    url: r.url,
    jd: r.description || `${r.title} at ${r.company} (${r.location})`,
    category: r.role_family,
    postedAt: r.posted_at,
    seniority: r.seniority,
  }));
}
