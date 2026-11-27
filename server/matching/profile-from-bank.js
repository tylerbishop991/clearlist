// The job-matching profile, built from what you confirmed in your résumé bank (onboarding spec,
// step 4). Code only, no AI: each skill comes from the confirmed facts that mention it, with the
// fact's own words as evidence; years come from job dates; the degree from a finished school; the
// never-claim list from your exclusions; role types from your versions' target titles.
//
// What your résumé can't say (where you'll work, deal-breakers, how old a posting may be, clearance,
// and a skill's level when your words don't give one) is carried from your current profile when
// there is one, and each carried value is listed so you can confirm it. Nothing here is saved:
// this builds a preview to compare against the profile in use.
import { SKILLS, findSkills } from './skills.js';
import { classifyRole } from '../sourcing/classify.js';
import { usable, confirmedRoles, excludedTools, yearsOfExperience } from '../resume/facts.js';

const LEVELS = ['basic', 'intermediate', 'advanced'];
// Your own words for a level. Anything else is "not stated".
const LEVEL_WORDS = [
  ['advanced', /\b(advanced|expert)\b/i],
  ['intermediate', /\b(intermediate|proficient|solid|working knowledge)\b/i],
  ['basic', /\b(basic|basics|familiar|familiarity|exposure|beginner)\b/i],
];
const MAX_EVIDENCE = 300;

