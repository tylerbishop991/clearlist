// Grades each résumé version against real job postings from the job store: for the open postings
// the matcher assigns to a version, the share of their required skills that version SHOWS, which
// required skills your confirmed notes don't have (real gaps), and which ones you have but the
// version leaves out (fixable now). Senior, lead and manager postings are left out: they aren't the
// bar for this search. Read-only; nothing is sent anywhere.

import { matchJob } from './tracks.js';

const SENIOR = /(?:^|[^\p{L}])(senior|s[eê]nior|sr\.?|staff engineer|staff software|staff site|lead|principal|manager|director|head of|vp|chief)(?=$|[^\p{L}])|\b(iii|iv|v)\b/iu;
const top = (counts, k) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, k).map(([term, n]) => ({ term, postings: n }));
const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);

function start() { return { seen: new Set(), acc: new Map(), graded: 0, skippedSenior: 0 }; }
function step(st, bank, r, now) {
  const key = r.dedupe_key || `${r.company}|${r.title}|${String(r.description || '').length}`;
  if (st.seen.has(key)) return;
  st.seen.add(key);
  if (SENIOR.test(r.title || '')) { st.skippedSenior++; return; }
  let m;
  try { m = matchJob(bank, { title: r.title || '', company: r.company || '', text: r.description || '' }, { now, includeDrafts: true }); } catch { return; }
  if (!m?.best || /no track|skip/.test(m.verdict)) return;
  st.graded++;
  if (!st.acc.has(m.best.trackId)) st.acc.set(m.best.trackId, { postings: 0, apply: 0, shows: 0, have: 0, asked: 0, gaps: new Map(), leftOut: new Map(), titles: new Map() });
  const t = st.acc.get(m.best.trackId);
  t.postings++;
  if (m.verdict === 'apply') t.apply++;
  // held = required skills you have (some of them not on this page); dontHave = required skills you don't.
  t.asked += m.best.held + m.best.dontHave.length;
  t.have += m.best.held;
  t.shows += Math.max(0, m.best.held - m.best.notOnPage.length);
  for (const g of m.best.dontHave) bump(t.gaps, g);
  for (const g of m.best.notOnPage) bump(t.leftOut, g);
  bump(t.titles, r.title);
}
function finish(st) {
  const tracks = {};
  for (const [id, t] of st.acc) {
    tracks[id] = { postings: t.postings, apply: t.apply, coverage: t.asked ? Math.round((100 * t.shows) / t.asked) : null, have: t.asked ? Math.round((100 * t.have) / t.asked) : null,
      gaps: top(t.gaps, 8), leftOut: top(t.leftOut, 8), titles: top(t.titles, 5) };
  }
  return { graded: st.graded, skippedSenior: st.skippedSenior, tracks };
}

/**
 * @returns {{ graded: number, skippedSenior: number, tracks: Record<string, { postings: number, coverage: number|null, have: number|null, apply: number, gaps: {term:string,postings:number}[], leftOut: {term:string,postings:number}[], titles: {term:string,postings:number}[] }> }}
 * coverage = share of the postings' required skills this version shows; have = share your confirmed notes have.
 */
export function gradeVersions(bank, rows, { now = new Date() } = {}) {
  const st = start();
  for (const r of rows || []) step(st, bank, r, now);
  return finish(st);
}

/** The same, a few postings at a time, so a page request is never held up while it runs. */
export async function gradeVersionsAsync(bank, rows, { now = new Date(), chunk = 15 } = {}) {
  const st = start();
  const list = rows || [];
  for (let i = 0; i < list.length; i++) {
    step(st, bank, list[i], now);
    if (i % chunk === chunk - 1) await new Promise((r) => setImmediate(r));
  }
  return finish(st);
}
