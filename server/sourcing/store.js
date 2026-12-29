// SQLite store for sourced employers, their ATS boards, jobs and run history.
// Kept in its own database file (data/sourcing.db) so it cannot disturb copilot.db.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from '../db/migrations.js';
import { APPLICATIONS_SQL, applicationsApi, inTransaction } from './applications.js';
import { classifyLocation, classifyRole, seniorityOf } from './classify.js';
import { dedupeKey } from './normalize.js';

// Migration 1 is the schema as it stood before versioning. Every statement is IF NOT EXISTS, so a
// store created before then upgrades to version 1 without any change.
const BASELINE = `
  CREATE TABLE IF NOT EXISTS employers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    slug         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    domain       TEXT,
    city         TEXT,
    state        TEXT,
    provenance   TEXT NOT NULL,          -- JSON: where this employer came from and how it was verified
    updated_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS employer_boards (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id     INTEGER NOT NULL REFERENCES employers(id),
    ats             TEXT NOT NULL,
    board_key       TEXT NOT NULL DEFAULT '',
    board_url       TEXT,
    supported       INTEGER NOT NULL,
    discovered_via  TEXT NOT NULL,       -- seed-hint | discovery
    status          TEXT NOT NULL DEFAULT 'new',  -- new | ok | error | empty | unsupported | retired
    last_checked_at TEXT,
    last_error      TEXT,
    last_job_count  INTEGER,
    UNIQUE (employer_id, ats, board_key)
  );

  CREATE TABLE IF NOT EXISTS discovery_attempts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id  INTEGER NOT NULL REFERENCES employers(id),
    run_id       TEXT NOT NULL,
    status       TEXT NOT NULL,
    detail       TEXT,                   -- JSON: pages visited and detections
    created_at   TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sourced_jobs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    employer_id   INTEGER REFERENCES employers(id),
    ats           TEXT NOT NULL,
    board_key     TEXT NOT NULL,
    external_id   TEXT NOT NULL,
    company       TEXT,
    title         TEXT NOT NULL,
    role_family   TEXT,
    seniority     TEXT,
    location      TEXT,
    loc_class     TEXT,
    is_remote     INTEGER,
    url           TEXT NOT NULL,
    posted_at     TEXT,
    description   TEXT,
    department    TEXT,
    employment_type TEXT,
    dedupe_key    TEXT NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    closed_at     TEXT,
    UNIQUE (ats, board_key, external_id)
  );
  CREATE INDEX IF NOT EXISTS idx_sourced_jobs_dedupe ON sourced_jobs (dedupe_key);
  CREATE INDEX IF NOT EXISTS idx_sourced_jobs_open ON sourced_jobs (closed_at, loc_class);

  -- What happened to each stored job and when: opened, closed, reopened (same ID back), or
  -- reposted (a new ID for the same company, title and city after an earlier copy closed).
  CREATE TABLE IF NOT EXISTS job_events (
    job_id  INTEGER NOT NULL REFERENCES sourced_jobs(id),
    event   TEXT NOT NULL,
    at      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events (job_id);

  -- Postings dropped by the title filter, one row per posting, so every hidden job has a reason.
  -- Near-misses are kept; the rest expire 30 days after they were last seen.
  CREATE TABLE IF NOT EXISTS rejections (
    employer_id   INTEGER REFERENCES employers(id),
    ats           TEXT NOT NULL,
    board_key     TEXT NOT NULL,
    external_id   TEXT NOT NULL,
    title         TEXT NOT NULL,
    location      TEXT,
    url           TEXT,
    reason        TEXT NOT NULL,
    near_miss     INTEGER NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    PRIMARY KEY (ats, board_key, external_id)
  );

  CREATE TABLE IF NOT EXISTS sourcing_runs (
    run_id       TEXT PRIMARY KEY,
    started_at   TEXT NOT NULL,
    finished_at  TEXT,
    stats        TEXT
  );
`;

