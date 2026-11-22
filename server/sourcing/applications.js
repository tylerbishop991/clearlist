// Applications: what happened after you applied. One open application per job (dedupe key) at a
// time; every change is an event, so the history is never rewritten. Closing is how an application
// ends (including an Undo of the decision that opened it): nothing is deleted.

export const STAGES = ['applied', 'screen', 'interview', 'offer', 'closed'];
export const OUTCOMES = ['rejected', 'no_response', 'withdrew', 'declined', 'accepted', 'undone'];
export const SOURCES = ['clearlist', 'resume_copilot', 'manual'];
const NOTE_MAX = 2000;

/** Migration 3. New tables only; the partial unique index keeps one open application per job. */
export const APPLICATIONS_SQL = `
  CREATE TABLE IF NOT EXISTS applications (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    dedupe_key    TEXT NOT NULL,
    job_id        INTEGER REFERENCES sourced_jobs(id),
    action_id     INTEGER REFERENCES user_actions(id),   -- the Applied decision that opened it, if any
    stage         TEXT NOT NULL,                         -- applied | screen | interview | offer | closed
    outcome       TEXT,                                  -- set when closed: rejected | no_response | withdrew | declined | accepted | undone
    applied_at    TEXT NOT NULL,
    follow_up_on  TEXT,                                  -- a local date, YYYY-MM-DD
    source        TEXT NOT NULL DEFAULT 'clearlist',     -- clearlist | resume_copilot | manual
    external_ref  TEXT,                                  -- the source's own id, for imports
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_applications_open ON applications (dedupe_key) WHERE stage <> 'closed';
  CREATE UNIQUE INDEX IF NOT EXISTS ux_applications_import ON applications (source, external_ref) WHERE external_ref IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_applications_key ON applications (dedupe_key, id);

  CREATE TABLE IF NOT EXISTS application_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id  INTEGER NOT NULL REFERENCES applications(id),
    kind            TEXT NOT NULL,     -- created | stage | follow_up | note
    from_stage      TEXT,
    to_stage        TEXT,
    detail          TEXT,              -- the note, the follow-up date, or the outcome
    at              TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_application_events_app ON application_events (application_id, id);
`;

