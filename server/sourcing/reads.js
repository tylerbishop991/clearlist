// Read-only queries for the product pages (Job detail, Jobs, Companies, Insights). No writes and
// no schema changes: they read the tables store.js owns. Every query is parameterised.

const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const like = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** One job by dedupe key: the first open copy (as Today picks it, else the first copy), every copy, its events and match history. */
export function jobByKey(db, key) {
  const copies = db.prepare(`
    SELECT j.*, e.slug AS employer_slug, e.name AS employer_name FROM sourced_jobs j
    LEFT JOIN employers e ON e.id = j.employer_id
    WHERE j.dedupe_key = ? ORDER BY (j.closed_at IS NULL) DESC, j.id`).all(key);
  if (!copies.length) return null;
  const ids = copies.map((c) => c.id);
  const events = db.prepare(`SELECT job_id, event, at FROM job_events WHERE job_id IN (SELECT value FROM json_each(?)) ORDER BY at`).all(JSON.stringify(ids));
  const matches = db.prepare(`SELECT run_date, status, score, confidence, reason_group, reasons, rejected_by, shown_because, watch_out, engine_version FROM match_results WHERE dedupe_key = ? ORDER BY run_date DESC`).all(key)
    .map((m) => ({ ...m, reasons: parse(m.reasons, []), rejected_by: parse(m.rejected_by, []), shown_because: parse(m.shown_because, []), watch_out: parse(m.watch_out, []) }));
  const actions = db.prepare('SELECT * FROM user_actions WHERE dedupe_key = ? ORDER BY id').all(key);
  return { job: copies[0], copies, events, matches, actions };
}

/**
 * Search every stored job, joined to its latest match result and latest decision.
 * Filters: q (title/company/description), loc (loc_class), status (open|closed|all), shown (shown|hidden),
 * min (score), company (employer slug), age (days since first seen). Sorted by score, then newest.
 */
