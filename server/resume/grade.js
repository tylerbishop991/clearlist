// Grades each résumé version against real job postings from the job store: for the open postings
// the matcher assigns to a version, how much of what they require that version shows, which
// required skills your confirmed notes don't have (real gaps), and which ones you have but the
// version leaves out (fixable now). Senior, lead and manager postings are left out: they aren't the
// bar for this search. Read-only; nothing is sent anywhere.

import { matchJob } from './tracks.js';

const SENIOR = /(?:^|[^\p{L}])(senior|s[eê]nior|sr\.?|staff|lead|principal|manager|director|head|architect|vp|chief)(?=$|[^\p{L}])/iu;
const top = (counts, k) => Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, k).map(([term, n]) => ({ term, postings: n }));

/**
 * @param {object} bank the résumé bank
 * @param {{ title: string, company?: string, description: string, dedupe_key?: string }[]} rows open postings
 * @returns {{ graded: number, skippedSenior: number, tracks: Record<string, { postings: number, coverage: number|null, apply: number, gaps: {term:string,postings:number}[], leftOut: {term:string,postings:number}[], titles: {term:string,postings:number}[] }> }}
 */
export function gradeVersions(bank, rows, { now = new Date() } = {}) {
  const seen = new Set();
  const acc = {};
  let graded = 0, skippedSenior = 0;
  for (const r of rows || []) {
    const key = r.dedupe_key || `${r.company}|${r.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (SENIOR.test(r.title || '')) { skippedSenior++; continue; }
    let m;
    try { m = matchJob(bank, { title: r.title || '', company: r.company || '', text: r.description || '' }, { now, includeDrafts: true }); } catch { continue; }
    if (!m?.best || /no track|skip/.test(m.verdict)) continue;
    graded++;
    const t = (acc[m.best.trackId] ||= { postings: 0, apply: 0, held: 0, asked: 0, gaps: {}, leftOut: {}, titles: {} });
    t.postings++;
    if (m.verdict === 'apply') t.apply++;
    t.held += m.best.held;
    t.asked += m.best.held + m.best.dontHave.length + m.best.notOnPage.length;
    for (const g of m.best.dontHave) t.gaps[g] = (t.gaps[g] || 0) + 1;
    for (const g of m.best.notOnPage) t.leftOut[g] = (t.leftOut[g] || 0) + 1;
    t.titles[r.title] = (t.titles[r.title] || 0) + 1;
  }
  const tracks = {};
  for (const [id, t] of Object.entries(acc)) {
    tracks[id] = { postings: t.postings, apply: t.apply, coverage: t.asked ? Math.round((100 * t.held) / t.asked) : null,
      gaps: top(t.gaps, 8), leftOut: top(t.leftOut, 8), titles: top(t.titles, 5) };
  }
  return { graded, skippedSenior, tracks };
}