const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Run fn in a transaction, or inside the caller's if one is open (the caller then owns commit). */
export function inTransaction(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function applicationsApi(db, now = () => new Date().toISOString()) {
  const event = (applicationId, kind, { from = null, to = null, detail = null, at }) =>
    db.prepare('INSERT INTO application_events (application_id, kind, from_stage, to_stage, detail, at) VALUES (?, ?, ?, ?, ?, ?)').run(applicationId, kind, from, to, detail, at);
  const row = (id) => db.prepare('SELECT * FROM applications WHERE id = ?').get(id) || null;
  const mustGet = (id) => {
    const r = row(Number(id));
    if (!r) throw new Error(`no application ${id}`);
    return r;
  };

  /** The open application for a job, or null. */
  function openFor(dedupeKey) {
    return db.prepare("SELECT * FROM applications WHERE dedupe_key = ? AND stage <> 'closed'").get(dedupeKey) || null;
  }

  /**
   * Open an application for a job, or return the one already open (idempotent: a repeated
   * Applied, or a re-run import, never makes a second). Returns { id, created }.
   */
  function start({ dedupeKey, jobId = null, actionId = null, appliedAt = null, source = 'clearlist', externalRef = null, at = now() }) {
    if (!dedupeKey) throw new Error('an application needs a dedupeKey');
    if (!SOURCES.includes(source)) throw new Error(`unknown source "${source}"`);
    return inTransaction(db, () => {
      if (externalRef != null) {
        const imported = db.prepare('SELECT id FROM applications WHERE source = ? AND external_ref = ?').get(source, String(externalRef));
        if (imported) return { id: imported.id, created: false };
      }
      const open = openFor(dedupeKey);
      if (open) return { id: open.id, created: false };
      const r = db.prepare(`INSERT INTO applications (dedupe_key, job_id, action_id, stage, applied_at, source, external_ref, created_at, updated_at)
        VALUES (?, ?, ?, 'applied', ?, ?, ?, ?, ?)`).run(dedupeKey, jobId, actionId, appliedAt || at, source, externalRef == null ? null : String(externalRef), at, at);
      const id = Number(r.lastInsertRowid);
      event(id, 'created', { to: 'applied', detail: source, at });
      return { id, created: true };
    });
  }

  /**
   * A later decision replaced Applied (Undo, or a different choice). Close the application that
   * decision opened, but only while nothing has happened to it yet: once you have moved its stage,
   * set a follow-up or written a note, it is yours and a Today decision no longer touches it.
   */
  function undoDecision({ dedupeKey, at = now() }) {
    return inTransaction(db, () => {
      const open = openFor(dedupeKey);
      if (!open || open.action_id == null || open.stage !== 'applied') return false;
      const events = db.prepare('SELECT COUNT(*) AS n FROM application_events WHERE application_id = ?').get(open.id).n;
      if (events > 1) return false;
      db.prepare("UPDATE applications SET stage = 'closed', outcome = 'undone', updated_at = ? WHERE id = ?").run(at, open.id);
      event(open.id, 'stage', { from: 'applied', to: 'closed', detail: 'undone', at });
      return true;
    });
  }

  /** Move to a stage. Closing needs an outcome; reopening a closed one needs no other open for the job. */
  function setStage(id, { stage, outcome = null, at = now() }) {
    if (!STAGES.includes(stage)) throw new Error(`unknown stage "${stage}"`);
    if (stage === 'closed' && !OUTCOMES.includes(outcome)) throw new Error(`closing needs an outcome (${OUTCOMES.join(', ')})`);
    if (stage !== 'closed' && outcome != null) throw new Error('only a closed application has an outcome');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      if (cur.stage === stage && (cur.outcome ?? null) === (outcome ?? null)) return row(cur.id);
      if (cur.stage === 'closed' && openFor(cur.dedupe_key)) throw new Error('this job already has an open application');
      db.prepare('UPDATE applications SET stage = ?, outcome = ?, updated_at = ? WHERE id = ?').run(stage, stage === 'closed' ? outcome : null, at, cur.id);
      event(cur.id, 'stage', { from: cur.stage, to: stage, detail: stage === 'closed' ? outcome : null, at });
      return row(cur.id);
    });
  }

  /** Set or clear (null) the follow-up date, a real calendar date YYYY-MM-DD. */
  function setFollowUp(id, date, { at = now() } = {}) {
    if (date !== null && !isDate(date)) throw new Error('a follow-up date is YYYY-MM-DD');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      if ((cur.follow_up_on ?? null) === date) return row(cur.id);
      db.prepare('UPDATE applications SET follow_up_on = ?, updated_at = ? WHERE id = ?').run(date, at, cur.id);
      event(cur.id, 'follow_up', { detail: date, at });
      return row(cur.id);
    });
  }

  /** Append a note (notes are events: never edited or removed). */
  function addNote(id, text, { at = now() } = {}) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('a note needs text');
    const note = text.trim().slice(0, NOTE_MAX);
    return inTransaction(db, () => {
      const cur = mustGet(id);
      db.prepare('UPDATE applications SET updated_at = ? WHERE id = ?').run(at, cur.id);
      event(cur.id, 'note', { detail: note, at });
      return row(cur.id);
    });
  }

  /** One application with its events, oldest first. */
  function get(id) {
    const r = row(Number(id));
    if (!r) return null;
    return { ...r, events: db.prepare('SELECT * FROM application_events WHERE application_id = ? ORDER BY id').all(r.id) };
  }

  /** Every application (newest applied first) with its job's title and company; closed ones last. */
  function list({ includeClosed = true } = {}) {
    return db.prepare(`SELECT a.*, j.title, j.company, j.url, j.location, e.slug AS employer_slug,
        (SELECT detail FROM application_events n WHERE n.application_id = a.id AND n.kind = 'note' ORDER BY n.id DESC LIMIT 1) AS last_note
      FROM applications a
      LEFT JOIN sourced_jobs j ON j.id = COALESCE(a.job_id, (SELECT MIN(id) FROM sourced_jobs s WHERE s.dedupe_key = a.dedupe_key))
      LEFT JOIN employers e ON e.id = j.employer_id
      ${includeClosed ? '' : "WHERE a.stage <> 'closed'"}
      ORDER BY (a.stage = 'closed'), a.applied_at DESC, a.id DESC`).all();
  }

  return { openFor, start, undoDecision, setStage, setFollowUp, addNote, get, list };
}
