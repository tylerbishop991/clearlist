// Auto-apply M0 measurement: which applicant tracking systems (ATS) your matches are on, and how
// fit scores spread, so the driver order and the fixed autopilot threshold come from real data.
//   node scripts/ats-mix-report.mjs [--db <sourcing.db>] [--days 30] [--out <file.md>]
// Opens the store read-only (safe while the daily page runs). Writes
// data/reports/ats-mix-<latest run date>.md in this checkout unless --out says otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { dataPath, repoRoot } from '../server/config.js';
import { isMain } from '../server/is-main.js';

// The thin path to autopilot (plan K): Greenhouse first, then Lever and Ashby.
export const THIN_PATH = Object.freeze(['greenhouse', 'lever', 'ashby']);
export const THRESHOLDS = Object.freeze([60, 65, 70, 75, 80, 85, 90]);
const ATS_NAMES = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday', oracle_hcm: 'Oracle HCM', sitemap: 'Employer site (sitemap)', rippling: 'Rippling', eightfold: 'Eightfold', adp: 'ADP', smartrecruiters: 'SmartRecruiters', workable: 'Workable', icims: 'iCIMS' };
export const atsName = (a) => ATS_NAMES[a] || a;

/** The match rows the report needs, read-only: every scored job in the window with its ATS and
 * your latest decision on it (applied, saved, not_for_me, cleared or none). */
export function readRows(db, { days = 30 } = {}) {
  const latest = db.prepare('SELECT MAX(run_date) AS d FROM match_results').get()?.d;
  if (!latest) return { latest: null, since: null, rows: [] };
  const since = new Date(Date.parse(`${latest}T00:00:00Z`) - (days - 1) * 86400000).toISOString().slice(0, 10);
  const rows = db.prepare(`SELECT m.run_date, m.dedupe_key, m.status, m.score, m.reason_group, s.ats, s.url, s.closed_at,
      (SELECT u.action FROM user_actions u WHERE u.dedupe_key = m.dedupe_key ORDER BY u.id DESC LIMIT 1) AS last_action
    FROM match_results m JOIN sourced_jobs s ON s.id = m.job_id
    WHERE m.run_date >= ? ORDER BY m.run_date`).all(since);
  return { latest, since, rows: rows.map((r) => ({ ...r })) };
}

// Decisions that take a job out of what autopilot would still apply to.
const DECIDED = new Set(['applied', 'not_for_me']);
const hostOf = (u) => { try { return new URL(u).host; } catch { return '?'; } };
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '–');

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/**
 * Pure summary of the rows. "Shortlist" is what the daily page showed (status shown). "Eligible"
 * also counts jobs that passed every rule but scored under the show line (reason low-score): they
 * are what a lower threshold would add. Each job counts once, with its highest score in the window:
 * scores fall as a posting ages, and autopilot would act when the job first qualifies.
 */
export function summarize({ latest, since, rows }) {
  const runDates = [...new Set(rows.map((r) => r.run_date))].sort();
  const runDays = runDates.length;
  const first = runDates[0] || since;
  const eligible = new Map(); // dedupe_key -> its row (shown or low-score) with the highest score
  const shortlisted = new Set();
  const today = rows.filter((r) => r.run_date === latest && r.status === 'shown');
  for (const r of rows) {
    if (r.status === 'shown') shortlisted.add(r.dedupe_key);
    if (r.status !== 'shown' && r.reason_group !== 'low-score') continue;
    const had = eligible.get(r.dedupe_key);
    // Closed and decided are facts about the job today, the same on every row; keep the best score.
    if (!had || r.score > had.score) eligible.set(r.dedupe_key, r);
  }
  const byAts = new Map();
  const slot = (ats) => { if (!byAts.has(ats)) byAts.set(ats, { ats, today: 0, shortlisted: 0, openNow: 0, eligible: 0, hosts: new Map() }); return byAts.get(ats); };
  for (const r of today) slot(r.ats).today += 1;
  for (const r of eligible.values()) {
    const s = slot(r.ats);
    s.eligible += 1;
    if (shortlisted.has(r.dedupe_key)) {
      s.shortlisted += 1;
      if (!r.closed_at) s.openNow += 1;
      const h = hostOf(r.url);
      s.hosts.set(h, (s.hosts.get(h) || 0) + 1);
    }
  }
  const ats = [...byAts.values()].sort((a, b) => b.shortlisted - a.shortlisted || b.eligible - a.eligible || a.ats.localeCompare(b.ats));
  const totals = { today: today.length, shortlisted: shortlisted.size, eligible: eligible.size, openNow: ats.reduce((n, a) => n + a.openNow, 0) };
  const thin = ats.filter((a) => THIN_PATH.includes(a.ats));
  const thinTotals = { today: thin.reduce((n, a) => n + a.today, 0), shortlisted: thin.reduce((n, a) => n + a.shortlisted, 0), eligible: thin.reduce((n, a) => n + a.eligible, 0) };

  const scores = [...eligible.values()].map((r) => r.score).sort((a, b) => a - b);
  const bands = [];
  for (let lo = 0; lo < 100; lo += 5) {
    const hi = lo === 95 ? 100 : lo + 4;
    const n = scores.filter((s) => s >= lo && s <= hi).length;
    if (lo >= 40 || scores.some((x) => x <= hi)) bands.push({ label: `${lo}–${hi}`, n });
  }
  const spread = { n: scores.length, min: scores[0] ?? null, max: scores.at(-1) ?? null, p10: percentile(scores, 10), p25: percentile(scores, 25), p50: percentile(scores, 50), p75: percentile(scores, 75), p90: percentile(scores, 90), bands };
  const thresholds = THRESHOLDS.map((t) => {
    const jobs = [...eligible.values()].filter((r) => r.score >= t);
    const thinJobs = jobs.filter((r) => THIN_PATH.includes(r.ats));
    const open = jobs.filter((r) => !r.closed_at && !DECIDED.has(r.last_action));
    return { t, jobs: jobs.length, thin: thinJobs.length, open: open.length, perDay: runDays ? jobs.length / runDays : 0, thinPerDay: runDays ? thinJobs.length / runDays : 0 };
  });
  return { latest, since: first, runDays, totals, thinTotals, ats, spread, thresholds };
}

