// SQLite store for sourced employers, their ATS boards, jobs and run history.
// Kept in its own database file (data/sourcing.db) so it cannot disturb copilot.db.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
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

export function openStore(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const now = () => new Date().toISOString();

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
    db.prepare('UPDATE employer_boards SET status = ?, last_error = ?, last_job_count = ?, last_checked_at = ? WHERE id = ?').run(status, error, jobCount, now(), boardId);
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

  /**
   * Upsert the jobs from one successful board fetch and close jobs on that board that
   * were not seen this time. Returns { inserted, updated, closed }.
   */
  function syncBoardJobs(employerId, ats, boardKey, jobs, seenAt = now()) {
    let inserted = 0;
    let updated = 0;
    const find = db.prepare('SELECT id FROM sourced_jobs WHERE ats = ? AND board_key = ? AND external_id = ?');
    const ins = db.prepare(`
      INSERT INTO sourced_jobs (employer_id, ats, board_key, external_id, company, title, role_family, seniority, location, loc_class,
        is_remote, url, posted_at, description, department, employment_type, dedupe_key, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upd = db.prepare(`
      UPDATE sourced_jobs SET company = ?, title = ?, role_family = ?, seniority = ?, location = ?, loc_class = ?, is_remote = ?,
        url = ?, posted_at = COALESCE(?, posted_at), description = ?, department = ?, employment_type = ?, dedupe_key = ?,
        last_seen_at = ?, closed_at = NULL
      WHERE id = ?
    `);
    db.exec('BEGIN');
    try {
      for (const j of jobs) {
        const row = find.get(ats, boardKey, j.externalId);
        const common = [j.company, j.title, j.roleFamily, j.seniority, j.location, j.locClass, j.isRemote ? 1 : 0, j.url, j.postedAt, j.description, j.department, j.employmentType, j.dedupeKey];
        if (row) {
          upd.run(...common, seenAt, row.id);
          updated++;
        } else {
          ins.run(employerId, ats, boardKey, j.externalId, ...common, seenAt, seenAt);
          inserted++;
        }
      }
      const closed = db.prepare('UPDATE sourced_jobs SET closed_at = ? WHERE ats = ? AND board_key = ? AND closed_at IS NULL AND last_seen_at < ?').run(seenAt, ats, boardKey, seenAt);
      db.exec('COMMIT');
      return { inserted, updated, closed: Number(closed.changes) };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Open, eligible jobs, one row per dedupe key (the earliest-seen copy wins). */
  function openJobs({ locClasses = ['dfw', 'remote_us'], maxAgeDays = 45 } = {}) {
    const placeholders = locClasses.map(() => '?').join(',');
    const cutoff = new Date(Date.now() - maxAgeDays * 86400000).toISOString();
    return db.prepare(`
      SELECT j.*, e.slug AS employer_slug FROM sourced_jobs j
      LEFT JOIN employers e ON e.id = j.employer_id
      WHERE j.closed_at IS NULL AND j.loc_class IN (${placeholders}) AND (j.posted_at IS NULL OR j.posted_at >= ?)
        AND j.id = (SELECT MIN(id) FROM sourced_jobs d WHERE d.dedupe_key = j.dedupe_key AND d.closed_at IS NULL)
      ORDER BY j.posted_at DESC
    `).all(...locClasses, cutoff);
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

  return { db, upsertEmployer, upsertBoard, boardsFor, markBoard, recordDiscovery, lastDiscoveryAt, syncBoardJobs, syncBoardRejections, openJobs, startRun, finishRun, close: () => db.close() };
}
