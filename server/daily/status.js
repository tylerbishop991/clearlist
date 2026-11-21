// How fresh the data behind the daily page is: the last sourcing run, the last matching run and
// the last update (scripts/update.ps1). Any of them may be missing; the page says so.
import fs from 'node:fs';
import path from 'node:path';

export const STALE_HOURS = 26;

function newestFile(dir, re) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n));
  if (!files.length) return null;
  return files.map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t)[0];
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

/**
 * @param {{ dir: string, store?: object, now?: string }} opts
 * @returns {{ lastRunAt: string|null, lastMatchAt: string|null, stale: boolean, hoursSince: number|null, update: object|null, problems: string[] }}
 */
export function runStatus({ dir, store = null, now = new Date().toISOString() }) {
  const run = newestFile(path.join(dir, 'logs'), /^sourcing-run-.*\.json$/);
  const lastRunAt = run ? new Date(run.t).toISOString() : null;
  const lastMatchAt = store ? store.db.prepare('SELECT MAX(created_at) t FROM match_results').get().t ?? null : null;
  const update = readJson(path.join(dir, 'update-status.json'));
  // Fresh means jobs were matched recently; a sourcing run alone does not refresh the page.
  const latest = [lastRunAt, lastMatchAt].filter(Boolean).sort().at(-1) || null;
  const hoursSince = latest ? (Date.parse(now) - Date.parse(latest)) / 3600000 : null;
  const stale = hoursSince === null || hoursSince > STALE_HOURS;
  const problems = [];
  if (hoursSince === null) problems.push('No run has finished yet.');
  else if (stale) problems.push(`The last run finished ${Math.round(hoursSince)} hours ago. Check that the daily task ran.`);
  if (update?.result === 'failed') problems.push(`The last update failed at "${update.failedStep}": ${update.error}. Still on ${update.current || 'the previous version'}.`);
  if (update?.deferredSince && (Date.parse(now) - Date.parse(update.deferredSince)) > 3 * 86400000) {
    problems.push('Updates have been deferred for more than 3 days because Clearlist was running at update time.');
  }
  return { lastRunAt, lastMatchAt, stale, hoursSince, update, problems };
}
