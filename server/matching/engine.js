// Matching engine: decides whether a stored job is shown or hidden for one profile, scores it,
// and explains why. Plain code, so every result is repeatable and testable; the only AI step
// (requirement extraction) happens before this and is passed in.
//
// Profile shape (confirmed by the user):
//   { targetFamilies: ['app_support', ...],          // priority order
//     skills: { sql: { level: 'intermediate', years: 4, evidence: '...' }, ... },
//     gaps: ['selenium', ...],                         // never claimed
//     totalYears: 4, hasDegree: true, hasClearance: false,
//     eligibleLocations: ['dfw', 'remote_us'],        // seniority is a reject rule now (reject-rules.js)
//     dealBreakers: ['24/7 on-call'], maxAgeDays: 45 }
import { extractRequirements } from './requirements.js';
import { classifyRole } from '../sourcing/classify.js';
import { rejectReasons, DEFAULT_REJECT_RULES } from './reject-rules.js';
import { payBelow } from './summary.js';

// 2: instant-reject rules (reject-rules.js), settings-driven, replace the seniority ceiling.
// 3: skills read through the shared résumé vocabulary (ClickHouse counts as SQL, S3 as AWS, Helm as Kubernetes).
export const ENGINE_VERSION = 3;
export const SHOW_AT = 60;

const AGENCIES = /\b(robert half|teksystems|insight global|apex systems|kforce|cybercoders|randstad|aerotek|experis|kelly services|adecco|beacon hill|motion recruitment|collabera|judge group|vaco|hays|modis|signature consultants|matrix resources|genesis10)\b/i;

const LEVELS = { basic: 1, intermediate: 2, advanced: 3 };
const days = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

/**
 * Hard filters, in order. Each returns a plain-English reason when the job must be hidden.
 * The instant-reject rules come last; `rejectedBy` collects their ids.
 */
