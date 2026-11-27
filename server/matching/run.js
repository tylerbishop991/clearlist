// One matching run over a set of jobs: the rows to store in match_results and counts per reason.
// Pure: callers load jobs, settings and the profile, and save the rows (store.saveMatchRun).
import { matchJob, ENGINE_VERSION, SHOW_AT } from './engine.js';
import { REJECT_RULES } from './reject-rules.js';
import { traitsOf, TRAITS, LOWER_BY } from './traits.js';

const RULE_LABEL = Object.fromEntries(REJECT_RULES.map((r) => [r.id, r.name]));

// The one group a hidden job is filed under on the page, from its first reason.
const GROUPS = [
  ['location', 'Location', /^location:/],
  ['title', 'Not a target role', /^title:/],
  ['role-family', 'Not a target role family', /^role family /],
  ['too-old', 'Posted too long ago', /^posted \d+ days ago$/],
  ['agency', 'Staffing agency', / is a staffing agency$/],
  ['avoid-title', 'Title you avoid', /a title you avoid$/],
  ['pay-floor', 'Below your pay floor', /below your pay floor$/],
  ['deal-breaker', 'Deal-breaker', /one of your deal-breakers$/],
  ['learned', 'Learned from your choices', /^learned: | after showing fewer /],
  ['low-score', 'Score below the line', /^score \d+ is below \d+$/],
];

/** { id, label } of the group a hidden result belongs to; null for a shown one. */
export function reasonGroup(result) {
  if (result.status === 'shown') return null;
  const first = result.reasons[0] || '';
  // Location and title lead. After them a reject rule outranks role family, age, agency and
  // deal-breakers on purpose: the rule is the reason the person can act on (switch it off).
  for (const [id, label, re] of GROUPS.slice(0, 2)) if (re.test(first)) return { id, label };
  if (result.rejectedBy?.length && !String(result.rejectedBy[0]).startsWith('learned:')) return { id: `rule:${result.rejectedBy[0]}`, label: RULE_LABEL[result.rejectedBy[0]] };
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
export function runMatching(jobs, profile, { now = new Date().toISOString(), rejectRules, showAt = SHOW_AT, learned = [] } = {}) {
  const rows = [];
  const byGroup = {};
  const seen = new Set();
  for (const job of jobs) {
    if (seen.has(job.dedupe_key)) continue; // one row per job: the stored run is keyed on it
    seen.add(job.dedupe_key);
    const m = matchJob(job, profile, { now, rejectRules, showAt });
    if (learned.length) applyLearned(m, job, learned, showAt);
    const group = reasonGroup(m);
    if (group) byGroup[group.id] = (byGroup[group.id] || 0) + 1;
    rows.push({
      dedupeKey: job.dedupe_key, jobId: job.id, engineVersion: ENGINE_VERSION, status: m.status, score: m.score,
      confidence: m.confidence, reasonGroup: group?.id ?? null, reasons: m.reasons, rejectedBy: m.rejectedBy,
      shownBecause: m.shownBecause, watchOut: m.watchOut,
    });
  }
  const shown = rows.filter((r) => r.status === 'shown').length;
  return { runDate: localDate(now), rows, counts: { shown, hidden: rows.length - shown, byGroup } };
}

/**
 * Learned filters (traits.js) on one result: "show fewer" moves a job down LOWER_BY points per
 * matching trait, so a great match still shows; "hide" removes a job that would have shown. Only
 * jobs that would otherwise reach Today are affected, so each learned filter's count is what it did.
 */
export function applyLearned(m, job, learned, showAt = SHOW_AT) {
  if (m.status !== 'shown') return m;
  const traits = traitsOf(job);
  const hits = learned.filter((l) => traits.includes(l.id));
  if (!hits.length) return m;
  const hide = hits.find((l) => l.mode === 'hide');
  if (hide) {
    m.status = 'hidden';
    m.reasons = [`learned: ${TRAITS[hide.id].label}`, ...m.reasons];
    m.rejectedBy = [`learned:${hide.id}`, ...(m.rejectedBy || [])];
    return m;
  }
  m.score = Math.max(0, m.score - LOWER_BY * hits.length);
  m.learned = hits.map((l) => l.id);
  // Say why the score is lower, where the job's other heads-up notes show.
  m.watchOut = [...(m.watchOut || []), `Shown less: you asked to see fewer ${hits.map((l) => TRAITS[l.id].many).join(' and ')} (−${LOWER_BY * hits.length})`];
  if (m.score < showAt) {
    m.status = 'hidden';
    m.reasons = [`score ${m.score} is below ${showAt} after showing fewer ${hits.map((l) => TRAITS[l.id].many).join(' and ')}`, ...m.reasons];
    m.rejectedBy = [`learned:${hits[0].id}`, ...(m.rejectedBy || [])];
  }
  return m;
}

/** Human label for a stored reason_group id. */
export function groupLabel(id) {
  if (!id) return null;
  if (id.startsWith('rule:')) return RULE_LABEL[id.slice(5)] || id;
  return GROUPS.find(([g]) => g === id)?.[1] || 'Other';
}
