// Applications you marked Applied in Resume Copilot, brought into Clearlist. Copilot's database is
// opened read-only and never changed. Each Copilot job id links to one application, so bringing
// them in again adds nothing twice. A Copilot job whose link Clearlist has also sourced joins that
// job (and its open application, if you applied here too); any other gets its own key.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { inTransaction } from './applications.js';

/** Copilot's applied jobs, oldest first, or { rows: [], problem } when the file cannot be read. */
export function copilotApplied(file) {
  if (!file || !fs.existsSync(file)) return { rows: [], problem: 'Resume Copilot\'s database was not found next to your profile.' };
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("SELECT id, created_at, company, title, url FROM jobs WHERE status = 'applied' ORDER BY created_at, id").all();
    return { rows: rows.map((r) => ({ ...r })), problem: null };
  } catch (err) {
    return { rows: [], problem: `Resume Copilot's database could not be read (${String(err.message || err).slice(0, 120)}).` };
  } finally { try { db?.close(); } catch { /* already closed */ } }
}

/** The Copilot ids not yet brought in. */
export function copilotPending(store, rows) {
  const have = new Set(store.db.prepare("SELECT external_ref FROM application_links WHERE source = 'resume_copilot'").all().map((r) => r.external_ref));
  return rows.filter((r) => !have.has(String(r.id)));
}

/** Bring every pending Copilot application in, all or nothing. Returns { added, joined }. */
export function importCopilot(store, rows, { at = new Date().toISOString() } = {}) {
  const pending = copilotPending(store, rows);
  return inTransaction(store.db, () => {
    let added = 0;
    let joined = 0;
    for (const r of pending) {
      const job = r.url ? store.db.prepare('SELECT id, dedupe_key FROM sourced_jobs WHERE url = ? ORDER BY (closed_at IS NULL) DESC, id LIMIT 1').get(r.url) : null;
      const appliedAt = typeof r.created_at === 'string' && !Number.isNaN(Date.parse(r.created_at)) ? r.created_at : null;
      const out = store.applications.start({
        dedupeKey: job ? job.dedupe_key : `resume_copilot:${r.id}`, jobId: job ? job.id : null, source: 'resume_copilot', externalRef: r.id,
        appliedAt, title: r.title, company: r.company, url: r.url, at,
      });
      if (out.created) added += 1; else joined += 1;
    }
    return { added, joined };
  });
}
