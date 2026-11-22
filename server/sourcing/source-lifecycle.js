import { inTransaction } from './applications.js';

// Older releases may read the migrated database. Their unordered crawlers cannot alter its
// source sightings or closures, including between the migration and the first new scan.
function writerFence(name, operation, row) {
  return `CREATE TRIGGER ${name} BEFORE ${operation} ON sourced_jobs
    WHEN NOT EXISTS (SELECT 1 FROM employer_boards b JOIN board_attempts a ON a.board_id=b.id
      WHERE b.employer_id=${row}.employer_id AND b.ats=${row}.ats AND b.board_key=${row}.board_key AND a.status='writing')
    BEGIN SELECT RAISE(ABORT, 'source board requires an ordered crawl attempt'); END;`;
}

const material = ['company', 'title', 'role_family', 'seniority', 'location', 'loc_class',
  'is_remote', 'url', 'posted_at', 'description', 'department', 'employment_type', 'source_fit_ready'];

export const LIFECYCLE_SQL = `
  CREATE TABLE board_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL REFERENCES employer_boards(id),
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    coverage TEXT NOT NULL DEFAULT 'unknown',
    error TEXT,
    job_count INTEGER
  );
  CREATE INDEX idx_board_attempts_board_status ON board_attempts(board_id,status);
  ALTER TABLE employer_boards ADD COLUMN last_attempt_id INTEGER REFERENCES board_attempts(id);
  ALTER TABLE employer_boards ADD COLUMN last_coverage TEXT NOT NULL DEFAULT 'unknown';
  ALTER TABLE sourced_jobs ADD COLUMN removal_attempt_id INTEGER REFERENCES board_attempts(id);
  ALTER TABLE sourced_jobs ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE sourced_jobs ADD COLUMN source_fit_ready INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE sourced_jobs ADD COLUMN content_observed_at TEXT;
  ALTER TABLE job_events ADD COLUMN attempt_id INTEGER REFERENCES board_attempts(id);
  ALTER TABLE match_results ADD COLUMN source_revision INTEGER;
  ALTER TABLE match_results ADD COLUMN run_context TEXT;
  CREATE TRIGGER source_content_revision AFTER UPDATE OF ${material.join(',')} ON sourced_jobs
    WHEN ${material.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(' OR ')}
    BEGIN UPDATE sourced_jobs SET content_revision=OLD.content_revision+1 WHERE id=NEW.id; END;
  ${writerFence('source_ordered_insert', 'INSERT', 'NEW')}
  ${writerFence('source_ordered_update', 'UPDATE OF last_seen_at,closed_at,dedupe_key', 'OLD')}
  CREATE TRIGGER source_ordered_board_check BEFORE UPDATE OF last_checked_at,last_error,last_job_count ON employer_boards
    WHEN NEW.last_attempt_id IS OLD.last_attempt_id
    BEGIN SELECT RAISE(ABORT, 'board check requires an ordered crawl attempt'); END;
`;

const zero = () => ({ inserted: 0, updated: 0, closed: 0 });

function validateInventory(result) {
  const ids = result.observedIds;
  if (!Array.isArray(ids) || ids.some((id) => !(typeof id === 'string' && id.trim() || Number.isSafeInteger(id)))) {
    throw new Error('complete inventory needs valid observed source IDs');
  }
  const keys = new Set(ids.map(String));
  if (keys.size !== ids.length || result.total != null && result.total !== keys.size) {
    throw new Error('complete inventory needs unique IDs and a matching total');
  }
  for (const item of [...(result.jobs || []), ...(result.rejections || []), ...(result.observedStubs || [])]) {
    if (!keys.has(String(item.externalId))) throw new Error('complete inventory omitted an observed source ID');
  }
}

