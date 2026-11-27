// What happened to each résumé version once you sent it: how many applications used it, how many
// heard back, how many reached an interview, and how many ended in an offer. The résumé sent on an
// application is matched to a version by name ("App Support", "App Support tailored", "Backend QA
// [3f9a2c] + 2 wording: ...", or the version's full name). Pure counting over your own records.

const INTERVIEW = /hiring manager|round|panel|final|take-home|technical|onsite|on-site|interview/i;

/** Names a version is known by, longest first so "App Support tailored" is tried before "App Support". */
function namesOf(v) { return [...new Set([v.name, v.track, v.id].filter(Boolean).map((s) => String(s).toLowerCase()))].sort((a, b) => b.length - a.length); }

/** The version an application's "Résumé sent" names, or null. */
export function versionOf(resume, versions) {
  const r = String(resume || '').toLowerCase().trim();
  if (!r) return null;
  let best = null, len = 0;
  for (const v of versions) for (const n of namesOf(v)) if ((r === n || r.startsWith(`${n} `) || r.startsWith(`${n}[`)) && n.length > len) { best = v; len = n.length; }
  return best;
}

/**
 * @param {object[]} apps applications (with steps, outcome, resume)
 * @param {{ id: string, name: string, track?: string }[]} versions
 * @returns {{ byVersion: Record<string, { sent: number, heard: number, interviews: number, offers: number, rejected: number }>, unmatched: number, noResume: number }}
 */
export function resultsByVersion(apps, versions) {
  const byVersion = {};
  for (const v of versions) byVersion[v.id] = { sent: 0, heard: 0, interviews: 0, offers: 0, rejected: 0 };
  let unmatched = 0, noResume = 0;
  for (const a of apps || []) {
    if (!String(a.resume || '').trim()) { noResume++; continue; }
    const v = versionOf(a.resume, versions);
    if (!v) { unmatched++; continue; }
    const r = byVersion[v.id];
    const steps = a.steps || [];
    r.sent++;
    if (steps.length || a.outcome === 'offer' || a.outcome === 'rejected') r.heard++;
    if (steps.some((s) => INTERVIEW.test(s.name || '')) || a.outcome === 'offer') r.interviews++;
    if (a.outcome === 'offer') r.offers++;
    if (a.outcome === 'rejected') r.rejected++;
  }
  return { byVersion, unmatched, noResume };
}

/** One plain line for a version card. */
export function resultsLine(r) {
  if (!r || !r.sent) return 'Not sent yet. Pick it as Résumé sent on an application to start counting.';
  const pct = (n) => `${Math.round((100 * n) / r.sent)}%`;
  return `Sent ${r.sent} · heard back ${r.heard} (${pct(r.heard)}) · interviews ${r.interviews}${r.offers ? ` · offers ${r.offers}` : ''}${r.sent < 10 ? ' · too few to compare yet' : ''}`;
}
