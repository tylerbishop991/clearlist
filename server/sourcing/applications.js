// Applications: what happened after you applied. One open application per job (dedupe key) at a
// time. What happens next is a list of free-named steps ("Recruiter screen", "Round 1 · technical")
// and a step may branch from an earlier one (a take-home beside Round 1). Every change is an event,
// so the history is never rewritten. An application ends with an outcome; nothing is deleted.

/** Outcomes you can set. No outcome means you are waiting; 'undone' is set only by Undo on Today. */
export const OUTCOMES = ['offer', 'rejected', 'no_reply'];
const ENDED = ['rejected', 'no_reply', 'undone'];
export const SOURCES = ['clearlist', 'resume_copilot', 'manual'];
const NOTE_MAX = 2000;
const STEP_NAME_MAX = 80;
const STEPS_MAX = 40;
const FOLLOW_UP_TEXT_MAX = 200;
const PERSON_MAX = 120;
// Open: still waiting, or an offer you have not finished with. One per job, enforced by the index.
const OPEN = "(outcome IS NULL OR outcome = 'offer')";
const OPEN_A = "(a.outcome IS NULL OR a.outcome = 'offer')";

/** Migration 3. New tables only; the partial unique index keeps one open application per job. */
export const APPLICATIONS_SQL = `
  CREATE TABLE IF NOT EXISTS applications (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    dedupe_key     TEXT NOT NULL,
    job_id         INTEGER REFERENCES sourced_jobs(id),
    action_id      INTEGER REFERENCES user_actions(id),   -- the Applied decision that opened it, if any
    outcome        TEXT,                                  -- NULL while waiting | offer | rejected | no_reply | undone
    applied_at     TEXT NOT NULL,
    follow_up_on   TEXT,                                  -- a local date, YYYY-MM-DD
    follow_up_note TEXT,                                  -- what the follow-up is for
    recruiter      TEXT,                                  -- who you deal with there (one name on two roles shows as "same recruiter")
    referral       TEXT,                                  -- who referred you, if anyone
    source         TEXT NOT NULL DEFAULT 'clearlist',     -- who opened it: clearlist | resume_copilot | manual
    title          TEXT,                                  -- as the source gave it, for jobs Clearlist never sourced
    company        TEXT,
    url            TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS ux_applications_open ON applications (dedupe_key) WHERE ${OPEN};
  CREATE INDEX IF NOT EXISTS idx_applications_key ON applications (dedupe_key, id);

  -- What happened after applying, in the order you added it. A step with a parent is a branch from
  -- that step (always an earlier step of the same application, so there are no loops).
  CREATE TABLE IF NOT EXISTS application_steps (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id  INTEGER NOT NULL REFERENCES applications(id),
    parent_id       INTEGER REFERENCES application_steps(id),
    name            TEXT NOT NULL,
    on_date         TEXT,              -- YYYY-MM-DD, local; none yet = still being arranged
    on_time         TEXT,              -- HH:MM, local, only with a date
    created_at      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_application_steps_app ON application_steps (application_id, id);

  CREATE TABLE IF NOT EXISTS application_events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id  INTEGER NOT NULL REFERENCES applications(id),
    kind            TEXT NOT NULL,     -- created | linked | step | outcome | follow_up | people | note
    step_id         INTEGER REFERENCES application_steps(id),
    detail          TEXT,              -- the note, the follow-up, the outcome, who changed
    at              TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_application_events_app ON application_events (application_id, id);

  -- Another program's id for an application (an import). One id maps to one application, even
  -- when the import merged into one Clearlist had already opened.
  CREATE TABLE IF NOT EXISTS application_links (
    source          TEXT NOT NULL,
    external_ref    TEXT NOT NULL,
    application_id  INTEGER NOT NULL REFERENCES applications(id),
    at              TEXT NOT NULL,
    PRIMARY KEY (source, external_ref)
  );
`;

/** A mistake in what was asked (as opposed to a fault): the route answers 400 with its message. */
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

export const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Run fn in a transaction, or inside the caller's if one is open (the caller then owns commit). */
export function inTransaction(db, fn) {
  // Inside a caller's transaction, a savepoint undoes only this step if it fails, so a caller that
  // catches the error never commits half of it.
  const nested = db.isTransaction;
  db.exec(nested ? 'SAVEPOINT app_step' : 'BEGIN IMMEDIATE');
  try {
    const out = fn();
    if (out && typeof out.then === 'function') throw new Error('inTransaction needs a synchronous function');
    db.exec(nested ? 'RELEASE app_step' : 'COMMIT');
    return out;
  } catch (err) {
    // SQLite may already have rolled back (disk full, I/O error, RAISE(ROLLBACK)); keep the real error.
    try {
      if (db.isTransaction) db.exec(nested ? 'ROLLBACK TO app_step; RELEASE app_step' : 'ROLLBACK');
    } catch { /* the original error matters more */ }
    throw err;
  }
}

