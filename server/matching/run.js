// One matching run over a set of jobs: the rows to store in match_results and counts per reason.
// Pure: callers load jobs, settings and the profile, and save the rows (store.saveMatchRun).
import { matchJob, hardFilterReasons, ENGINE_VERSION, SHOW_AT } from './engine.js';
import { REJECT_RULES } from './reject-rules.js';
import { matchingRepresentatives } from '../sourcing/representative.js';

const RULE_LABEL = Object.fromEntries(REJECT_RULES.map((r) => [r.id, r.name]));

// The one group a hidden job is filed under on the page, from its first reason.
const GROUPS = [
  ['location', 'Location', /^location:/],
  ['title', 'Not a target role', /^title:/],
  ['role-family', 'Not a target role family', /^role family /],
  ['too-old', 'Posted too long ago', /^posted \d+ days ago$/],
  ['agency', 'Staffing agency', / is a staffing agency$/],
  ['deal-breaker', 'Deal-breaker', /one of your deal-breakers$/],
  ['low-score', 'Score below the line', /^score \d+ is below \d+$/],
];

/** { id, label } of the group a hidden result belongs to; null for a shown one. */
export function reasonGroup(result) {
  if (result.status === 'shown') return null;
  const first = result.reasons[0] || '';
  // Location and title lead. After them a reject rule outranks role family, age, agency and
  // deal-breakers on purpose: the rule is the reason the person can act on (switch it off).
  for (const [id, label, re] of GROUPS.slice(0, 2)) if (re.test(first)) return { id, label };
  if (result.rejectedBy?.length) return { id: `rule:${result.rejectedBy[0]}`, label: RULE_LABEL[result.rejectedBy[0]] };
  for (const [id, label, re] of GROUPS) if (re.test(first)) return { id, label };
  return { id: 'other', label: 'Other' };
}

/** Local calendar date (YYYY-MM-DD) of an ISO time, so a run at 6 AM is "today" for the person. */
export function localDate(iso = new Date().toISOString()) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * @returns {{ runDate: string, rows: object[], counts: { shown: number, hidden: number, byGroup: Record<string, number> } }}
 */
export function runMatching(jobs, profile, { now = new Date().toISOString(), rejectRules, showAt = SHOW_AT } = {}) {
  const rows = [];
  const byGroup = {};
  const seen = new Set();
  for (const job of matchingRepresentatives(jobs, { now, eligible: (candidate) => hardFilterReasons(candidate, profile, now, { rejectRules }).length === 0 })) {
    if (seen.has(job.dedupe_key)) continue; // one row per job: the stored run is keyed on it
    seen.add(job.dedupe_key);
    const m = matchJob(job, profile, { now, rejectRules, showAt });
    const group = reasonGroup(m);
    if (group) byGroup[group.id] = (byGroup[group.id] || 0) + 1;
    rows.push({
      dedupeKey: job.dedupe_key, jobId: job.id, engineVersion: ENGINE_VERSION, status: m.status, score: m.score,
      sourceRevision: job.content_revision ?? null,
      confidence: m.confidence, reasonGroup: group?.id ?? null, reasons: m.reasons, rejectedBy: m.rejectedBy,
      shownBecause: m.shownBecause, creditedSkills: m.creditedSkills, watchOut: m.watchOut,
    });
  }
  const shown = rows.filter((r) => r.status === 'shown').length;
  return { runDate: localDate(now), rows, counts: { shown, hidden: rows.length - shown, byGroup } };
}

/** Human label for a stored reason_group id. */
export function groupLabel(id) {
  if (!id) return null;
  if (id.startsWith('rule:')) return RULE_LABEL[id.slice(5)] || id;
  return GROUPS.find(([g]) => g === id)?.[1] || 'Other';
}
