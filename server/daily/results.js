// What happened to each résumé version once you sent it: how many applications used it, how many
// heard back, how many reached an interview, and how many ended in an offer. The résumé sent on an
// application is matched to a version by its exact name ("App Support"), its full track name, its id,
// or a label Clearlist wrote ("App Support [3f9a2c] ...", "App Support tailored [3f9a2c] ...").
// Anything else typed by hand is counted as unmatched rather than guessed. Pure counting.

// An interview step, by its own words. Word boundaries so "Background check" or "Finalizing" don't count.
const INTERVIEW = /\b(interview(s|ed|ing)?|hiring manager|round|final|panel|take[- ]?home|on[- ]?site|technical(?! recruiter)|phone screen)\b/i;
// An interview step that says it did not happen.
const CALLED_OFF = /\bno\b|\bnot\b|cancel/i;

// A step that says nothing happened, or that you did yourself, is not hearing back (unless it names an interview).
const NOT_HEARD = /^\s*(no (reply|response|answer)\b|applied\b|sent\b|follow[- ]?up\b|followed up\b)/i;

/** The names a version answers to, lower-cased. */
const namesOf = (v) => [...new Set([v.name, v.track, v.id].filter((x) => x != null && x !== '').map((s) => String(s).toLowerCase().trim()))];

/** The version an application's "Résumé sent" names, or null. */
export function versionOf(resume, versions) {
  const r = String(resume || '').toLowerCase().trim();
  if (!r) return null;
  let best = null, len = 0;
  for (const v of versions || []) {
    for (const n of namesOf(v)) {
      const hit = r === n || r.startsWith(`${n} [`) || r.startsWith(`${n} tailored [`);
      if (hit && n.length > len) { best = v; len = n.length; }
    }
  }
  return best;
}

const counted = (s) => s && typeof s.name === 'string';
/** A step with a date: one still "date to come" has not happened or been booked. */
const booked = (s) => Boolean(s.on_date);

/**
 * @param {object[]} apps applications (with steps, outcome, resume)
 * @param {{ id: string, name: string, track?: string }[]} versions every version, final or not, so a
 *   send is never moved to another version because the one it named is back in review
 * @returns {{ byVersion: Record<string, { sent: number, heard: number, interviews: number, offers: number, rejected: number }>, unmatched: number, unmatchedNames: string[], noResume: number }}
 */
export function resultsByVersion(apps, versions) {
  const byVersion = {};
  for (const v of versions || []) byVersion[v.id] = { sent: 0, heard: 0, interviews: 0, offers: 0, rejected: 0 };
  let unmatched = 0, noResume = 0;
  const unmatchedNames = new Set();
  for (const a of apps || []) {
    const label = String(a.resume || '').trim();
    if (!label) { noResume++; continue; }
    const v = versionOf(label, versions);
    if (!v) { unmatched++; unmatchedNames.add(label); continue; }
    const r = byVersion[v.id];
    const steps = (a.steps || []).filter(counted);
    r.sent++;
    if (steps.some((s) => INTERVIEW.test(s.name) || !NOT_HEARD.test(s.name)) || a.outcome === 'offer' || a.outcome === 'rejected') r.heard++;
    if (steps.some((s) => booked(s) && INTERVIEW.test(s.name) && !CALLED_OFF.test(s.name)) || a.outcome === 'offer') r.interviews++;
    if (a.outcome === 'offer') r.offers++;
    if (a.outcome === 'rejected') r.rejected++;
  }
  return { byVersion, unmatched, unmatchedNames: [...unmatchedNames], noResume };
}

/** One plain line for a version card. */
export function resultsLine(r) {
  if (!r || !r.sent) return 'Not sent yet. Pick it as Résumé sent on an application to start counting.';
  const pct = (n) => `${Math.round((100 * n) / r.sent)}%`;
  return `Sent ${r.sent} · heard back ${r.heard} (${pct(r.heard)}) · interviews ${r.interviews}${r.offers ? ` · offers ${r.offers}` : ''}${r.sent < 10 ? ' · too few to compare yet' : ''}`;
}