export function lifecycleApi(db, now, upsertBoard, syncBoardRejections) {
  function beginBoardAttempt(boardId, startedAt = now()) {
    return Number(db.prepare('INSERT INTO board_attempts(board_id,started_at) VALUES (?,?)').run(boardId, startedAt).lastInsertRowid);
  }

  function applyObservations(board, attemptId, result, seenAt, coverage) {
    const { jobs = [], rejections = [] } = result;
    const ids = new Set([...(result.observedIds || []), ...jobs.map((j) => j.externalId), ...rejections.map((r) => r.externalId)]
      .filter((id) => id !== null && id !== undefined && String(id).trim()).map(String));
    const [employerId, ats, key] = [board.employer_id, board.ats, board.board_key];
    const summary = zero();
    const find = db.prepare('SELECT * FROM sourced_jobs WHERE ats=? AND board_key=? AND external_id=?');
    const event = db.prepare('INSERT INTO job_events(job_id,event,at,attempt_id) VALUES (?,?,?,?)');
    const insert = db.prepare(`INSERT INTO sourced_jobs (employer_id,ats,board_key,external_id,dedupe_key,
      company,title,role_family,seniority,location,loc_class,is_remote,url,posted_at,description,department,employment_type,
      source_fit_ready,content_observed_at,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const update = db.prepare(`UPDATE sourced_jobs SET company=?,title=?,role_family=?,seniority=?,location=?,loc_class=?,
      is_remote=?,url=?,posted_at=COALESCE(?,posted_at),description=?,department=?,employment_type=?,source_fit_ready=?,content_observed_at=COALESCE(?,content_observed_at),
      last_seen_at=?,closed_at=NULL,removal_attempt_id=NULL WHERE id=?`);
    const possibleRepost = db.prepare(`SELECT 1 FROM sourced_jobs old WHERE old.employer_id=? AND old.ats=? AND old.board_key=?
      AND old.dedupe_key=? AND old.removal_attempt_id IS NOT NULL AND old.closed_at < ?
      AND NOT EXISTS (SELECT 1 FROM sourced_jobs live WHERE live.dedupe_key=old.dedupe_key AND live.closed_at IS NULL) LIMIT 1`);
    const detailed = new Set();
    function recordReturn(row) {
      if (row.closed_at) event.run(row.id, row.removal_attempt_id ? 'reopened' : 'observed', seenAt, attemptId);
    }
    for (const job of jobs) {
      if (job.ats !== ats || job.boardKey !== key) throw new Error('listing does not belong to the checked source board');
      const id = String(job.externalId);
      if (detailed.has(id)) continue;
      detailed.add(id);
      const row = find.get(ats, key, id);
      if (row && row.employer_id !== employerId) continue;
      // A source ID keeps its actionable group. A title/location edit must preserve bookmarks
      // and application links even if today's deduplication of that edited title would differ.
      const ready = job.sourceFitReady !== false;
      const description = ready ? job.description : row?.description || job.description;
      const fields = [job.company, job.title, job.roleFamily, job.seniority, job.location, job.locClass, job.isRemote ? 1 : 0,
        job.url, job.postedAt, description, job.department, job.employmentType, ready ? 1 : 0, ready && job.description ? seenAt : null];
      if (row) {
        update.run(...fields, seenAt, row.id);
        recordReturn(row);
        summary.updated++;
      } else {
        const repost = possibleRepost.get(employerId, ats, key, job.dedupeKey, seenAt);
        const storedId = insert.run(employerId, ats, key, id, job.dedupeKey, ...fields, seenAt, seenAt).lastInsertRowid;
        event.run(storedId, repost ? 'reposted' : 'opened', seenAt, attemptId);
        summary.inserted++;
      }
    }
    // A list-only sighting does not date the stored description. An unchanged bare ID keeps
    // its previously dated evidence. A changed stub, rejected title or return from a closure
    // invalidates the previous assessment until detail is read.
    const rejectById = new Map(rejections.map((r) => [String(r.externalId), r]));
    const stubs = new Map((result.observedStubs || []).map((s) => [String(s.externalId), s]));
    const observeStub = db.prepare(`UPDATE sourced_jobs SET title=COALESCE(?,title), location=COALESCE(?,location),
      url=COALESCE(?,url), role_family=CASE WHEN ? THEN NULL ELSE role_family END, source_fit_ready=?,
      closed_at=NULL,removal_attempt_id=NULL,last_seen_at=? WHERE id=?`);
    for (const id of ids) {
      if (detailed.has(id)) continue;
      const row = find.get(ats, key, id);
      if (!row || row.employer_id !== employerId) continue;
      const rejection = rejectById.get(id);
      const stub = rejection || stubs.get(id);
      const changed = ['title','location','url'].some((field) => stub?.[field] && stub[field] !== row[field]);
      const ready = rejection || changed || row.closed_at ? 0 : row.source_fit_ready;
      observeStub.run(stub?.title || null, stub?.location || null, stub?.url || null, rejection ? 1 : 0, ready, seenAt, row.id);
      recordReturn(row);
      summary.updated++;
    }
    if (coverage === 'complete') {
      const absent = db.prepare(`SELECT id,closed_at FROM sourced_jobs WHERE employer_id=? AND ats=? AND board_key=?
        AND removal_attempt_id IS NULL AND external_id NOT IN (SELECT value FROM json_each(?))`)
        .all(employerId, ats, key, JSON.stringify([...ids]));
      const close = db.prepare('UPDATE sourced_jobs SET closed_at=?,removal_attempt_id=? WHERE id=?');
      for (const row of absent) {
        close.run(seenAt, attemptId, row.id);
        event.run(row.id, 'closed', seenAt, attemptId);
        if (!row.closed_at) summary.closed++;
      }
    }
    syncBoardRejections(employerId, ats, key, rejections, seenAt);
    return summary;
  }

  function commitBoardAttempt(attemptId, result = {}) {
    const { status = 'ok', coverage = 'unknown', seenAt = now(), error = null, total = null } = result;
    if (!['complete','partial','unknown'].includes(coverage)) throw new Error('invalid inventory coverage');
    if (!['ok','error','empty','deferred'].includes(status)) throw new Error('invalid board status');
    if (status === 'ok' && coverage === 'complete') validateInventory(result);
    return inTransaction(db, () => {
      const board = db.prepare(`SELECT b.*,a.status AS attempt_status FROM board_attempts a JOIN employer_boards b ON b.id=a.board_id WHERE a.id=?`).get(attemptId);
      if (!board) throw new Error('unknown board attempt');
      if (board.attempt_status !== 'pending') return { ...zero(), ignored: true };
      if (board.last_attempt_id > attemptId) {
        db.prepare("UPDATE board_attempts SET status='superseded',finished_at=? WHERE id=?").run(seenAt, attemptId);
        return { ...zero(), ignored: true };
      }
      // A budget deferral made no request. Record it on the attempt, not the board's last
      // checked clock or the precedence of an actual in-flight fetch.
      if (status === 'deferred') {
        db.prepare("UPDATE board_attempts SET status='deferred',finished_at=? WHERE id=?").run(seenAt, attemptId);
        return zero();
      }
      db.prepare("UPDATE board_attempts SET status='writing' WHERE id=?").run(attemptId);
      const authority = status === 'ok' ? coverage : 'unknown';
      const summary = status === 'ok' ? applyObservations(board, attemptId, result, seenAt, authority) : zero();
      db.prepare(`UPDATE employer_boards SET last_attempt_id=?,last_coverage=?,status=?,last_error=?,last_job_count=?,last_checked_at=? WHERE id=?`)
        .run(attemptId, authority, status, error, total, seenAt, board.id);
      db.prepare(`UPDATE board_attempts SET status=?,coverage=?,error=?,job_count=?,finished_at=? WHERE id=?`)
        .run(status, authority, error, total, seenAt, attemptId);
      return summary;
    });
  }

  // Offline callers supplying an array establish positive sightings. Absence needs an
  // explicitly complete inventory. Pipeline callers reserve their attempt before network I/O.
  function syncBoardJobs(employerId, ats, boardKey, jobs, seenAt = now(), { coverage = 'unknown' } = {}) {
    const board = db.prepare('SELECT id FROM employer_boards WHERE employer_id=? AND ats=? AND board_key=?').get(employerId, ats, boardKey)
      || upsertBoard(employerId, { ats, boardKey, supported: true, discoveredVia: 'direct' });
    const attemptId = beginBoardAttempt(board.id, seenAt);
    return commitBoardAttempt(attemptId, { status: 'ok', coverage, observedIds: jobs.map((j) => j.externalId), jobs, seenAt, total: jobs.length });
  }

  return { beginBoardAttempt, commitBoardAttempt, syncBoardJobs };
}