export function searchJobs(db, { q = '', loc = '', status = 'open', shown = '', min = 0, company = '', age = 0, limit = 50, offset = 0, runDate = null } = {}) {
  const run = runDate || db.prepare('SELECT MAX(run_date) AS d FROM match_results').get().d;
  // A job is its dedupe key: show its representative copy (the first open one, else the first) once.
  const where = ['j.id = (SELECT c.id FROM sourced_jobs c WHERE c.dedupe_key = j.dedupe_key ORDER BY (c.closed_at IS NULL) DESC, c.id LIMIT 1)'];
  const args = [];
  if (q) { where.push("(j.title LIKE ? ESCAPE '\\' OR j.company LIKE ? ESCAPE '\\' OR j.description LIKE ? ESCAPE '\\')"); args.push(like(q), like(q), like(q)); }
  if (loc) { where.push('j.loc_class = ?'); args.push(loc); }
  if (status === 'open') where.push('j.closed_at IS NULL');
  if (status === 'closed') where.push('j.closed_at IS NOT NULL');
  if (shown) { where.push('m.status = ?'); args.push(shown); }
  if (Number(min) > 0) { where.push('m.score >= ?'); args.push(Number(min)); }
  if (company) { where.push('e.slug = ?'); args.push(company); }
  if (Number(age) > 0) { where.push("j.first_seen_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)"); args.push(`-${Number(age)} days`); }
  const base = `FROM sourced_jobs j
    LEFT JOIN employers e ON e.id = j.employer_id
    LEFT JOIN match_results m ON m.dedupe_key = j.dedupe_key AND m.run_date = ?
    LEFT JOIN user_actions a ON a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = j.dedupe_key)
    WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(run, ...args).n;
  const rows = db.prepare(`SELECT j.id, j.dedupe_key, j.title, j.company, j.location, j.loc_class, j.url, j.posted_at, j.first_seen_at, j.closed_at, j.role_family,
      e.slug AS employer_slug, m.status AS match_status, m.score, m.reason_group, m.reasons, a.action
    ${base} ORDER BY (m.score IS NULL), m.score DESC, j.first_seen_at DESC, j.id LIMIT ? OFFSET ?`).all(run, ...args, Math.max(1, Math.min(200, Math.floor(Number(limit)) || 50)), Math.max(0, Math.floor(Number(offset)) || 0))
    .map((r) => ({ ...r, reasons: parse(r.reasons, []) }));
  return { total, rows, runDate: run };
}

/** Every employer with its open-job count and board health. */
export function companies(db) {
  return db.prepare(`
    SELECT e.id, e.slug, e.name, e.city, e.state, e.domain,
      (SELECT COUNT(*) FROM sourced_jobs j WHERE j.employer_id = e.id AND j.closed_at IS NULL) AS open_jobs,
      (SELECT COUNT(*) FROM sourced_jobs j WHERE j.employer_id = e.id) AS all_jobs,
      (SELECT COUNT(*) FROM employer_boards b WHERE b.employer_id = e.id AND b.status = 'ok') AS boards_ok,
      (SELECT COUNT(*) FROM employer_boards b WHERE b.employer_id = e.id) AS boards
    FROM employers e ORDER BY open_jobs DESC, e.name`).all();
}

/** One employer: its boards, every job it has posted, the events on them, and your decisions. */
export function companyBySlug(db, slug) {
  const employer = db.prepare('SELECT * FROM employers WHERE slug = ?').get(slug);
  if (!employer) return null;
  const boards = db.prepare('SELECT ats, board_key, board_url, status, last_checked_at, last_error, last_job_count FROM employer_boards WHERE employer_id = ? ORDER BY status, ats').all(employer.id);
  const jobs = db.prepare(`SELECT j.id, j.dedupe_key, j.title, j.location, j.loc_class, j.url, j.first_seen_at, j.closed_at,
      (SELECT action FROM user_actions a WHERE a.dedupe_key = j.dedupe_key ORDER BY id DESC LIMIT 1) AS action
    FROM sourced_jobs j WHERE j.employer_id = ? ORDER BY (j.closed_at IS NULL) DESC, j.first_seen_at DESC`).all(employer.id);
  const events = db.prepare(`SELECT ev.event, ev.at, j.title, j.dedupe_key FROM job_events ev JOIN sourced_jobs j ON j.id = ev.job_id WHERE j.employer_id = ? ORDER BY ev.at DESC LIMIT 40`).all(employer.id);
  return { employer, boards, jobs, events };
}

/** Raw inputs for Insights: open jobs with descriptions, decision counts, run history and board health. */
export function insightsInputs(db) {
  const jobs = db.prepare(`SELECT id, dedupe_key, title, company, location, loc_class, is_remote, description, role_family, first_seen_at FROM sourced_jobs WHERE closed_at IS NULL`).all();
  const run = db.prepare('SELECT MAX(run_date) AS d FROM match_results').get().d;
  const funnel = run ? db.prepare(`SELECT status, COUNT(*) AS n FROM match_results WHERE run_date = ? GROUP BY status`).all(run) : [];
  const actions = db.prepare(`SELECT action, COUNT(*) AS n FROM (SELECT a.action FROM user_actions a WHERE a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = a.dedupe_key)) GROUP BY action`).all();
  const runs = db.prepare('SELECT run_id, started_at, finished_at, stats FROM sourcing_runs ORDER BY started_at DESC LIMIT 10').all().map((r) => ({ ...r, stats: parse(r.stats, {}) }));
  const boards = db.prepare('SELECT status, COUNT(*) AS n FROM employer_boards GROUP BY status').all();
  return { jobs, runDate: run, funnel, actions, runs, boards };
}

/** Applications so far: every job whose latest decision is Applied (the pipeline table comes in a later step). */
export function appliedJobs(db) {
  return db.prepare(`SELECT a.dedupe_key, a.at, a.note, a.score, j.title, j.company, j.url, j.location, e.slug AS employer_slug
    FROM user_actions a
    JOIN sourced_jobs j ON j.id = COALESCE(a.job_id, (SELECT MIN(id) FROM sourced_jobs s WHERE s.dedupe_key = a.dedupe_key))
    LEFT JOIN employers e ON e.id = j.employer_id
    WHERE a.action = 'applied' AND a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = a.dedupe_key)
    ORDER BY a.at DESC`).all();
}

/**
 * Every job in the latest run, one per dedupe key (its first open copy), with what the Jobs board
 * needs: score, why it was hidden, your latest decision, when it was posted, and the signals of a
 * ghost posting (several copies under different ids, or reopened after closing).
 */
export function jobBoard(db, runDate = null) {
  const run = runDate || db.prepare('SELECT MAX(run_date) AS d FROM match_results').get().d;
  if (!run) return { runDate: null, rows: [] };
  const rows = db.prepare(`SELECT m.dedupe_key, j.id AS job_id, j.title, j.company, j.location, j.loc_class, j.url, j.posted_at, j.first_seen_at,
      e.slug AS employer_slug, m.score, m.status, m.reason_group, m.reasons, m.shown_because, m.watch_out, m.confidence, a.action,
      (SELECT COUNT(*) FROM sourced_jobs c WHERE c.dedupe_key = m.dedupe_key) AS copies,
      (SELECT COUNT(*) FROM job_events ev JOIN sourced_jobs c ON c.id = ev.job_id WHERE c.dedupe_key = m.dedupe_key AND ev.event = 'reopened') AS reopened
    FROM match_results m
    JOIN sourced_jobs j ON j.id = (SELECT c.id FROM sourced_jobs c WHERE c.dedupe_key = m.dedupe_key ORDER BY (c.closed_at IS NULL) DESC, c.id LIMIT 1)
    LEFT JOIN employers e ON e.id = j.employer_id
    LEFT JOIN user_actions a ON a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = m.dedupe_key)
    WHERE m.run_date = ? AND j.closed_at IS NULL
    ORDER BY m.score DESC, m.dedupe_key`).all(run);
  return { runDate: run, rows: rows.map((r) => ({ ...r, reasons: parse(r.reasons, []), shown_because: parse(r.shown_because, []), watch_out: parse(r.watch_out, []), action: r.action === 'cleared' ? null : r.action })) };
}

/** Descriptions for a few jobs by id (for pay and setup on the visible page only). */
export function jobTexts(db, ids) {
  if (!ids.length) return new Map();
  return new Map(db.prepare('SELECT id, title, description, location, is_remote FROM sourced_jobs WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)).map((r) => [r.id, r]));
}
