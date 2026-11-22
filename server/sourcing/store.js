// SQLite store for sourced employers, their ATS boards, jobs and run history.
// Kept in its own database file (data/sourcing.db) so it cannot disturb copilot.db.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { migrate } from '../db/migrations.js';
import { APPLICATIONS_SQL, applicationsApi, inTransaction } from './applications.js';
import { readMatchEvidence } from './match-evidence.js';
import { LIFECYCLE_SQL, lifecycleApi } from './source-lifecycle.js';
import { matchingRepresentatives, selectRepresentative } from './representative.js';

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
    status          TEXT NOT NULL DEFAULT 'new',  -- new | ok | error | unsupported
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

/** Add new versions at the end. Additive only: see server/db/migrations.js. */
export const MIGRATIONS = [
  { version: 1, name: 'baseline', sql: BASELINE },
  { version: 2, name: 'decisions', sql: DECISIONS },
  { version: 3, name: 'applications', sql: APPLICATIONS_SQL },
  { version: 4, name: 'match evidence', sql: 'ALTER TABLE match_results ADD COLUMN credited_skills TEXT;' },
  { version: 5, name: 'ordered source observations', sql: LIFECYCLE_SQL },
  { version: 6, name: 'decision request receipts', sql: `CREATE TABLE action_requests (
    request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
    action_id INTEGER NOT NULL REFERENCES user_actions(id), at TEXT NOT NULL);` },
];