const refOf = (v) => {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === 'string' && v.trim() && v.length <= 200) return v.trim();
  throw bad('an external id is a non-empty string or a whole number');
};
// Trimmed, NUL-free text cut to max characters (never half an emoji), or null when empty.
const textOf = (v, max) => {
  const t = typeof v === 'string' ? v.replace(/\0/g, '').trim() : '';
  return t ? Array.from(t).slice(0, max).join('') : null;
};
// Like textOf, but a value that is not text is refused rather than dropped.
const strictText = (v, max, what) => {
  if (typeof v !== 'string') throw bad(`${what} must be text`);
  return textOf(v, max);
};

export function applicationsApi(db, now = () => new Date().toISOString()) {
  const event = (applicationId, kind, { stepId = null, detail = null, at }) =>
    db.prepare('INSERT INTO application_events (application_id, kind, step_id, detail, at) VALUES (?, ?, ?, ?, ?)').run(applicationId, kind, stepId, detail, at);
  const touch = (id, at) => db.prepare('UPDATE applications SET updated_at = ? WHERE id = ?').run(at, id);
  const row = (id) => db.prepare('SELECT * FROM applications WHERE id = ?').get(id) || null;
  const idOf = (id) => {
    if (!Number.isSafeInteger(id) || id < 1) throw bad(`no application ${String(id).slice(0, 40)}`);
    return id;
  };
  const mustGet = (id) => {
    const r = row(idOf(id));
    if (!r) throw bad(`no application ${id}`);
    // Taken back with Undo on Today: kept for the record, but no longer yours to work on.
    if (r.outcome === 'undone') throw bad('that application was taken back with Undo; apply again to start a new one');
    return r;
  };
  const stepsOf = (id) => db.prepare('SELECT * FROM application_steps WHERE application_id = ? ORDER BY id').all(id);

  /** The open application for a job, or null. */
  function openFor(dedupeKey) {
    return db.prepare(`SELECT * FROM applications WHERE dedupe_key = ? AND ${OPEN}`).get(dedupeKey) || null;
  }

  /**
   * Open an application for a job, or return the one already open (idempotent: a repeated
   * Applied, or a re-run import, never makes a second). Returns { id, created }.
   */
  function start({ dedupeKey, jobId = null, actionId = null, appliedAt = null, source = 'clearlist', externalRef = null, title = null, company = null, url = null, at = now() }) {
    if (typeof dedupeKey !== 'string' || !dedupeKey) throw bad('an application needs a dedupeKey');
    if (!SOURCES.includes(source)) throw bad(`unknown source "${source}"`);
    const ref = externalRef == null ? null : refOf(externalRef);
    let applied = at;
    if (appliedAt != null) {
      if (typeof appliedAt !== 'string' || Number.isNaN(Date.parse(appliedAt))) throw bad('appliedAt is an ISO date and time');
      applied = new Date(appliedAt).toISOString();
    }
    return inTransaction(db, () => {
      if (ref != null) {
        const linked = db.prepare('SELECT application_id FROM application_links WHERE source = ? AND external_ref = ?').get(source, ref);
        if (linked) return { id: linked.application_id, created: false };
      }
      const link = (id) => {
        if (ref == null) return;
        db.prepare('INSERT INTO application_links (source, external_ref, application_id, at) VALUES (?, ?, ?, ?)').run(source, ref, id, at);
        event(id, 'linked', { detail: `${source}:${ref}`, at });
      };
      const open = openFor(dedupeKey);
      if (open) {
        // An import of a job you already applied to here: remember the link (so a re-run finds it,
        // and Undo on Today no longer closes it), but keep the one application.
        link(open.id);
        return { id: open.id, created: false };
      }
      const r = db.prepare(`INSERT INTO applications (dedupe_key, job_id, action_id, applied_at, source, title, company, url, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(dedupeKey, jobId, actionId, applied, source, textOf(title, 300), textOf(company, 200), textOf(url, 2000), at, at);
      const id = Number(r.lastInsertRowid);
      event(id, 'created', { detail: source, at });
      link(id);
      return { id, created: true };
    });
  }

  /**
   * A later decision replaced Applied (Undo, or a different choice). End the application that
   * decision opened, but only while nothing has happened to it yet: once you have added a step,
   * set a follow-up, an outcome or who you deal with, or written a note, it is yours and a Today
   * decision no longer touches it.
   */
  function undoDecision({ dedupeKey, at = now() }) {
    return inTransaction(db, () => {
      const open = openFor(dedupeKey);
      if (!open || open.action_id == null || open.outcome != null) return false;
      // Recording only the résumé sent (Today's "I applied" after a tuned download does) is part
      // of the decision, not later work on the application, so it does not block the undo.
      const events = db.prepare("SELECT COUNT(*) AS n FROM application_events WHERE application_id = ? AND NOT (kind = 'people' AND detail LIKE 'resume: %' AND instr(detail, ' · ') = 0)").get(open.id).n;
      if (events > 1) return false;
      db.prepare("UPDATE applications SET outcome = 'undone', updated_at = ? WHERE id = ?").run(at, open.id);
      event(open.id, 'outcome', { detail: 'undone', at });
      return true;
    });
  }

  /**
   * Add a step: a free name, an optional date (and time), and optionally the earlier step it
   * branches from. Returns the new step.
   */
  function addStep(id, { name, date = null, time = null, parentId = null, at = now() } = {}) {
    const label = strictText(name, STEP_NAME_MAX, 'a step name');
    if (label == null) throw bad('a step needs a name');
    if (date !== null && !isDate(date)) throw bad('a step date is YYYY-MM-DD');
    if (time !== null && !isTime(time)) throw bad('a step time is HH:MM (24-hour)');
    if (time !== null && date === null) throw bad('a step time needs a date');
    if (parentId !== null && (!Number.isSafeInteger(parentId) || parentId < 1)) throw bad('a step branches from a step of the same application');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      const count = db.prepare('SELECT COUNT(*) AS n FROM application_steps WHERE application_id = ?').get(cur.id).n;
      if (count >= STEPS_MAX) throw bad(`an application holds at most ${STEPS_MAX} steps`);
      if (parentId !== null && !db.prepare('SELECT 1 FROM application_steps WHERE id = ? AND application_id = ?').get(parentId, cur.id)) throw bad('a step branches from a step of the same application');
      const r = db.prepare('INSERT INTO application_steps (application_id, parent_id, name, on_date, on_time, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(cur.id, parentId, label, date, time, at);
      const stepId = Number(r.lastInsertRowid);
      touch(cur.id, at);
      event(cur.id, 'step', { stepId, detail: [label, date, time].filter(Boolean).join(' · '), at });
      return db.prepare('SELECT * FROM application_steps WHERE id = ?').get(stepId);
    });
  }

  /**
   * Set the outcome (offer, rejected, no_reply) or clear it (null: waiting again). An ended
   * application comes back only while the job has no other open one.
   */
  function setOutcome(id, outcome, { at = now() } = {}) {
    if (outcome !== null && !OUTCOMES.includes(outcome)) throw bad(`an outcome is one of ${OUTCOMES.join(', ')}, or none`);
    return inTransaction(db, () => {
      const cur = mustGet(id);
      if ((cur.outcome ?? null) === outcome) return row(cur.id);
      const reopens = ENDED.includes(cur.outcome) && !ENDED.includes(outcome);
      if (reopens && openFor(cur.dedupe_key)) throw bad('this job already has an open application');
      db.prepare('UPDATE applications SET outcome = ?, updated_at = ? WHERE id = ?').run(outcome, at, cur.id);
      event(cur.id, 'outcome', { detail: outcome ?? 'waiting', at });
      return row(cur.id);
    });
  }

  /**
   * Set or clear (null) the follow-up date, a real calendar date YYYY-MM-DD, with what it is for.
   * Leave text out to keep the current note; null or blank clears it. Clearing the date clears both.
   */
  function setFollowUp(id, date, { text, done = false, at = now() } = {}) {
    if (date !== null && !isDate(date)) throw bad('a follow-up date is YYYY-MM-DD');
    if (done && date !== null) throw bad('a follow-up marked done has no new date');
    const note = text == null ? null : strictText(text, FOLLOW_UP_TEXT_MAX, 'a follow-up note');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      // Done (from Today) is history worth keeping: it says what was followed up, not just that it went away.
      if (done && cur.follow_up_on == null) throw bad('there is no follow-up to mark done');
      const keep = date === null ? null : text === undefined ? (cur.follow_up_note ?? null) : note;
      if ((cur.follow_up_on ?? null) === date && (cur.follow_up_note ?? null) === keep) return row(cur.id);
      db.prepare('UPDATE applications SET follow_up_on = ?, follow_up_note = ?, updated_at = ? WHERE id = ?').run(date, keep, at, cur.id);
      const was = [cur.follow_up_on, cur.follow_up_note].filter(Boolean).join(' · ');
      event(cur.id, 'follow_up', { detail: done ? `done: ${was}` : date === null ? 'cleared' : [date, keep].filter(Boolean).join(' · '), at });
      return row(cur.id);
    });
  }

  /**
   * The application's details: the recruiter, the referral and the résumé you sent. Leave one out to
   * keep it; null or '' clears it.
   */
  function setPeople(id, { recruiter, referral, resume, at = now() } = {}) {
    const next = [];
    for (const [k, v] of [['recruiter', recruiter], ['referral', referral], ['resume', resume]]) {
      if (v === undefined) continue;
      next.push([k, v === null ? null : strictText(v, PERSON_MAX, k === 'resume' ? 'the résumé sent' : `the ${k}`)]);
    }
    if (!next.length) throw bad('say what to save: a recruiter, a referral or the résumé sent');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      const changed = next.filter(([k, v]) => (cur[k] ?? null) !== v);
      if (!changed.length) return row(cur.id);
      // Column names come from the fixed list above, never from the request.
      for (const [k, v] of changed) db.prepare(`UPDATE applications SET ${k} = ? WHERE id = ?`).run(v, cur.id);
      touch(cur.id, at);
      event(cur.id, 'people', { detail: changed.map(([k, v]) => `${k}: ${v ?? 'none'}`).join(' · '), at });
      return row(cur.id);
    });
  }

  /** Append a note (notes are events: never edited or removed). */
  function addNote(id, text, { at = now() } = {}) {
    const note = typeof text === 'string' ? textOf(text, NOTE_MAX) : null;
    if (note == null) throw bad('a note needs text');
    return inTransaction(db, () => {
      const cur = mustGet(id);
      touch(cur.id, at);
      event(cur.id, 'note', { detail: note, at });
      return row(cur.id);
    });
  }

  /** One application with its steps and events, oldest first. */
  function get(id) {
    const r = Number.isSafeInteger(id) && id > 0 ? row(id) : null;
    if (!r) return null;
    return { ...r, steps: stepsOf(r.id), events: db.prepare('SELECT * FROM application_events WHERE application_id = ? ORDER BY id').all(r.id) };
  }

  /**
   * Every application (open first, newest applied first) with its job's title and company, its
   * latest score, its steps (oldest first) and its notes (newest first). Undone ones are left out:
   * the decision that opened them was taken back.
   */
  function list({ includeClosed = true } = {}) {
    const rows = db.prepare(`SELECT a.*, COALESCE(j.title, a.title) AS title, COALESCE(j.company, a.company) AS company, COALESCE(j.url, a.url) AS url,
        j.id AS sourced_id, j.location, j.closed_at, e.slug AS employer_slug,
        (SELECT o.at FROM application_events o WHERE o.application_id = a.id AND o.kind = 'outcome' ORDER BY o.id DESC LIMIT 1) AS outcome_at,
        (SELECT m.score FROM match_results m WHERE m.dedupe_key = a.dedupe_key ORDER BY m.run_date DESC LIMIT 1) AS score
      FROM applications a
      LEFT JOIN sourced_jobs j ON j.id = COALESCE(
        (SELECT MIN(id) FROM sourced_jobs s WHERE s.dedupe_key = a.dedupe_key AND s.closed_at IS NULL),
        a.job_id,
        (SELECT MIN(id) FROM sourced_jobs s WHERE s.dedupe_key = a.dedupe_key))
      LEFT JOIN employers e ON e.id = j.employer_id
      WHERE a.outcome IS NOT 'undone' ${includeClosed ? '' : `AND ${OPEN_A}`}
      ORDER BY ${OPEN_A} DESC, a.applied_at DESC, a.id DESC`).all();
    if (!rows.length) return rows;
    const ids = JSON.stringify(rows.map((r) => r.id));
    const group = (items) => {
      const m = new Map();
      for (const x of items) { if (!m.has(x.application_id)) m.set(x.application_id, []); m.get(x.application_id).push(x); }
      return m;
    };
    const steps = group(db.prepare('SELECT * FROM application_steps WHERE application_id IN (SELECT value FROM json_each(?)) ORDER BY id').all(ids));
    const notes = group(db.prepare("SELECT application_id, detail AS text, at FROM application_events WHERE kind = 'note' AND application_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC").all(ids));
    return rows.map((r) => ({ ...r, steps: steps.get(r.id) || [], notes: (notes.get(r.id) || []).map(({ text, at }) => ({ text, at })) }));
  }

  return { openFor, start, undoDecision, addStep, setOutcome, setFollowUp, setPeople, addNote, get, list };
}
