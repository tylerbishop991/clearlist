// How fresh the data behind the daily page is: the last sourcing run, the last scheduled matching
// run and the last update (scripts/update.ps1). Any of them may be missing; the page says so.
// Freshness comes from the run logs only (logs/sourcing-run-*.json, logs/match-run-*.json), so a
// re-check started from Settings never hides a stale banner.
import fs from 'node:fs';
import path from 'node:path';
import { localDate } from '../matching/run.js';

export const STALE_HOURS = 26;

function newestFile(dir, re) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n));
  if (!files.length) return null;
  return files.map((f) => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t)[0];
}

export const dayName = (iso) => new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

// Readers' names as people know them.
const READER = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday', oracle_hcm: 'Oracle', sitemap: 'company career sites',
  breezy: 'Breezy', workable: 'Workable', rippling: 'Rippling', adp: 'ADP', eightfold: 'Eightfold', jobvite: 'Jobvite', smartrecruiters: 'SmartRecruiters' };

/**
 * Problems in the finished collection runs (logs/sourcing-run-*.json, newest last): the last run
 * checked boards but found no jobs at all, or a reader that found jobs in each of the two runs
 * before it checked boards this time and found none (a site change usually breaks one reader).
 */
export function collectionProblems(logs, keep = 3) {
  if (!fs.existsSync(logs)) return [];
  const runs = fs.readdirSync(logs).filter((n) => /^sourcing-run-.*\.json$/.test(n))
    .map((n) => ({ n, t: fs.statSync(path.join(logs, n)).mtimeMs })).sort((a, b) => a.t - b.t).slice(-keep)
    .map(({ n }) => readJson(path.join(logs, n))?.totals).filter(Boolean);
  const last = runs.at(-1);
  if (!last) return [];
  const out = [];
  const checked = (last.boards?.ok || 0) + (last.boards?.empty || 0);
  if (checked > 0 && !last.fetched) {
    out.push(`The last job collection checked ${checked} job boards but brought back no jobs at all. Something outside Clearlist (the network, or the job sites) may have blocked it.`);
    return out;
  }
  const before = runs.slice(0, -1);
  if (before.length < 2) return out;
  for (const [ats, now] of Object.entries(last.byAts || {})) {
    if (!(now.boards > 0) || now.fetched > 0) continue;
    const usual = before.map((r) => r.byAts?.[ats]?.fetched || 0);
    if (usual.every((n) => n > 0)) {
      out.push(`No jobs came back from ${READER[ats] || ats} boards in the last collection (${now.boards} checked; usually about ${Math.round(usual.reduce((a, b) => a + b, 0) / usual.length)} jobs). That reader may need fixing.`);
    }
  }
  return out;
}

/**
 * @param {{ dir: string, store?: object, now?: string }} opts
 * @returns {{ lastRunAt: string|null, lastMatchAt: string|null, stale: boolean, hoursSince: number|null, update: object|null, problems: string[] }}
 */
export function runStatus({ dir, now = new Date().toISOString() }) {
  const logs = path.join(dir, 'logs');
  const run = newestFile(logs, /^sourcing-run-.*\.json$/);
  const match = newestFile(logs, /^match-run-.*\.json$/);
  const lastRunAt = run ? new Date(run.t).toISOString() : null;
  const lastMatchAt = match ? new Date(match.t).toISOString() : null;
  const update = readJson(path.join(dir, 'update-status.json'));
  const hours = (iso) => (iso ? (Date.parse(now) - Date.parse(iso)) / 3600000 : null);
  // Both steps must have run recently: fresh jobs that were never matched, or old jobs matched
  // again, are both stale.
  const oldest = [hours(lastRunAt), hours(lastMatchAt)];
  const hoursSince = oldest.includes(null) ? null : Math.max(...oldest);
  const stale = hoursSince === null || hoursSince > STALE_HOURS;
  // Today's collection log (written as it runs) and whether it ended without finishing: a
  // collection started today, after the last finished one, and matching ran after it started. A
  // match run by hand before the morning task does not count (no collection started today).
  const live = newestFile(logs, /^sourcing-\d{4}-\d{2}-\d{2}\.jsonl$/);
  const startedToday = Boolean(live && localDate(new Date(live.t).toISOString()) === localDate(now) && (!run || live.t > run.t + 60000));
  const behind = Boolean(startedToday && lastRunAt && match && match.t >= live.t && localDate(lastRunAt) < localDate(now));
  // A collection is under way: its log was written in the last 10 minutes, after the last finished
  // run, and matching has not run since (it runs right after a collection ends, or stops).
  const collecting = Boolean(live && (Date.parse(now) - live.t) < 10 * 60000 && (!run || live.t > run.t + 60000) && (!match || live.t > match.t));
  const problems = [];
  if (!lastRunAt && !lastMatchAt) problems.push('No run has finished yet.');
  else if (!lastRunAt) problems.push('Jobs have never been collected (no sourcing run found).');
  else if (!lastMatchAt) problems.push('Jobs were collected but never matched (no matching run found).');
  else if (behind) problems.push(`This morning's job collection stopped before it finished, so the jobs here were collected ${dayName(lastRunAt)}. The next run catches up.`);
  else if (stale) {
    const which = hours(lastRunAt) >= hours(lastMatchAt) ? 'collected' : 'matched';
    problems.push(`Jobs were last ${which} ${Math.round(hoursSince)} hours ago. Check that the daily task ran.`);
  }
  // The last daily run's step log (scripts/daily-summary.mjs): name every step that failed.
  const daily = newestFile(logs, /^daily-run-.*\.json$/);
  const lastDaily = daily ? readJson(daily.f) : null;
  for (const s of lastDaily?.steps || []) {
    if (s.name === 'update' && update?.result === 'failed') continue; // said below, with the reason
    if (s.name === 'sourcing' && behind) continue; // said above, in plain words
    // The run marks its steps "running" when it starts: not a problem while it is still going.
    if (s.exit === 'running' && (collecting || Date.parse(now) - Date.parse(lastDaily.at) < 60 * 60000)) continue;
    if (!s.ok) problems.push(`In the last daily run, the ${s.name} step did not finish: ${s.note}. See logs in ${logs}.`);
  }
  // A collection can finish "fine" and still bring back nothing: every board down, or one job-board
  // reader broken by a site change. Compare the last finished run with the ones before it.
  if (!behind) problems.push(...collectionProblems(logs));
  if (update?.result === 'failed') problems.push(`The last update failed at "${update.failedStep}": ${update.error}. Still on ${update.current || 'the previous version'}.`);
  if (update?.deferredSince && (Date.parse(now) - Date.parse(update.deferredSince)) > 3 * 86400000) {
    problems.push('Updates have been deferred for more than 3 days because Clearlist was running at update time.');
  }
  return { lastRunAt, lastMatchAt, jobsFrom: lastRunAt, behind, collecting, stale, hoursSince, update, dailyRun: lastDaily, problems };
}