export function openStore(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // busy_timeout: a second process opening the store during a migration waits instead of failing.
  db.exec('PRAGMA busy_timeout = 10000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const schema = migrate(db, MIGRATIONS);
  const now = () => new Date().toISOString();
  const applications = applicationsApi(db, now);
  const { beginBoardAttempt, commitBoardAttempt, syncBoardJobs } = lifecycleApi(db, now, upsertBoard, syncBoardRejections);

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
        -- An ATS that gained an adapter since the board was first seen becomes fetchable.
        status = CASE WHEN excluded.supported = 1 AND status = 'unsupported' THEN 'new' ELSE status END
    `).run(employerId, b.ats, b.boardKey ?? '', b.url ?? null, b.supported ? 1 : 0, b.discoveredVia, b.supported ? 'new' : 'unsupported');
    return db.prepare('SELECT * FROM employer_boards WHERE employer_id = ? AND ats = ? AND board_key = ?').get(employerId, b.ats, b.boardKey ?? '');
  }

  function boardsFor(employerId) {
    return db.prepare('SELECT * FROM employer_boards WHERE employer_id = ? ORDER BY supported DESC, id').all(employerId);
  }

  function markBoard(boardId, { status, error = null, jobCount = null }) {
    return commitBoardAttempt(beginBoardAttempt(boardId), { status, error, total: jobCount });
  }

  /** ISO time of the most recent careers discovery for this employer, or null. */
  function lastDiscoveryAt(employerId) {
    return db.prepare('SELECT MAX(created_at) AS t FROM discovery_attempts WHERE employer_id = ?').get(employerId)?.t ?? null;
  }

  function recordDiscovery(employerId, runId, result) {
    db.prepare('INSERT INTO discovery_attempts (employer_id, run_id, status, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(
      employerId, runId, result.status, JSON.stringify({ visited: result.visited, boards: result.boards }), now()
    );
  }

  /** Open detailed candidates, using the same representative identity as the matching run. */
  function openJobs({ locClasses = ['dfw', 'remote_us'], maxAgeDays = 45, asOf = now(), allCopies = false } = {}) {
    if (!locClasses.length) return [];
    const placeholders = locClasses.map(() => '?').join(',');
    const cutoff = new Date(Date.parse(asOf) - maxAgeDays * 86400000).toISOString();
    const jobs = db.prepare(`
      SELECT j.*, e.slug AS employer_slug FROM sourced_jobs j
      LEFT JOIN employers e ON e.id = j.employer_id
      WHERE j.closed_at IS NULL AND j.loc_class IN (${placeholders}) AND (j.posted_at IS NULL OR j.posted_at >= ?)
      ORDER BY j.posted_at DESC
    `).all(...locClasses, cutoff);
    return allCopies ? jobs : matchingRepresentatives(jobs, { now: asOf });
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
      SELECT e.event, e.at, e.attempt_id, j.ats, j.external_id FROM job_events e JOIN sourced_jobs j ON j.id = e.job_id
      WHERE j.dedupe_key = ? ORDER BY e.at, e.rowid
    `).all(dedupeKey);
    const since = new Date(Date.parse(asOf) - days * 86400000).toISOString();
    const reposts = events.filter((e) => e.attempt_id && (e.event === 'reopened' || e.event === 'reposted') && e.at >= since).length;
    return { events, reposts };
  }

  /** postingHistory for many keys at once (one query), as a Map key -> { events, reposts }. */
  function postingHistoryMany(keys, { days = 90, asOf = now() } = {}) {
    const out = new Map(keys.map((k) => [k, { events: [], reposts: 0 }]));
    if (!keys.length) return out;
    const since = new Date(Date.parse(asOf) - days * 86400000).toISOString();
    const rows = db.prepare(`
      SELECT j.dedupe_key, e.event, e.at, e.attempt_id FROM job_events e JOIN sourced_jobs j ON j.id = e.job_id
      WHERE j.dedupe_key IN (SELECT value FROM json_each(?)) ORDER BY e.at, e.rowid
    `).all(JSON.stringify(keys));
    for (const r of rows) {
      const h = out.get(r.dedupe_key);
      h.events.push({ event: r.event, at: r.at, attempt_id: r.attempt_id });
      if (r.attempt_id && (r.event === 'reopened' || r.event === 'reposted') && r.at >= since) h.reposts += 1;
    }
    return out;
  }

  /**
   * Store one matching run: replaces any rows for the same run date and drops runs older than
   * keepDays, in one transaction. `rows` come from server/matching/run.js.
   */
  function saveMatchRun(runDate, rows, { keepDays = 90, at = now(), context = null } = {}) {
    const ins = db.prepare(`
      INSERT INTO match_results (run_date, dedupe_key, job_id, engine_version, status, score, confidence, reason_group,
        reasons, rejected_by, shown_because, watch_out, credited_skills, created_at, source_revision, run_context)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const cutoff = new Date(Date.parse(`${runDate}T00:00:00Z`) - keepDays * 86400000).toISOString().slice(0, 10);
    db.exec('BEGIN IMMEDIATE');
    try {
      const latest = db.prepare('SELECT MAX(created_at) AS at FROM match_results WHERE run_date = ?').get(runDate).at;
      if (latest && Date.parse(latest) > Date.parse(at)) {
        db.exec('COMMIT');
        return { saved: 0, pruned: 0, skipped: true };
      }
      db.prepare('DELETE FROM match_results WHERE run_date = ?').run(runDate);
      for (const r of rows) {
        ins.run(runDate, r.dedupeKey, r.jobId, r.engineVersion, r.status, r.score, r.confidence, r.reasonGroup ?? null,
          JSON.stringify(r.reasons), JSON.stringify(r.rejectedBy), JSON.stringify(r.shownBecause), JSON.stringify(r.watchOut),
          Array.isArray(r.creditedSkills) ? JSON.stringify(r.creditedSkills) : null, at,
          r.sourceRevision ?? db.prepare('SELECT content_revision FROM sourced_jobs WHERE id = ?').get(r.jobId)?.content_revision ?? null,
          context ? JSON.stringify(context) : null);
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
    const copies = db.prepare(`
      SELECT m.*, j.id AS presented_job_id, j.content_revision, j.source_fit_ready, j.removal_attempt_id,
        j.last_seen_at, j.title, j.company, j.location, j.loc_class, j.url, j.posted_at, j.first_seen_at, j.description, j.is_remote, j.closed_at
      FROM match_results m
      JOIN sourced_jobs j ON j.dedupe_key = m.dedupe_key AND (j.closed_at IS NULL OR j.id = m.job_id)
      WHERE m.run_date = ? ORDER BY CASE m.status WHEN 'shown' THEN 0 ELSE 1 END, m.score DESC, j.posted_at DESC
    `).all(runDate);
    const groups = new Map();
    for (const copy of copies) {
      if (!groups.has(copy.dedupe_key)) groups.set(copy.dedupe_key, []);
      groups.get(copy.dedupe_key).push(copy);
    }
    return [...groups.values()].map((rows) => rows.find((row) => row.presented_job_id === row.job_id && row.source_revision === row.content_revision && row.source_fit_ready !== 0 && !row.closed_at) || selectRepresentative(rows)).map((r) => ({
      ...r,
      reasons: JSON.parse(r.reasons), rejected_by: JSON.parse(r.rejected_by),
      ...readMatchEvidence(r),
      fitNeedsRecheck: r.presented_job_id !== r.job_id || r.content_revision !== r.source_revision || r.source_fit_ready === 0 || Boolean(r.closed_at),
    }));
  }

  /** Record what the person did with a job. Throws on an unknown action. */
  function actionRequest(requestId) {
    return db.prepare('SELECT * FROM action_requests WHERE request_id = ?').get(requestId) || null;
  }
  function recordAction({ dedupeKey, jobId = null, action, reason = null, note = null, engineVersion = null, score = null, at = now(), requestId = null, requestFingerprint = null, expectedActionId, appliedAt = null, expectedSourceRevision, requireOpen = false }) {
    if (!ACTIONS.includes(action)) throw new Error(`unknown action "${action}" (known: ${ACTIONS.join(', ')})`);
    if (!dedupeKey) throw new Error('recordAction needs a dedupeKey');
    // The decision and the application it opens (or the Undo that closes it) land together.
    return inTransaction(db, () => {
      const conflict = (message) => { throw Object.assign(new Error(message), { status: 409 }); };
      const receipt = requestId ? actionRequest(requestId) : null;
      if (receipt) {
        if (receipt.fingerprint !== requestFingerprint) conflict('This request ID was already used for a different decision.');
        return receipt.action_id;
      }
      if (expectedSourceRevision !== undefined || requireOpen) {
        const source = db.prepare('SELECT dedupe_key, content_revision, closed_at FROM sourced_jobs WHERE id = ?').get(jobId);
        if (!source || source.dedupe_key !== dedupeKey || (expectedSourceRevision !== undefined && source.content_revision !== expectedSourceRevision) || (requireOpen && source.closed_at)) conflict('The listing changed while the decision was being saved. Reload before deciding.');
      }
      const previous = db.prepare('SELECT * FROM user_actions WHERE dedupe_key = ? ORDER BY id DESC LIMIT 1').get(dedupeKey);
      if (expectedActionId !== undefined && (previous?.id ?? null) !== expectedActionId) conflict('This decision changed in another tab. Reload before trying again.');
      if (previous && previous.action === action && (previous.reason ?? null) === reason && (previous.note ?? null) === note) {
        if (requestId) db.prepare('INSERT INTO action_requests VALUES (?, ?, ?, ?)').run(requestId, requestFingerprint, previous.id, at);
        return previous.id;
      }
      const r = db.prepare(`
        INSERT INTO user_actions (dedupe_key, job_id, action, reason, note, engine_version, score, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(dedupeKey, jobId, action, reason, note, engineVersion, score, at);
      const id = Number(r.lastInsertRowid);
      if (action === 'applied') applications.start({ dedupeKey, jobId, actionId: id, appliedAt, at });
      else applications.undoDecision({ dedupeKey, at });
      if (requestId) db.prepare('INSERT INTO action_requests VALUES (?, ?, ?, ?)').run(requestId, requestFingerprint, id, at);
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
    return inTransaction(db, () => {
      for (const r of rejections) up.run(employerId, ats, boardKey, r.externalId, r.title, r.location, r.url, r.reason, r.nearMiss ? 1 : 0, seenAt, seenAt);
      const expired = db.prepare('DELETE FROM rejections WHERE ats = ? AND board_key = ? AND near_miss = 0 AND last_seen_at < ?').run(ats, boardKey, cutoff);
      return { stored: rejections.length, expired: Number(expired.changes) };
    });
  }

  function startRun(runId) {
    db.prepare('INSERT INTO sourcing_runs (run_id, started_at) VALUES (?, ?)').run(runId, now());
  }

  function finishRun(runId, stats) {
    db.prepare('UPDATE sourcing_runs SET finished_at = ?, stats = ? WHERE run_id = ?').run(now(), JSON.stringify(stats), runId);
  }

  return { db, schema, upsertEmployer, upsertBoard, boardsFor, markBoard, recordDiscovery, lastDiscoveryAt, beginBoardAttempt, commitBoardAttempt, syncBoardJobs, syncBoardRejections, postingHistory, postingHistoryMany, openJobs, jobsByDedupeKeys, saveMatchRun, latestRunDate, matchResults, recordAction, actionRequest, latestActions, actionHistory, applications, startRun, finishRun, close: () => db.close() };
}