/** Add new versions at the end. Additive only: see server/db/migrations.js. */
// Both tables key on dedupe_key, not job id: a repost gets a new id but the same key, so a
// "Not for me" (or an earlier result) follows the job instead of resurfacing.
// job_id references sourced_jobs with foreign keys on: nothing deletes jobs today, but any future
// pruning of sourced_jobs must clear these rows (or null job_id) first.
const DECISIONS = `
  -- One row per job per local run date; a same-day re-run replaces that day. Kept 90 days.
  CREATE TABLE IF NOT EXISTS match_results (
    run_date       TEXT NOT NULL,
    dedupe_key     TEXT NOT NULL,
    job_id         INTEGER NOT NULL REFERENCES sourced_jobs(id),
    engine_version INTEGER NOT NULL,
    status         TEXT NOT NULL,          -- shown | hidden
    score          INTEGER NOT NULL,
    confidence     TEXT NOT NULL,
    reason_group   TEXT,                   -- hidden jobs: the one group the page files them under
    reasons        TEXT NOT NULL,          -- JSON arrays below
    rejected_by    TEXT NOT NULL,
    shown_because  TEXT NOT NULL,
    watch_out      TEXT NOT NULL,
    created_at     TEXT NOT NULL,
    PRIMARY KEY (run_date, dedupe_key)
  );
  CREATE INDEX IF NOT EXISTS idx_match_results_key ON match_results (dedupe_key);

  -- What the person did, append-only: the latest row per job wins and 'cleared' undoes.
  -- The history is the feedback used to tune the engine later.
  CREATE TABLE IF NOT EXISTS user_actions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    dedupe_key     TEXT NOT NULL,
    job_id         INTEGER REFERENCES sourced_jobs(id),
    action         TEXT NOT NULL,          -- applied | saved | not_for_me | cleared
    reason         TEXT,
    note           TEXT,
    engine_version INTEGER,
    score          INTEGER,
    at             TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_user_actions_key ON user_actions (dedupe_key, id);
`;

export const ACTIONS = ['applied', 'saved', 'not_for_me', 'cleared'];

// A job missing from one read is not closed yet: missing_since marks when it first went missing and
// missed_reads counts the reads since that did not list it. It closes on a complete read about a
// day later, or after 5 missed reads over a week of partial reads. closed_reason says why it closed:
// NULL (gone from the employer's board) or 'filtered' (still listed, but our title rules now set it
// aside). good_total is the size of the board's last successful read, to spot a short read.
// The backfill marks earlier closures of jobs the title rules still saw on the board as filtered.
const CAREFUL_CLOSING = `
  ALTER TABLE sourced_jobs ADD COLUMN missing_since TEXT;
  ALTER TABLE sourced_jobs ADD COLUMN closed_reason TEXT;
  ALTER TABLE sourced_jobs ADD COLUMN missed_reads INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE employer_boards ADD COLUMN good_total INTEGER;
  UPDATE employer_boards SET good_total = last_job_count WHERE status = 'ok';
  UPDATE sourced_jobs SET closed_reason = 'filtered'
  WHERE closed_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM rejections r WHERE r.ats = sourced_jobs.ats AND r.board_key = sourced_jobs.board_key
      AND r.external_id = sourced_jobs.external_id AND r.last_seen_at >= sourced_jobs.closed_at);
`;

// Which résumé was sent with an application (a track name, a file name, whatever the person calls it),
// so replies can be compared by résumé later.
const RESUME_USED = `
  ALTER TABLE applications ADD COLUMN resume TEXT;
`;

// The last check of each posting's apply link (server/sourcing/liveness.js): when, what it found
// ('live', 'dead' or 'unverified') and why. A dead posting is also closed, with closed_reason 'removed'.
const POSTING_CHECKS = `
  ALTER TABLE sourced_jobs ADD COLUMN checked_at TEXT;
  ALTER TABLE sourced_jobs ADD COLUMN check_state TEXT;
  ALTER TABLE sourced_jobs ADD COLUMN check_reason TEXT;
`;

// Keyed job-feed APIs (JSearch): every request made, for the monthly cap, and every feed job
// with where its employer's own posting was found (aggregator_leads.state).
const JOB_FEEDS = `
  CREATE TABLE IF NOT EXISTS api_requests (
    id        INTEGER PRIMARY KEY,
    service   TEXT NOT NULL,
    query_key TEXT,
    at        TEXT NOT NULL,
    status    TEXT NOT NULL DEFAULT 'pending',
    results   INTEGER,
    remaining INTEGER
  );
  CREATE INDEX IF NOT EXISTS api_requests_service_at ON api_requests (service, at);
  CREATE TABLE IF NOT EXISTS aggregator_leads (
    source           TEXT NOT NULL,
    external_id      TEXT NOT NULL,
    query_key        TEXT,
    employer_name    TEXT,
    employer_website TEXT,
    title            TEXT,
    location         TEXT,
    posted_at        TEXT,
    apply_options    TEXT,
    state            TEXT NOT NULL,
    employer_url     TEXT,
    ats              TEXT,
    board_key        TEXT,
    dedupe_key       TEXT,
    first_seen_at    TEXT NOT NULL,
    last_seen_at     TEXT NOT NULL,
    PRIMARY KEY (source, external_id)
  );
`;

/** Feed jobs (ats 'jsearch') leave Today when neither a check found them live nor the feed listed them for this long. */
export const FEED_STALE_DAYS = 3;

/** Close nothing when this share or more of a board's open jobs would close in one read. */
export const MAX_CLOSE_SHARE = 0.5;
/** A read this much smaller than the board's last good read is treated as partial. */
export const SHORT_READ = 0.7;
/** On boards Clearlist can only read in part, a job closes after this many missed reads over a week. */
export const SLOW_CLOSE = { reads: 5, days: 7 };
const DAY_MS = 86400000;