export function hardFilterReasons(job, profile, now, { rejectRules = DEFAULT_REJECT_RULES, requirements = extractRequirements(job.description), rejectedBy = [] } = {}) {
  const reasons = [];
  if (!profile.eligibleLocations.includes(job.loc_class)) reasons.push(`location: ${job.location || 'unknown'} (${job.loc_class})`);
  // Re-classify the title with today's rules: jobs stored before a filter change may no longer qualify.
  const role = classifyRole(job.title);
  if (!role.family) reasons.push(`title: ${role.reason}`);
  else if (!profile.targetFamilies.includes(role.family)) reasons.push(`role family ${role.family} is not one of your targets`);
  const age = days(job.posted_at || job.first_seen_at, now);
  if (age > (profile.maxAgeDays ?? 45)) reasons.push(`posted ${Math.round(age)} days ago`);
  if (AGENCIES.test(job.company || '')) reasons.push(`${job.company} is a staffing agency`);
  const text = `${job.title}\n${job.description || ''}`.toLowerCase();
  for (const phrase of Array.isArray(profile.dealBreakers) ? profile.dealBreakers.filter((p) => typeof p === 'string') : []) {
    if (text.includes(phrase.toLowerCase())) reasons.push(`mentions "${phrase}", one of your deal-breakers`);
  }
  // What you want (onboarding spec): titles you avoid, matched on the title only, as a whole phrase.
  for (const phrase of Array.isArray(profile.avoidTitles) ? profile.avoidTitles.filter((p) => typeof p === 'string' && p.trim()) : []) {
    const re = new RegExp(`(?<![\\w])${String(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'i');
    if (re.test(job.title || '')) { reasons.push(`title has "${phrase}", a title you avoid`); break; }
  }
  // Your pay floor hides only a posting that lists pay, and only when even its top is below it.
  if (Number.isFinite(profile.payFloor) && profile.payFloor > 0) {
    const said = payBelow(job, profile.payFloor);
    if (said) reasons.push(`pays ${said}, below your pay floor`);
  }
  for (const r of rejectReasons(job, requirements, rejectRules)) {
    reasons.push(r.reason);
    rejectedBy.push(r.id);
  }
  return reasons;
}

/** Judge one requirement against the profile: matched, partial, gap or unknown. */
export function judgeRequirement(req, profile) {
  const has = (id) => Boolean(profile.skills[id]);
  if (req.type === 'clearance') return { outcome: profile.hasClearance ? 'matched' : 'gap', facts: [] };
  if (req.type === 'education') return { outcome: profile.hasDegree ? 'matched' : 'partial', facts: [] };
  if (req.type === 'years') {
    if (!req.years) return { outcome: 'unknown', facts: [] };
    if (profile.totalYears >= req.years) return { outcome: 'matched', facts: [] };
    return { outcome: profile.totalYears + 2 >= req.years ? 'partial' : 'gap', facts: [] };
  }
  const held = req.skills.filter(has);
  const honestGap = req.skills.some((id) => profile.gaps.includes(id)) && !held.length;
  const facts = held.map((id) => ({ skill: id, ...profile.skills[id] }));
  let outcome;
  if (req.anyOf) outcome = held.length ? 'matched' : 'gap';
  else outcome = held.length === req.skills.length ? 'matched' : held.length ? 'partial' : 'gap';
  // Asked years beyond what the profile has for these skills: matched becomes partial.
  if (outcome === 'matched' && req.years && facts.every((f) => (f.years ?? 0) < req.years)) outcome = 'partial';
  // Asked level above the profile's: one step short is partial, two steps short is a gap.
  if (req.level && outcome !== 'gap') {
    const short = LEVELS[req.level] - Math.max(...facts.map((f) => LEVELS[f.level] ?? 1));
    if (short >= 2) outcome = 'gap';
    else if (short === 1) outcome = 'partial';
  }
  return { outcome, facts, honestGap };
}

/**
 * Score and explain one job. `requirements` defaults to the built-in extractor.
 * `rejectRules` = resolved settings (config.loadSettings().rejectRules); defaults when omitted.
 * @returns {{ status: 'shown'|'hidden', score: number, confidence: 'normal'|'limited', reasons: string[], rejectedBy: string[], shownBecause: string[], watchOut: string[], requirements: object[], engineVersion: number }}
 */
export function matchJob(job, profile, { requirements = extractRequirements(job.description), now = new Date().toISOString(), rejectRules = DEFAULT_REJECT_RULES, showAt = SHOW_AT } = {}) {
  const judged = requirements.map((r) => ({ ...r, ...judgeRequirement(r, profile) }));
  const readable = judged.filter((r) => r.outcome !== 'unknown');
  const credit = (r) => (r.outcome === 'matched' ? 1 : r.outcome === 'partial' ? 0.5 : 0);
  const sum = (list) => list.reduce((s, r) => s + credit(r), 0);

  const req = readable.filter((r) => r.required);
  const pref = readable.filter((r) => !r.required);
  // A floor of 3 in the denominator stops a posting with 2 easy requirements outranking a full one.
  const requiredPart = 50 * (req.length ? sum(req) / Math.max(3, req.length) : 0.5);
  const preferredPart = pref.length ? 15 * (sum(pref) / pref.length) : 7.5;
  const yearsReqs = readable.filter((r) => r.years);
  const yearsPart = yearsReqs.length ? 15 * (sum(yearsReqs) / yearsReqs.length) : 10;
  const rank = profile.targetFamilies.indexOf(job.role_family);
  const familyPart = rank < 0 ? 0 : Math.max(1, 10 - 1.5 * rank);
  const age = days(job.posted_at || job.first_seen_at, now);
  const freshPart = age <= 7 ? 10 : age <= 21 ? 6 : 3;
  const seniorPenalty = job.seniority === 'senior' ? 15 : 0;
  const honestGaps = req.filter((r) => r.honestGap);
  const score = Math.max(0, Math.round(requiredPart + preferredPart + yearsPart + familyPart + freshPart - seniorPenalty - 30 * honestGaps.length));
  const confidence = readable.length < 3 || (job.description || '').length < 600 ? 'limited' : 'normal';

  const rejectedBy = [];
  const reasons = hardFilterReasons(job, profile, now, { rejectRules, requirements, rejectedBy });
  if (!reasons.length && score < showAt) reasons.push(`score ${score} is below ${showAt}`);
  const shownBecause = judged
    .filter((r) => r.outcome === 'matched' && r.facts?.length)
    .slice(0, 3)
    .map((r) => `${r.text}: you have ${r.facts.map((f) => f.evidence || f.skill).join('; ')}`);
  const watchOut = judged
    .filter((r) => r.required && (r.outcome === 'gap' || r.outcome === 'partial'))
    .map((r) => `${r.outcome === 'gap' ? 'Gap' : 'Partial'}${r.honestGap ? ' (on your never-claim list)' : ''}: ${r.text}`);
  if (seniorPenalty) watchOut.push('Senior title: likely above your current level');
  if (confidence === 'limited') watchOut.push('Limited details in the posting, so this score is less certain');

  return { status: reasons.length ? 'hidden' : 'shown', score, confidence, reasons, rejectedBy, shownBecause, watchOut, requirements: judged, engineVersion: ENGINE_VERSION };
}
