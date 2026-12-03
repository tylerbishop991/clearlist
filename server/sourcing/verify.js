// Re-check postings before they are shown: every job on today's list, saved or applied to, and then
// as many of the other jobs on the Jobs board as the time budget allows (oldest check first). Dead
// postings close (store.recordCheck), so they drop off Today and Jobs; the next open copy of the
// same job, if any, is checked in the next pass.
import { checkPosting } from './liveness.js';
import { ELIGIBLE_LOCATIONS } from './classify.js';

/** How recent a check must be for Today to rank the job first, and to count as done in a run. */
export const CHECK_FRESH_HOURS = 36;
const HOUR = 3600000;

/** The representative open copy of each job worth checking, most important first. */
export function checkTargets(db, { asOf, freshMs = 3 * HOUR, staleMs = 3 * 24 * HOUR, appliedDays = 60 } = {}) {
  const run = db.prepare('SELECT MAX(run_date) AS d FROM match_results').get().d;
  // Applications older than this are not re-checked first (the list of them only grows).
  const appliedCut = new Date(Date.parse(asOf) - appliedDays * 24 * HOUR).toISOString();
  const freshCut = new Date(Date.parse(asOf) - freshMs).toISOString();
  const staleCut = new Date(Date.parse(asOf) - staleMs).toISOString();
  // must: on today's list, saved, or applied to lately. rest: anything else on the latest run's board
  // in a location the candidate can take; jobs hidden for their location are not worth the budget.
  const rows = db.prepare(`
    SELECT j.id, j.ats, j.title, j.url, j.checked_at, j.dedupe_key, j.loc_class,
      CASE WHEN m.status = 'shown' OR a.action = 'saved' OR (a.action = 'applied' AND a.at >= ?) THEN 1 ELSE 0 END AS must
    FROM sourced_jobs j
    LEFT JOIN match_results m ON m.dedupe_key = j.dedupe_key AND m.run_date = ?
    LEFT JOIN user_actions a ON a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = j.dedupe_key)
    WHERE j.closed_at IS NULL AND j.url IS NOT NULL AND j.url != ''
      AND j.id = (SELECT MIN(c.id) FROM sourced_jobs c WHERE c.dedupe_key = j.dedupe_key AND c.closed_at IS NULL)
      AND (m.dedupe_key IS NOT NULL OR a.action IN ('saved', 'applied'))
    ORDER BY must DESC, (j.checked_at IS NOT NULL), j.checked_at, m.score DESC, j.id`).all(appliedCut, run ?? '');
  return rows.filter((r) => (r.must
    ? !(r.checked_at && r.checked_at >= freshCut)
    : ELIGIBLE_LOCATIONS.has(r.loc_class) && !(r.checked_at && r.checked_at >= staleCut)));
}

/** Interleave jobs by host, so the per-host rate limit of one site does not hold up the others. */
function byHost(rows) {
  const groups = new Map();
  for (const r of rows) {
    let h = '';
    try { h = new URL(r.url).host; } catch { /* checked anyway: it will come back unverified */ }
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(r);
  }
  const out = [];
  for (let i = 0; out.length < rows.length; i++) for (const g of groups.values()) if (g[i]) out.push(g[i]);
  return out;
}

/**
 * Check postings and record each result. `budgetMs` caps the optional checks (the jobs not on the
 * list); the must-checks always run. Returns counts, the dead jobs found (deadJobs) and the jobs on
 * the list that could not be checked (unverifiedJobs).
 */
export async function verifyPostings({ store, http, now = () => new Date().toISOString(), budgetMs = 20 * 60000, concurrency = 6, logger = null, clock = Date.now, passes = 3 }) {
  const start = clock();
  const counts = { checked: 0, live: 0, dead: 0, unverified: 0, skipped: 0 };
  const dead = [];
  const unverified = [];
  const seen = new Set();
  for (let pass = 0; pass < passes; pass++) {
    const targets = checkTargets(store.db, { asOf: now() }).filter((t) => !seen.has(t.id));
    if (!targets.length) break;
    const must = byHost(targets.filter((t) => t.must));
    const rest = byHost(targets.filter((t) => !t.must));
    const queue = [...must, ...rest];
    let closedAny = false;
    const worker = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        seen.add(t.id); // checked or skipped, once per run
        if (!t.must && clock() - start > budgetMs) { counts.skipped += 1; continue; }
        const v = await checkPosting(http, t);
        try {
          const r = store.recordCheck(t.id, v, now());
          if (r.closed) closedAny = true;
        } catch (err) {
          logger?.warn?.('posting check not saved', { jobId: t.id, err: err.message });
          continue;
        }
        counts.checked += 1;
        counts[v.state] += 1;
        const item = { id: t.id, dedupeKey: t.dedupe_key, title: t.title, url: t.url, must: Boolean(t.must), reason: v.reason, detail: v.detail || null };
        if (v.state === 'dead') dead.push(item);
        if (v.state === 'unverified' && t.must) unverified.push(item);
        logger?.info?.('posting checked', { jobId: t.id, state: v.state, detail: v.detail || v.reason });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    // A closed copy may leave another open copy of the same job as the one shown: check it too.
    if (!closedAny) break;
  }
  return { ...counts, deadJobs: dead, unverifiedJobs: unverified, ms: clock() - start };
}
