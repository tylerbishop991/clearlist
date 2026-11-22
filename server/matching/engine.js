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
import { findSkills, SKILLS } from './skills.js';
import { classifyRole } from '../sourcing/classify.js';
import { rejectReasons, DEFAULT_REJECT_RULES } from './reject-rules.js';

// 3: exact tool requirements and explicit credited profile skill IDs.
export const ENGINE_VERSION = 3;
export const SHOW_AT = 60;

const AGENCIES = /\b(robert half|teksystems|insight global|apex systems|kforce|cybercoders|randstad|aerotek|experis|kelly services|adecco|beacon hill|motion recruitment|collabera|judge group|vaco|hays|modis|signature consultants|matrix resources|genesis10)\b/i;

const LEVELS = { basic: 1, intermediate: 2, advanced: 3 };
const NONCLAIM = /\b(?:not|never|no|without|(?:do|does|did|have|has|had|is|was)n['’]t|learning|studying|(?:still|currently) developing|aspiring to|plan(?:ning)? to learn)\b/i;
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
  for (const phrase of profile.dealBreakers || []) {
    if (text.includes(phrase.toLowerCase())) reasons.push(`mentions "${phrase}", one of your deal-breakers`);
  }
  for (const r of rejectReasons(job, requirements, rejectRules)) {
    reasons.push(r.reason);
    rejectedBy.push(r.id);
  }
  return reasons;
}

// An entry is an explicit claim for its own ID only. A listed gap wins over conflicting fields.
// Keep independent positive observations, never promote a caveat or another skill named in prose.
function profileFact(id, profile, gaps) {
  const entry = profile.skills?.[id];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || gaps.includes(id)) return null;
  const evidence = typeof entry.evidence === 'string' ? entry.evidence.trim() : '';
  if (!evidence) {
    // Older profiles sometimes record only a level or time spent under the skill's exact ID.
    return Object.hasOwn(LEVELS, entry.level) || (Number.isFinite(entry.years) && entry.years > 0)
      ? { ...entry, evidence: '', skill: id } : null;
  }
  const excluded = (text) => gaps.some((gap) => Object.hasOwn(SKILLS, gap) && SKILLS[gap].test(text));
  if (!NONCLAIM.test(evidence) && !excluded(evidence)) return { ...entry, evidence, skill: id };

  const positive = [];
  for (const part of evidence.split(/[();\n]+|(?<=[.!?])\s+|\s+but\s+/i).map((s) => s.trim()).filter(Boolean)) {
    if (NONCLAIM.test(part)) {
      const mentioned = findSkills(part);
      // An unqualified caveat ("still learning") can refer to the skill itself.
      if (!mentioned.length || mentioned.includes(id)) return null;
    } else if (!excluded(part)) {
      positive.push(part);
    }
  }
  return positive.length ? { ...entry, evidence: positive.join('; '), skill: id } : null;
}

/** Judge one requirement against the profile: matched, partial, gap or unknown. */
export function judgeRequirement(req, profile) {
  if (req.type === 'clearance') return { outcome: profile.hasClearance ? 'matched' : 'gap', facts: [] };
  if (req.type === 'education') return { outcome: profile.hasDegree ? 'matched' : 'partial', facts: [] };
  if (req.type === 'years') {
    if (!req.years) return { outcome: 'unknown', facts: [] };
    if (profile.totalYears >= req.years) return { outcome: 'matched', facts: [] };
    return { outcome: profile.totalYears + 2 >= req.years ? 'partial' : 'gap', facts: [] };
  }
  const gaps = Array.isArray(profile.gaps) ? profile.gaps : [];
  const facts = req.skills.map((id) => profileFact(id, profile, gaps)).filter(Boolean);
  const held = new Set(facts.map((f) => f.skill));
  // Older or injected requirements still use the single anyOf flag.
  const clauses = req.skillClauses ?? [req.anyOf ? req.skills.map((id) => [id]) : [req.skills]];
  const missing = clauses.filter((choices) => !choices.some((ids) => ids.every((id) => held.has(id))));
  const honestGap = missing.some((choices) => choices.some((ids) => ids.some((id) => gaps.includes(id))));
  let outcome = !facts.length ? 'gap' : missing.length ? 'partial' : 'matched';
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
 * @returns {{ status: 'shown'|'hidden', score: number, confidence: 'normal'|'limited', reasons: string[], rejectedBy: string[], shownBecause: string[], creditedSkills: string[], watchOut: string[], requirements: object[], engineVersion: number }}
 */
export function matchJob(job, profile, { requirements = extractRequirements(job.description), now = new Date().toISOString(), rejectRules = DEFAULT_REJECT_RULES, showAt = SHOW_AT } = {}) {
  const judged = requirements.map((r) => ({ ...r, ...judgeRequirement(r, profile) }));
  const creditedSkills = [...new Set(judged.flatMap((r) => r.facts.map((f) => f.skill)))];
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

  return { status: reasons.length ? 'hidden' : 'shown', score, confidence, reasons, rejectedBy, shownBecause, creditedSkills, watchOut, requirements: judged, engineVersion: ENGINE_VERSION };
}