const monthsOf = (s, end) => { const [y, m] = String(s).split('-').map(Number); return y * 12 + (m ? m - 1 : end ? 11 : 0); };
/** Years a role lasted, from its dates (end = null means up to `now`). */
function roleYears(role, now) {
  if (!role?.start) return 0;
  const nowM = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const s = monthsOf(role.start, false), e = role.end ? monthsOf(role.end, true) : nowM;
  return Math.max(0, (e - s + 1) / 12);
}
// A clause that denies something ("had not used Jenkins") or the part after "rather than" claims nothing.
const NEGATION = /\b(?:not|never|no|without|hadn't|haven't|hasn't|didn't|wasn't|weren't|isn't|aren't|don't|doesn't|won't|can't|cannot)\b/i;
const CONTRAST = /\b(?:rather than|instead of|other than|as opposed to)\b/i;
/** Only the parts of a text that claim something: negated clauses and contrasts dropped. */
export function claimedText(text) {
  return String(text || '').replace(/\*\*|__|`/g, '').split(/[.;!?\n]|,\s*(?:but|yet)\b/)
    .map((c) => c.split(CONTRAST)[0]).filter((c) => c.trim() && !NEGATION.test(c)).join('. ');
}
/** Text a fact claims, for finding skills: its claim and your quote, plus each tool those words name. */
function factText(f) {
  const said = [claimedText(f.claim), claimedText(f.source?.quote)].join('\n');
  const tools = (f.tools || []).filter((t) => said.toLowerCase().includes(String(t).toLowerCase()));
  return [said, ...tools].join('\n');
}
/** Your words, as plain text (Markdown emphasis removed). */
const plainQuote = (s) => String(s || '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
/** A matching skill that IS this tool (Selenium → selenium), not a broad one it belongs to (Postman → API testing). */
const toolSkill = (tool) => { const id = String(tool).toLowerCase().trim().replace(/\s+/g, '-'); return Object.hasOwn(SKILLS, id) ? id : null; };

/** The level your own words state for a skill, or null. */
export function statedLevel(quote) {
  for (const [level, re] of LEVEL_WORDS) if (re.test(String(quote || ''))) return level;
  return null;
}

/**
 * @param {object} bank the résumé bank
 * @param {{ current?: object|null, now?: Date }} [opts] current = the profile in use, if any
 * @returns {{ profile: object, skills: object[], carried: object[], unmapped: string[], families: object[] }}
 *   skills: one row per skill with where it came from; carried: values taken from `current` (to
 *   confirm); unmapped: tools in your facts that job matching has no skill for yet.
 */
export function profileFromBank(bank, { current = null, now = new Date() } = {}) {
  const facts = [...usable(bank).values()].filter((f) => f.kind !== 'exclusion');
  const roles = new Map(confirmedRoles(bank).map((r) => [r.id, r]));
  const carried = [];
  const carry = (field, value, why) => { carried.push({ field, value, why }); return value; };

  // Skills: every matching skill a confirmed fact mentions, with the first fact as its evidence.
  const byId = new Map();
  for (const f of facts) {
    for (const id of findSkills(factText(f))) {
      const row = byId.get(id) || { id, facts: [], roleIds: new Set() };
      row.facts.push(f);
      if (f.roleId && roles.get(f.roleId)?.kind !== 'education') row.roleIds.add(f.roleId);
      byId.set(id, row);
    }
  }
  const skills = {};
  const rows = [];
  for (const [id, row] of [...byId].sort(([a], [b]) => a.localeCompare(b))) {
    // A level word counts only in a fact about this one skill ("Linux basics"), not one listing several.
    const stated = row.facts.filter((f) => findSkills(claimedText(f.source?.quote)).length === 1).map((f) => statedLevel(f.source?.quote)).find(Boolean) || null;
    const was = current?.skills?.[id];
    const level = stated || (LEVELS.includes(was?.level) ? was.level : 'basic');
    const levelFrom = stated ? 'your words' : was?.level ? 'current profile' : 'not stated';
    const years = Math.round([...row.roleIds].reduce((n, r) => n + roleYears(roles.get(r), now), 0) * 2) / 2;
    const evidence = plainQuote(row.facts[0].source?.quote || row.facts[0].claim).slice(0, MAX_EVIDENCE);
    skills[id] = { level, ...(years ? { years } : {}), evidence };
    rows.push({ id, level, levelFrom, years: years || null, evidence, factIds: row.facts.map((f) => f.id), was: was ? { level: was.level, years: was.years ?? null } : null });
    if (levelFrom === 'current profile') carry(`skills.${id}.level`, level, 'your résumé does not state a level');
  }
  // Skills only your current profile has: dropped, and listed so you can see why.
  const dropped = Object.keys(current?.skills || {}).filter((id) => !skills[id]);

  // Tools you confirmed that job matching has no skill for yet.
  const known = new Set(Object.keys(SKILLS));
  const unmapped = [...new Set(facts.flatMap((f) => f.tools || []))].filter((t) => !findSkills(t).some((id) => known.has(id))).sort();

  // Never claimed: tools your exclusions forbid, as matching skills, plus the current list.
  const gapIds = new Set([...excludedTools(bank)].map(toolSkill).filter(Boolean));
  for (const g of current?.gaps || []) if (!gapIds.has(g)) { gapIds.add(carry('gaps', g, 'in your current never-claim list')); }
  for (const g of gapIds) delete skills[g];

  // Role types, from your versions' target titles, in your current order where you have one.
  const families = [];
  for (const t of bank.tracks || []) {
    for (const title of [t.name, ...(t.targets || [])]) {
      const fam = classifyRole(title).family;
      if (fam && !families.some((x) => x.family === fam)) families.push({ family: fam, from: title });
    }
  }
  const order = current?.targetFamilies || [];
  families.sort((a, b) => (order.indexOf(a.family) + 1 || 99) - (order.indexOf(b.family) + 1 || 99));
  const targetFamilies = families.map((x) => x.family);
  for (const fam of order) if (!targetFamilies.includes(fam)) targetFamilies.push(carry('targetFamilies', fam, 'in your current profile; none of your versions aims at it'));
  // Your current order wins for every type, carried ones included.
  targetFamilies.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));

  // Education: a confirmed school that has ended by now.
  const nowKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const hasDegree = confirmedRoles(bank).some((r) => r.kind === 'education' && r.end && String(r.end).padEnd(7, '-12') <= nowKey);

  const profile = {
    targetFamilies,
    skills,
    gaps: [...gapIds].sort(),
    totalYears: yearsOfExperience(bank, now),
    hasDegree,
    hasClearance: current?.hasClearance === true ? carry('hasClearance', true, 'your résumé does not say') : false,
    eligibleLocations: current?.eligibleLocations?.length ? carry('eligibleLocations', current.eligibleLocations, 'where you will work is yours to say') : ['dfw', 'remote_us'],
    dealBreakers: current?.dealBreakers?.length ? carry('dealBreakers', current.dealBreakers, 'yours to say') : [],
    ...(current?.maxAgeDays ? { maxAgeDays: carry('maxAgeDays', current.maxAgeDays, 'yours to say') } : {}),
  };
  return { profile, skills: rows, dropped, carried, unmapped, families };
}