/** Add new versions at the end. Additive only: see server/db/migrations.js. */
export const MIGRATIONS = [
  { version: 1, name: 'baseline', sql: BASELINE },
  { version: 2, name: 'decisions', sql: DECISIONS },
  { version: 3, name: 'applications', sql: APPLICATIONS_SQL },
  { version: 4, name: 'careful closing', sql: CAREFUL_CLOSING },
  { version: 5, name: 'resume used', sql: RESUME_USED },
  { version: 6, name: 'posting checks', sql: POSTING_CHECKS },
  { version: 7, name: 'job feeds', sql: JOB_FEEDS },
];

/**
 * ATSs whose posting pages are built by script, so a posting check often only learns that the page
 * opened, not that the job is still there. Their jobs close only when a board read misses them.
 */
export const STALE_GUARD_ATS = ['workday', 'oracle_hcm', 'adp'];

export function openStore(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // busy_timeout: a second process opening the store during a migration waits instead of failing.
  db.exec('PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const schema = migrate(db, MIGRATIONS);
  // Migration 3 changed shape before its first release. A copy made with an unreleased build has the
  // old tables at the same version; refuse it plainly rather than fail on the first Applied.
  if (db.prepare("SELECT 1 FROM pragma_table_info('applications') WHERE name = 'stage'").get()) {
    db.close();
    throw new Error('this store has the pre-release applications tables (an old preview copy); make a fresh copy of the real store');
  }
  const now = () => new Date().toISOString();
  const applications = applicationsApi(db, now);

  function upsertEmployer(e) {
    db.prepare(`
      INSERT INTO employers (slug, name, domain, city, state, provenance, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, domain = excluded.domain, city = excluded.city,
        state = excluded.state, provenance = excluded.provenance, updated_at = excluded.updated_at
    `).run(e.slug, e.name, e.domain ?? null, e.city ?? null, e.state ?? null, JSON.stringify(e.provenance ?? {}), now());
    return db.prepare('SELECT id FROM employers WHERE slug = ?').get(e.slug).id;
  }

  function upsertBoard(employerId, b) {
    db.prepare(`
      INSERT INTO employer_boards (employer_id, ats, board_key, board_url, supported, discovered_via, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(employer_id, ats, board_key) DO UPDATE SET board_url = COALESCE(excluded.board_url, board_url),
        supported = excluded.supported,
        -- Found again (by discovery, or hinted again): a retired board is live again, under its new origin.
        discovered_via = CASE WHEN status = 'retired' THEN excluded.discovered_via ELSE discovered_via END,
        -- An ATS that gained an adapter since the board was first seen becomes fetchable.
        status = CASE WHEN status = 'retired' THEN excluded.status
          WHEN excluded.supported = 1 AND status = 'unsupported' THEN 'new' ELSE status END
    `).run(employerId, b.ats, b.boardKey ?? '', b.url ?? null, b.supported ? 1 : 0, b.discoveredVia, b.supported ? 'new' : 'unsupported');
    return db.prepare('SELECT * FROM employer_boards WHERE employer_id = ? AND ats = ? AND board_key = ?').get(employerId, b.ats, b.boardKey ?? '');
  }

  /**
   * Retire a board whose address is gone (a dropped seed hint that answers 404): it is not fetched
   * again, and its open jobs close as 'retired' (no event: the employer did not close them, Clearlist
   * just can no longer confirm them). Returns how many jobs closed.
   */
  function retireBoard(board, at = now()) {
    db.exec('BEGIN');
    try {
      db.prepare("UPDATE employer_boards SET status = 'retired', last_error = ?, last_checked_at = ? WHERE id = ?").run(`retired: ${board.last_error || 'address gone'}`.slice(0, 500), at, board.id);
      const r = db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'retired' WHERE ats = ? AND board_key = ? AND employer_id = ? AND closed_at IS NULL").run(at, board.ats, board.board_key, board.employer_id);
      db.exec('COMMIT');
      return Number(r.changes);
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }

  function boardsFor(employerId) {
    return db.prepare('SELECT * FROM employer_boards WHERE employer_id = ? ORDER BY supported DESC, id').all(employerId);
  }

  function markBoard(boardId, { status, error = null, jobCount = null, goodTotal = null }) {
    db.prepare('UPDATE employer_boards SET status = ?, last_error = ?, last_job_count = ?, last_checked_at = ?, good_total = COALESCE(?, good_total) WHERE id = ?')
      .run(status, error, jobCount, now(), goodTotal, boardId);
  }

  /** ISO time of the most recent careers discovery for this employer, or null. */
  function lastDiscoveryAt(employerId) {
    return db.prepare('SELECT MAX(created_at) AS t FROM discovery_attempts WHERE employer_id = ?').get(employerId)?.t ?? null;
  }

  /** How many pages the last careers discovery visited (0 when it had no website to start from), or null. */
  function lastDiscoveryPages(employerId) {
    const r = db.prepare("SELECT json_array_length(json_extract(detail, '$.visited')) AS n FROM discovery_attempts WHERE employer_id = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(employerId);
    return r ? Number(r.n) || 0 : null;
  }

  function recordDiscovery(employerId, runId, result) {
    db.prepare('INSERT INTO discovery_attempts (employer_id, run_id, status, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(
      employerId, runId, result.status, JSON.stringify({ visited: result.visited, boards: result.boards }), now()
    );
  }

  /**
   * Upsert the jobs from one successful board fetch, then deal with this board's open jobs that
   * were not among them:
   *  - still listed (in `seen`, the IDs of every posting read, title-filtered ones included) but no
   *    longer relevant: closed as 'filtered', never counted as the employer closing it;
   *  - not listed: marked missing first. A missing job closes on a complete read at least ~a day
   *    after it went missing, or once 5 reads over a week have missed it (partial reads).
   * A complete read that would close half or more of the board's open jobs (5 or more) closes none
   * of the next-day closures: that is far likelier a bad read than a mass removal.
   * A job may carry `aliases`: other IDs the same posting goes by (Workday), so a read that names
   * it differently finds the stored row. A `listOnly` job (Workday read without its detail page)
   * only marks a row that has a description as seen. Returns { inserted, updated, closed, filtered, missing, held }.
   */
  function syncBoardJobs(employerId, ats, boardKey, jobs, seenAt = now(), { seen = [], complete = true } = {}) {
    let inserted = 0;
    let updated = 0;
    const find = db.prepare('SELECT id, closed_at, closed_reason, title, location, is_remote, (LENGTH(description) > 0 OR location LIKE \'%;%\') AS detailed FROM sourced_jobs WHERE ats = ? AND board_key = ? AND external_id IN (SELECT value FROM json_each(?)) ORDER BY (external_id = ?) DESC, (closed_at IS NULL) DESC, id LIMIT 1');
    const event = db.prepare('INSERT INTO job_events (job_id, event, at) VALUES (?, ?, ?)');
    // A repost: the same role under a new ID after an earlier copy closed, or while it is missing
    // (taken down and posted again between two reads).
    const closedTwin = db.prepare("SELECT 1 FROM sourced_jobs WHERE dedupe_key = ? AND ats <> 'jsearch' AND ((closed_at IS NOT NULL AND closed_reason IS NOT 'filtered') OR (closed_at IS NULL AND missing_since IS NOT NULL)) LIMIT 1");
    // A job feed's copy of a job an employer board now lists closes: the board copy is the one shown and checked.
    const feedCopies = db.prepare("SELECT id FROM sourced_jobs WHERE ats = 'jsearch' AND dedupe_key = ? AND closed_at IS NULL");
    const closeFeedCopy = db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'filtered' WHERE id = ?");
    const ins = db.prepare(`
      INSERT INTO sourced_jobs (employer_id, ats, board_key, external_id, company, title, role_family, seniority, location, loc_class,
        is_remote, url, posted_at, description, department, employment_type, dedupe_key, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upd = db.prepare(`
      UPDATE sourced_jobs SET company = ?, title = ?, role_family = ?, seniority = ?, location = ?, loc_class = ?, is_remote = ?,
        url = ?, posted_at = COALESCE(?, posted_at), description = ?, department = ?, employment_type = ?, dedupe_key = ?,
        last_seen_at = ?, closed_at = NULL, closed_reason = NULL, missing_since = NULL, missed_reads = 0
      WHERE id = ?
    `);
    // A list-only job (read without its detail page) never overwrites the title, location,
    // description, URL or posting date an earlier full read stored. What is derived from them is
    // still worked out again, so classifier changes and a company rename reach the row.
    const touch = db.prepare(`
      UPDATE sourced_jobs SET company = ?, role_family = ?, seniority = ?, loc_class = ?, dedupe_key = ?,
        posted_at = COALESCE(posted_at, ?),
        last_seen_at = ?, closed_at = NULL, closed_reason = NULL, missing_since = NULL, missed_reads = 0
      WHERE id = ?
    `);
    const touchRow = (row, j) => {
      const role = classifyRole(row.title);
      touch.run(j.company, role.family, seniorityOf(row.title), classifyLocation(row.location, { isRemote: Boolean(row.is_remote), title: row.title }),
        dedupeKey({ company: j.company, title: row.title, location: row.location }), j.postedAt, seenAt, row.id);
    };
    db.exec('BEGIN');
    try {
      for (const j of jobs) {
        const ids = [...new Set([j.externalId, ...(j.aliases || [])].map(String))];
        const row = find.get(ats, boardKey, JSON.stringify(ids), String(j.externalId));
        const common = [j.company, j.title, j.roleFamily, j.seniority, j.location, j.locClass, j.isRemote ? 1 : 0, j.url, j.postedAt, j.description, j.department, j.employmentType, j.dedupeKey];
        if (ats !== 'jsearch') {
          for (const c of feedCopies.all(j.dedupeKey)) {
            closeFeedCopy.run(seenAt, c.id);
            event.run(c.id, 'filtered', seenAt);
          }
        }
        if (row) {
          if (j.listOnly && row.detailed) touchRow(row, j);
          else upd.run(...common, seenAt, row.id);
          // A filtered or removed (our posting check) job listed again is not the employer reposting it.
          // A removed one keeps check_state 'dead', so it stays off the pages until a check finds it live.
          if (row.closed_at && row.closed_reason !== 'filtered' && row.closed_reason !== 'removed') event.run(row.id, 'reopened', seenAt);
          updated++;
        } else {
          const reposted = Boolean(closedTwin.get(j.dedupeKey));
          const id = Number(ins.run(employerId, ats, boardKey, j.externalId, ...common, seenAt, seenAt).lastInsertRowid);
          event.run(id, reposted ? 'reposted' : 'opened', seenAt);
          inserted++;
        }
      }
      const listed = new Set(seen.map(String));
      const open = db.prepare('SELECT id, external_id, missing_since, missed_reads FROM sourced_jobs WHERE ats = ? AND board_key = ? AND closed_at IS NULL AND last_seen_at < ?').all(ats, boardKey, seenAt);
      const openCount = db.prepare('SELECT COUNT(*) n FROM sourced_jobs WHERE ats = ? AND board_key = ? AND closed_at IS NULL').get(ats, boardKey).n;
      const close = db.prepare('UPDATE sourced_jobs SET closed_at = ?, closed_reason = ? WHERE id = ?');
      const markMissing = db.prepare('UPDATE sourced_jobs SET missing_since = COALESCE(missing_since, ?), missed_reads = missed_reads + 1 WHERE id = ?');
      const t = Date.parse(seenAt);
      let filtered = 0;
      let missing = 0;
      const due = [];
      for (const j of open) {
        if (listed.has(j.external_id)) {
          close.run(seenAt, 'filtered', j.id);
          event.run(j.id, 'filtered', seenAt);
          filtered++;
          continue;
        }
        markMissing.run(seenAt, j.id);
        if (!j.missing_since) { missing++; continue; }
        const away = t - Date.parse(j.missing_since);
        const slow = j.missed_reads + 1 >= SLOW_CLOSE.reads && away >= DAY_MS * SLOW_CLOSE.days;
        if ((complete && away >= DAY_MS * 0.8) || slow) due.push({ ...j, slow });
        else missing++;
      }
      // Jobs missed by 5 reads over a week close regardless; only the next-day closures can be held.
      const quick = due.filter((j) => !j.slow);
      const held = quick.length >= 5 && quick.length >= MAX_CLOSE_SHARE * openCount;
      let closed = 0;
      for (const j of due) {
        if (held && !j.slow) { missing++; continue; }
        close.run(seenAt, null, j.id);
        event.run(j.id, 'closed', seenAt);
        closed++;
      }
      db.exec('COMMIT');
      return { inserted, updated, closed, filtered, missing, held };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Record one posting check (server/sourcing/liveness.js) on a job row. A dead posting closes
   * (closed_reason 'removed', a 'closed' event) when it is open; an application to it stays, and its
   * pages show it as closed. Live and unverified only record the check: they never reopen or close.
   */
  function recordCheck(jobId, { state, reason = null }, at = now()) {
    if (!['live', 'dead', 'unverified'].includes(state)) throw new Error(`unknown check state "${state}"`);
    return inTransaction(db, () => {
      db.prepare('UPDATE sourced_jobs SET checked_at = ?, check_state = ?, check_reason = ? WHERE id = ?').run(at, state, reason, jobId);
      if (state !== 'dead') return { closed: false };
      const r = db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'removed', missing_since = NULL WHERE id = ? AND closed_at IS NULL").run(at, jobId);
      if (r.changes) db.prepare('INSERT INTO job_events (job_id, event, at) VALUES (?, ?, ?)').run(jobId, 'closed', at);
      return { closed: r.changes > 0 };
    });
  }

  /**
   * Manually report a job posting gone (or undo/reopen it) by dedupe_key without adding a user_actions
   * row, so dead links leave Today and Jobs immediately without training Not-for-me learned filters.
   */
  function reportPostingGone(dedupeKey, { gone = true, at = now() } = {}) {
    if (typeof dedupeKey !== 'string' || !dedupeKey) throw new Error('dedupeKey required');
    const rows = db.prepare('SELECT id, closed_at, closed_reason, check_state FROM sourced_jobs WHERE dedupe_key = ?').all(dedupeKey);
    if (!rows.length) return { found: false, changed: 0, gone: Boolean(gone) };
    return inTransaction(db, () => {
      let changed = 0;
      if (gone) {
        for (const r of rows) {
          db.prepare("UPDATE sourced_jobs SET checked_at = ?, check_state = 'dead', check_reason = 'Reported gone by you' WHERE id = ?").run(at, r.id);
          const c = db.prepare("UPDATE sourced_jobs SET closed_at = ?, closed_reason = 'removed', missing_since = NULL WHERE id = ? AND closed_at IS NULL").run(at, r.id);
          if (c.changes) {
            db.prepare('INSERT INTO job_events (job_id, event, at) VALUES (?, ?, ?)').run(r.id, 'closed', at);
            changed += 1;
          }
        }
      } else {
        for (const r of rows) {
          const wasDead = r.check_state === 'dead' || r.closed_reason === 'removed';
          if (!wasDead) continue;
          db.prepare("UPDATE sourced_jobs SET checked_at = ?, check_state = NULL, check_reason = NULL, closed_at = CASE WHEN closed_reason = 'removed' THEN NULL ELSE closed_at END, closed_reason = CASE WHEN closed_reason = 'removed' THEN NULL ELSE closed_reason END WHERE id = ?").run(at, r.id);
          if (r.closed_at && r.closed_reason === 'removed') {
            db.prepare('INSERT INTO job_events (job_id, event, at) VALUES (?, ?, ?)').run(r.id, 'reopened', at);
            changed += 1;
          }
        }
      }
      return { found: true, changed, gone: Boolean(gone) };
    });
  }

  /**
   * Work out every open job's location class again with the current classifier, so a classifier
   * change reaches rows whose board has not been read since. Breezy, Workable and Rippling rows
   * keep theirs: it comes from the feed's country codes (ats/places.js), not only the text.
   * @param {{ write?: boolean }} [opts] write: false reports the changes without saving them
   * @returns {{ id: number, company: string, title: string, location: string, from: string, to: string }[]}
   */
  function reclassifyLocations({ write = true } = {}) {
    const rows = db.prepare(`SELECT id, company, title, location, is_remote, loc_class FROM sourced_jobs
      WHERE closed_at IS NULL AND ats NOT IN ('breezy', 'workable', 'rippling')`).all();
    const changed = [];
    for (const r of rows) {
      const to = classifyLocation(r.location, { isRemote: Boolean(r.is_remote), title: r.title });
      if (to !== r.loc_class) changed.push({ id: r.id, company: r.company, title: r.title, location: r.location, from: r.loc_class, to });
    }
    if (!write || !changed.length) return changed;
    const set = db.prepare('UPDATE sourced_jobs SET loc_class = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      for (const c of changed) set.run(c.to, c.id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return changed;
  }

  /**
   * Open, eligible jobs, one row per dedupe key (the earliest-seen copy wins; an employer board's copy
   * wins over a job feed's copy).
   * A job listed only on ATSs whose posting pages cannot confirm the job (STALE_GUARD_ATS) is left
   * out when, for `staleDays`, no board read has listed it and its board has not been read
   * successfully: its posting check can say "live" while the board read, the only thing that closes
   * it, has not happened. A board that is read but only partly (Oracle and search-only Workday
   * boards list their newest results) keeps its unlisted jobs; the slow closure handles those.
   * Saved and applied jobs stay. `staleDays: 0` turns the guard off.
   * A feed job's own posting is often on a host whose robots.txt forbids checking it (iCIMS, Taleo):
   * it stays only while the feed keeps listing it (`feedStaleDays`), or once a check found it live.
   */
  function openJobs({ locClasses = ['dfw', 'remote_us'], maxAgeDays = 45, staleDays = 3, asOf = now(), feedStaleDays = FEED_STALE_DAYS } = {}) {
    const placeholders = locClasses.map(() => '?').join(',');
    const cutoff = new Date(Date.now() - maxAgeDays * 86400000).toISOString();
    const feedCut = new Date(Date.now() - feedStaleDays * 86400000).toISOString();
    const guarded = staleDays > 0;
    const guard = guarded ? `
        AND (EXISTS (SELECT 1 FROM sourced_jobs d WHERE d.dedupe_key = j.dedupe_key AND d.closed_at IS NULL
                     AND (d.ats NOT IN (SELECT value FROM json_each(?)) OR d.last_seen_at >= ?
                          OR EXISTS (SELECT 1 FROM employer_boards b WHERE b.employer_id = d.employer_id AND b.ats = d.ats
                                     AND b.board_key = d.board_key AND b.status = 'ok' AND b.last_checked_at >= ?)))
             OR (SELECT a.action FROM user_actions a WHERE a.dedupe_key = j.dedupe_key ORDER BY a.id DESC LIMIT 1) IN ('saved', 'applied'))` : '';
    const staleCut = new Date(Date.parse(asOf) - staleDays * 86400000).toISOString();
    const guardArgs = guarded ? [JSON.stringify(STALE_GUARD_ATS), staleCut, staleCut] : [];
    return db.prepare(`
      SELECT j.*, e.slug AS employer_slug FROM sourced_jobs j
      LEFT JOIN employers e ON e.id = j.employer_id
      WHERE j.closed_at IS NULL AND j.loc_class IN (${placeholders}) AND (j.posted_at IS NULL OR j.posted_at >= ?)
        -- One copy per job; an employer board's copy wins over a feed copy.
        AND j.id = (SELECT id FROM sourced_jobs d WHERE d.dedupe_key = j.dedupe_key AND d.closed_at IS NULL ORDER BY (d.ats = 'jsearch'), d.id LIMIT 1)
        AND (j.ats <> 'jsearch' OR j.check_state = 'live' OR j.last_seen_at >= ?)${guard}
      ORDER BY j.posted_at DESC
    `).all(...locClasses, cutoff, feedCut, ...guardArgs);
  }

  /** One row per dedupe key, open or closed (the earliest-seen copy wins), for labelled samples. */
  function jobsByDedupeKeys(keys) {
    const one = db.prepare('SELECT * FROM sourced_jobs WHERE dedupe_key = ? ORDER BY id LIMIT 1');
    return keys.map((k) => one.get(k)).filter(Boolean);
  }

  /**
   * A posting's history across every copy of it (same company, title and city), oldest first,
   * plus how many times it came back within the last `days`: the re-post signal.
   */
  function postingHistory(dedupeKey, { days = 90, asOf = now() } = {}) {
    const events = db.prepare(`
      SELECT e.event, e.at, j.ats, j.external_id FROM job_events e JOIN sourced_jobs j ON j.id = e.job_id
      WHERE j.dedupe_key = ? ORDER BY e.at, e.rowid
    `).all(dedupeKey);
    const since = new Date(Date.parse(asOf) - days * 86400000).toISOString();
    const reposts = events.filter((e) => (e.event === 'reopened' || e.event === 'reposted') && e.at >= since).length;
    return { events, reposts };
  }

  /** postingHistory for many keys at once (one query), as a Map key -> { events, reposts }. */
  function postingHistoryMany(keys, { days = 90, asOf = now() } = {}) {
    const out = new Map(keys.map((k) => [k, { events: [], reposts: 0 }]));
    if (!keys.length) return out;
    const since = new Date(Date.parse(asOf) - days * 86400000).toISOString();
    const rows = db.prepare(`
      SELECT j.dedupe_key, e.event, e.at FROM job_events e JOIN sourced_jobs j ON j.id = e.job_id
      WHERE j.dedupe_key IN (SELECT value FROM json_each(?)) ORDER BY e.at, e.rowid
    `).all(JSON.stringify(keys));
    for (const r of rows) {
      const h = out.get(r.dedupe_key);
      h.events.push({ event: r.event, at: r.at });
      if ((r.event === 'reopened' || r.event === 'reposted') && r.at >= since) h.reposts += 1;
    }
    return out;
  }

  /**
   * Store one matching run: replaces any rows for the same run date and drops runs older than
   * keepDays, in one transaction. `rows` come from server/matching/run.js.
   */
  function saveMatchRun(runDate, rows, { keepDays = 90, at = now() } = {}) {
    const ins = db.prepare(`
      INSERT INTO match_results (run_date, dedupe_key, job_id, engine_version, status, score, confidence, reason_group,
        reasons, rejected_by, shown_because, watch_out, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const cutoff = new Date(Date.parse(`${runDate}T00:00:00Z`) - keepDays * 86400000).toISOString().slice(0, 10);
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM match_results WHERE run_date = ?').run(runDate);
      for (const r of rows) {
        ins.run(runDate, r.dedupeKey, r.jobId, r.engineVersion, r.status, r.score, r.confidence, r.reasonGroup ?? null,
          JSON.stringify(r.reasons), JSON.stringify(r.rejectedBy), JSON.stringify(r.shownBecause), JSON.stringify(r.watchOut), at);
      }
      const pruned = db.prepare('DELETE FROM match_results WHERE run_date < ?').run(cutoff);
      db.exec('COMMIT');
      return { saved: rows.length, pruned: Number(pruned.changes) };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function latestRunDate() {
    return db.prepare('SELECT MAX(run_date) d FROM match_results').get().d ?? null;
  }

  /**
   * A run's results joined to the job, shown first, best score first. JSON columns are parsed.
   * The job details come from the job's current open copy when there is one (a repost after the
   * run has a new url), else from the copy the run matched.
   */
  function matchResults(runDate = latestRunDate()) {
    if (!runDate) return [];
    return db.prepare(`
      SELECT m.*, j.title, j.company, j.location, j.loc_class, j.url, j.posted_at, j.first_seen_at, j.description, j.is_remote, j.closed_at,
        j.closed_reason, j.checked_at, j.check_state, j.check_reason
      FROM match_results m
      JOIN sourced_jobs j ON j.id = COALESCE(
        (SELECT MIN(o.id) FROM sourced_jobs o WHERE o.dedupe_key = m.dedupe_key AND o.closed_at IS NULL), m.job_id)
      WHERE m.run_date = ? ORDER BY CASE m.status WHEN 'shown' THEN 0 ELSE 1 END, m.score DESC, j.posted_at DESC
    `).all(runDate).map((r) => ({
      ...r,
      reasons: JSON.parse(r.reasons), rejected_by: JSON.parse(r.rejected_by),
      shown_because: JSON.parse(r.shown_because), watch_out: JSON.parse(r.watch_out),
    }));
  }

  /** Record what the person did with a job. Throws on an unknown action. */
  function recordAction({ dedupeKey, jobId = null, action, reason = null, note = null, engineVersion = null, score = null, at = now() }) {
    if (!ACTIONS.includes(action)) throw new Error(`unknown action "${action}" (known: ${ACTIONS.join(', ')})`);
    if (!dedupeKey) throw new Error('recordAction needs a dedupeKey');
    // The decision and the application it opens (or the Undo that closes it) land together.
    return inTransaction(db, () => {
      const r = db.prepare(`
        INSERT INTO user_actions (dedupe_key, job_id, action, reason, note, engine_version, score, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(dedupeKey, jobId, action, reason, note, engineVersion, score, at);
      const id = Number(r.lastInsertRowid);
      if (action === 'applied') applications.start({ dedupeKey, jobId, actionId: id, at });
      else applications.undoDecision({ dedupeKey, at });
      return id;
    });
  }

  /** The latest action per job (a 'cleared' latest action means none), as a Map key -> row. */
  function latestActions(keys = null) {
    const rows = db.prepare(`
      SELECT a.* FROM user_actions a
      WHERE a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = a.dedupe_key)
        ${keys ? 'AND a.dedupe_key IN (SELECT value FROM json_each(?))' : ''}
    `).all(...(keys ? [JSON.stringify(keys)] : []));
    return new Map(rows.filter((r) => r.action !== 'cleared').map((r) => [r.dedupe_key, r]));
  }

  function actionHistory(dedupeKey) {
    return db.prepare('SELECT * FROM user_actions WHERE dedupe_key = ? ORDER BY id').all(dedupeKey);
  }

  /** Upsert the postings one board fetch rejected, and expire old non-near-miss rows. */
  function syncBoardRejections(employerId, ats, boardKey, rejections, seenAt = now(), keepDays = 30) {
    const up = db.prepare(`
      INSERT INTO rejections (employer_id, ats, board_key, external_id, title, location, url, reason, near_miss, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ats, board_key, external_id) DO UPDATE SET title = excluded.title, location = excluded.location,
        url = excluded.url, reason = excluded.reason, near_miss = excluded.near_miss, last_seen_at = excluded.last_seen_at
    `);
    const cutoff = new Date(Date.parse(seenAt) - keepDays * 86400000).toISOString();
    db.exec('BEGIN');
    try {
      for (const r of rejections) up.run(employerId, ats, boardKey, r.externalId, r.title, r.location, r.url, r.reason, r.nearMiss ? 1 : 0, seenAt, seenAt);
      const expired = db.prepare('DELETE FROM rejections WHERE ats = ? AND board_key = ? AND near_miss = 0 AND last_seen_at < ?').run(ats, boardKey, cutoff);
      db.exec('COMMIT');
      return { stored: rejections.length, expired: Number(expired.changes) };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function startRun(runId) {
    db.prepare('INSERT INTO sourcing_runs (run_id, started_at) VALUES (?, ?)').run(runId, now());
  }

  function finishRun(runId, stats) {
    db.prepare('UPDATE sourcing_runs SET finished_at = ?, stats = ? WHERE run_id = ?').run(now(), JSON.stringify(stats), runId);
  }

  return { db, schema, upsertEmployer, upsertBoard, boardsFor, markBoard, recordDiscovery, lastDiscoveryAt, lastDiscoveryPages, retireBoard, syncBoardJobs, recordCheck, reportPostingGone, syncBoardRejections, postingHistory, postingHistoryMany, reclassifyLocations, openJobs, jobsByDedupeKeys, saveMatchRun, latestRunDate, matchResults, recordAction, latestActions, actionHistory, applications, startRun, finishRun, close: () => db.close() };
}
