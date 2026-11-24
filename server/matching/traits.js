// Filters that learn from your choices (owner, Nov 23; design reviewed by Fable). Each job carries a
// few plain traits read from its posting. When your "Not for me" picks keep sharing one, Clearlist
// offers a filter for it: hide those jobs, or show fewer (they move down; a great match still shows).
// Nothing changes until you say yes, and every learned filter can be switched off.
import { summarize } from './summary.js';

export const LOWER_BY = 10; // "Show fewer": how far those jobs move down
export const MIN_PASSES = 5; // a pattern needs at least this many Not for me picks sharing the trait...
export const MIN_SHARE = 0.8; // ...and at least this share of your decisions on jobs with it
export const MIN_LIFT = 0.2; // ...and that share must beat your pass rate on jobs without it by this much
const MIN_BASELINE = 3; // (once there are enough decisions without it to compare)

export const TRAITS = {
  oncall: { label: 'On-call duty', many: 'on-call jobs', test: (s) => s.flags.includes('On-call') },
  shifts: { label: 'Nights, weekends or shifts', many: 'jobs with nights, weekends or shifts', test: (s) => s.flags.includes('Shifts, nights or weekends') },
  travel: { label: 'Travel', many: 'jobs with travel', test: (s) => s.flags.includes('Travel') },
  clearance: { label: 'Security clearance', many: 'jobs asking for a clearance', test: (s) => s.flags.includes('Clearance') },
  contract: { label: 'Contract roles', many: 'contract roles', test: (s) => s.flags.includes('Contract') },
  onsite: { label: 'On-site only', many: 'on-site only jobs', test: (s) => /^on-?site/i.test(s.setup || '') },
  years6: {
    label: 'Asks for 6+ years', many: 'jobs asking for 6+ years', test: (s) => Number(s.years) >= 6,
    // Already hidden by your "years asked" filter when its limit is below 6.
    coveredBy: (rules) => !!rules?.yearsAbove?.enabled && Number(rules.yearsAbove.max) < 6,
  },
  nopay: { label: 'Pay not listed', many: "jobs that don't list pay", test: (s) => !s.pay },
};

/** The traits a job has (ids), read from its posting. An unreadable posting has none. */
export function traitsOf(job) {
  let s;
  try { s = summarize(job); } catch { return []; }
  s.flags ||= [];
  return Object.entries(TRAITS).filter(([, t]) => t.test(s)).map(([id]) => id);
}

/**
 * The learned filters stored in settings, cleaned: { filters: { id: { mode, on, at } }, dismissed: [id] }.
 * Anything unknown or malformed is dropped rather than trusted.
 */
export function learnedOf(settings) {
  const raw = settings?.learnedFilters;
  const filters = {};
  const src = raw && typeof raw === 'object' && raw.filters && typeof raw.filters === 'object' ? raw.filters : {};
  for (const [id, f] of Object.entries(src)) {
    if (!Object.hasOwn(TRAITS, id) || !f || typeof f !== 'object') continue;
    if (f.mode !== 'hide' && f.mode !== 'lower') continue;
    filters[id] = { mode: f.mode, on: f.on !== false, at: typeof f.at === 'string' ? f.at : null };
  }
  const dismissed = Array.isArray(raw?.dismissed) ? [...new Set(raw.dismissed.filter((id) => Object.hasOwn(TRAITS, id)))] : [];
  return { filters, dismissed };
}

/** The learned filters matching should apply now: [{ id, mode }]. */
export function activeLearned(settings) {
  return Object.entries(learnedOf(settings).filters).filter(([, f]) => f.on).map(([id, f]) => ({ id, mode: f.mode }));
}

/**
 * Patterns worth asking about, strongest first. decisions: [{ action: 'not_for_me'|'applied'|'saved', traits: [id] }]
 * (your latest decision per job). A trait counts when at least MIN_PASSES of your Not for me picks have it
 * and at least MIN_SHARE of your decisions on jobs with it were Not for me. Traits you already have a
 * filter for, said "keep showing these" to, or that a filter of yours already hides, are left out.
 */
export function findPatterns(decisions, { settings = null, rejectRules = settings?.rejectRules } = {}) {
  const { filters, dismissed } = learnedOf(settings);
  const out = [];
  for (const [id, t] of Object.entries(TRAITS)) {
    if (filters[id] || dismissed.includes(id) || t.coveredBy?.(rejectRules)) continue;
    const withIt = decisions.filter((d) => d.traits.includes(id));
    const passes = withIt.filter((d) => d.action === 'not_for_me').length;
    if (passes < MIN_PASSES || passes / withIt.length < MIN_SHARE) continue;
    // It must set these jobs apart: if you pass on most jobs without it too, it is not the reason.
    const without = decisions.filter((d) => !d.traits.includes(id));
    if (without.length >= MIN_BASELINE && passes / withIt.length - without.filter((d) => d.action === 'not_for_me').length / without.length < MIN_LIFT) continue;
    out.push({ id, label: t.label, many: t.many, passes, total: withIt.length });
  }
  return out.sort((a, b) => b.passes / b.total - a.passes / a.total || b.passes - a.passes);
}