const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

/** The report as Markdown. */
export function renderReport(s, { db = '' } = {}) {
  if (!s.latest) return '# ATS mix\n\nNo match results in the store yet: run the daily match first.\n';
  const L = [];
  L.push(`# ATS mix and fit-score spread, ${s.latest}`, '');
  L.push(`Auto-apply plan M0. Source: the sourcing store${db ? ` (\`${db}\`, opened read-only)` : ''}, ${s.runDays} daily match runs from ${s.since} to ${s.latest}.${s.runDays < 20 ? ' That is a short history: run this again before fixing the threshold if more runs exist by then.' : ''}`, '');
  L.push('- **Shown today**: jobs the latest daily match marked shown (the page itself also moves closed postings and jobs you already decided off the list).');
  L.push('- **Shortlisted (window)**: distinct jobs shown at least once in the window; **open** of those are still posted.');
  L.push('- **Eligible (window)**: shortlisted plus jobs that passed every rule but scored under the show line. Each job counts once.', '');
  L.push('## Matches by ATS', '');
  L.push('| ATS | Shown today | Shortlisted (window) | Share | Open now | Eligible (window) |');
  L.push('|---|---:|---:|---:|---:|---:|');
  for (const a of s.ats) L.push(`| ${atsName(a.ats)}${THIN_PATH.includes(a.ats) ? ' ★' : ''} | ${a.today} | ${a.shortlisted} | ${pct(a.shortlisted, s.totals.shortlisted)} | ${a.openNow} | ${a.eligible} |`);
  L.push(`| **All** | ${s.totals.today} | ${s.totals.shortlisted} | 100% | ${s.totals.openNow} | ${s.totals.eligible} |`, '');
  L.push(`★ The thin path (Greenhouse, Lever, Ashby): **${s.thinTotals.shortlisted} of ${s.totals.shortlisted} shortlisted jobs (${pct(s.thinTotals.shortlisted, s.totals.shortlisted)})**, ${s.thinTotals.today} of ${s.totals.today} today. Until the Workday driver ships, the automatic share cannot exceed this (plan section 1).`, '');
  L.push('### Where the shortlisted jobs are hosted', '');
  for (const a of s.ats.filter((x) => x.hosts.size)) {
    const hosts = [...a.hosts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    L.push(`- **${atsName(a.ats)}**: ${hosts.map(([h, n]) => `${h} (${n})`).join(', ')}`);
  }
  L.push('', '## Fit-score spread (eligible jobs, highest score each)', '');
  const sp = s.spread;
  L.push(`${sp.n} jobs. Min ${sp.min}, 10th percentile ${sp.p10}, 25th ${sp.p25}, median ${sp.p50}, 75th ${sp.p75}, 90th ${sp.p90}, max ${sp.max}.`, '');
  L.push('| Score | Jobs | |', '|---|---:|---|');
  const most = Math.max(1, ...sp.bands.map((b) => b.n));
  for (const b of sp.bands) L.push(`| ${b.label} | ${b.n} | ${'█'.repeat(Math.round((20 * b.n) / most))} |`);
  L.push('', '## Picking the fixed autopilot threshold', '');
  L.push('What each candidate threshold would let through, counting each eligible job once by its highest score in the window. "Still open, not decided" leaves out closed postings and jobs you already marked applied or not for me. "Per day" is all the jobs divided by the number of runs (not calendar days; jobs already open when the window starts lift it a little): roughly how many new applications a day it would allow. Autopilot also caps at 10 submissions a day and 1 per employer per day.', '');
  L.push('| Threshold | Jobs (window) | Still open, not decided | On the thin path | Per day, all ATS | Per day, thin path |');
  L.push('|---:|---:|---:|---:|---:|---:|');
  for (const t of s.thresholds) L.push(`| ${t.t} | ${t.jobs} | ${t.open} | ${t.thin} | ${f1(t.perDay)} | ${f1(t.thinPerDay)} |`);
  L.push('', 'The threshold is your call (decision 2). It is stored at onboarding (M4) and checked by the server before every autopilot submit.', '');
  return L.join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { db: { type: 'string', default: dataPath('sourcing.db') }, days: { type: 'string', default: '30' }, out: { type: 'string' } } });
  const days = Number(values.days);
  if (!Number.isInteger(days) || days < 1) throw new Error('--days must be a whole number of days, 1 or more');
  if (!fs.existsSync(values.db)) throw new Error(`no store at ${values.db}`);
  const db = new DatabaseSync(values.db, { readOnly: true });
  let summary;
  try { summary = summarize(readRows(db, { days })); } finally { db.close(); }
  const out = values.out || path.join(repoRoot, 'data', 'reports', `ats-mix-${summary.latest || 'empty'}.md`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderReport(summary, { db: values.db }));
  return { out, summary };
}

if (isMain(import.meta.url)) {
  try {
    const { out, summary } = main();
    console.log(`Wrote ${out}: ${summary.totals.shortlisted} shortlisted jobs over ${summary.runDays} runs, ${summary.thinTotals.shortlisted} on Greenhouse, Lever or Ashby.`);
  } catch (err) {
    console.error(`ats-mix-report: ${err.message}`);
    process.exit(1);
  }
}
