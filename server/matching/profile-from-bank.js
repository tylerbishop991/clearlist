// The job-matching profile, built from what you confirmed in your résumé bank (onboarding spec,
// step 4). Code only, no AI. A skill comes from the tools a confirmed fact's own words name (never
// in a denied clause), plus a few activity skills (manual testing, customer support...) named in
// what the fact claims; your words are its evidence. Years come from job dates; the degree from a
// finished degree; the never-claim list from your exclusions; role types from your versions.
//
// What your résumé can't say (where you'll work, deal-breakers, how old a posting may be, clearance,
// and a skill's level when your words don't give one) is carried from your current profile when
// there is one, and each carried value is listed so you can confirm it. Nothing here is saved:
// this builds a preview to compare against the profile in use.
import { SKILLS, findSkills } from './skills.js';
import { classifyRole } from '../sourcing/classify.js';
import { usable, confirmedRoles, excludedTools, excludedPhrases } from '../resume/facts.js';
import { namedTools } from '../resume/checks.js';
import { vocabFor } from '../resume/vocab.js';

const LEVELS = ['basic', 'intermediate', 'advanced'];
// Your own words for a level. Anything else is "not stated".
const LEVEL_WORDS = [
  ['advanced', /\b(advanced|expert)\b/i],
  ['intermediate', /\b(intermediate|proficient|working knowledge)\b/i],
  ['basic', /\b(basic|basics|familiar|familiarity|exposure|beginner)\b/i],
];
// Everyday words a posting's skill pattern also matches. On their own in your prose they claim
// nothing: "containers" on a loading dock is not Docker, "sales pipelines" not CI/CD, "cleaned
// windows" not Windows. A specific name beside them (Windows Server, DNS, OpenShift) still counts.
const EVERYDAY = new Set(['containers', 'container', 'pipelines', 'pipeline', 'networking', 'windows', 'monitoring', 'observability', 'ticketing', 'git', 'iac', 'elk', 'k6', 'rca', 'node', 'remedy', '.net', 'bash', 'confluence', 'jira service']);
const MAX_EVIDENCE = 300;
// Résumé tools job matching has no skill for, mapped to the skill they are (never the other way round).
const TOOL_SKILL = { clickhouse: 'sql', 'oracle sql': 'sql', postgres: 'sql', ssh: 'linux', putty: 'linux', bash: 'bash', zsh: 'bash', kibana: 'monitoring', splunk: 'monitoring', grafana: 'monitoring', servicenow: 'itsm', remedy: 'itsm', gitlab: 'git', bitbucket: 'git', 'aws eks': 'kubernetes', eks: 'kubernetes' };
// A skill you said you used only occasionally or a few times shows that you have it, not years of it.
const SELDOM = /\((?:occasionally|a few times)\)\.?\s*$/i;
const arr = (v) => (Array.isArray(v) ? v : []);

// A clause that denies something claims nothing: "had not used Jenkins", "neither Docker nor...",
// "unfamiliar with", "zero Terraform", "except Selenium", and whatever follows "rather than".
const NEGATION = /\b(?:not|never|no(?!-)|none|neither|nor|without|unfamiliar|zero|except|lacks?|lacking|yet to|\w+n't|cannot)\b/i;
const CONTRAST = /\b(?:rather than|instead of|other than|as opposed to)\b/i;
/** Only the parts of a text that claim something: negated clauses, lines under a negated heading, and contrasts dropped. */
export function claimedText(text) {
  const t = String(text || '').replace(/\*\*|__|`/g, '').replace(/[‘’]/g, "'").replace(/\b(e\.g|i\.e|etc|vs)\./gi, '$1');
  const out = [];
  let deniedHeading = false;
  for (const line of t.split('\n')) {
    if (!line.trim()) { deniedHeading = false; continue; }
    if (deniedHeading) continue;
    // A full stop ends a clause only when it isn't inside a word (ASP.NET, Node.js).
    // ", not Python" denies only what follows it: "Wrote SQL, not Python" still claims SQL.
    const clauses = line.split(/[;!?]|\.(?!\w)|,\s*(?:but|yet)\b|,\s*(?=(?:but )?not\b)/);
    for (const c of clauses) {
      const kept = c.split(CONTRAST)[0];
      if (kept.trim() && !NEGATION.test(kept)) out.push(kept);
    }
    if (/:\s*$/.test(line) && NEGATION.test(line)) deniedHeading = true;
  }
  return out.join('. ');
}
const has = (text, word) => new RegExp(`(?<![\\w#+.])${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w#+])`, 'i').test(text);
/** Your words, as plain text (Markdown emphasis removed). */
const plainQuote = (s) => String(s || '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
/** A matching skill that IS this tool (Selenium → selenium), not a broad one it belongs to (Postman → API testing). */
const toolSkill = (tool) => { const id = String(tool).toLowerCase().trim().replace(/\s+/g, '-'); return Object.hasOwn(SKILLS, id) ? id : null; };

/** The level your own words state, or null. */
export function statedLevel(text) {
  for (const [level, re] of LEVEL_WORDS) if (re.test(String(text || ''))) return level;
  return null;
}
/**
 * The level your words state for this skill: the level word must sit right beside the skill's name
 * ("Basic SQL", "SQL basics", "SQL (advanced)", "working knowledge of Python"), so "the Advanced
 * Analytics team" says nothing about SQL.
 */
export function levelFor(text, skillId) {
  const words = String(text || '').replace(/[()[\],]/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    // A level phrase can be two words ("working knowledge"): try the pair, then the single word.
    for (const n of [2, 1]) {
      const phrase = words.slice(i, i + n).join(' ');
      const level = LEVEL_WORDS.find(([, re]) => new RegExp(`^(?:${re.source.replace(/^\\b|\\b$/g, '')})$`, 'i').test(phrase))?.[0];
      if (!level) continue;
      const before = words[i - 1] || '';
      let j = i + n;
      if (/^(of|in|with)$/i.test(words[j] || '')) j += 1;
      const after = words[j] || '';
      if ([before, after].some((w) => findSkills(w).includes(skillId))) return level;
    }
  }
  return null;
}

/**
 * The matching skills one fact claims: tools its words name outside any denial, mapped to skills,
 * plus skills its claimed words name in specific terms (not everyday words). Nothing you excluded counts.
 */
function factSkills(f, vocab, excluded) {
  const said = [claimedText(f.claim), claimedText(f.source?.quote)].join('\n');
  let tools = [];
  try { tools = namedTools(f, vocab); } catch { tools = []; }
  const ids = new Set();
  for (const tool of new Set(tools)) {
    if (excluded.has(tool) || !has(said, tool) && !arr(vocab.aliases?.[tool]).some((a) => has(said, a))) continue;
    for (const id of findSkills(tool)) ids.add(id);
    // Tools the posting vocabulary has no name for, counted as the skill they are: ClickHouse is SQL work.
    const also = TOOL_SKILL[String(tool).toLowerCase()];
    if (also) ids.add(also);
  }
  const banned = [...excluded].flatMap((t) => [t, ...arr(vocab.aliases?.[t])]).map((x) => String(x).toLowerCase()).filter(Boolean);
  // A tool name in prose is the tool path's job (it knows case and denials); prose only adds skills named in other words.
  const toolWords = new Set(Object.values(vocab.aliases || {}).flat().map((x) => String(x).toLowerCase()));
  const wordIn = (h, b) => h === b || new RegExp(`(?<![\\w])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(h);
  for (const [id, re] of Object.entries(SKILLS)) {
    const hits = [...said.matchAll(new RegExp(re.source, 'gi'))].map((m) => m[0].toLowerCase().trim());
    if (hits.some((h) => !EVERYDAY.has(h) && !toolWords.has(h) && !banned.some((b) => wordIn(h, b)))) ids.add(id);
  }
  return [...ids];
}

const monthsOf = (s, end) => { const [y, m] = String(s).split('-').map(Number); return y * 12 + (m ? m - 1 : end ? 11 : 0); };
const validDate = (s) => typeof s === 'string' && /^\d{4}(-\d{2})?$/.test(s);
/** Years across these roles, overlaps counted once, nothing after `now`, end-exclusive like total years. */
function spanYears(roles, now) {
  const nowM = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const spans = roles.filter((r) => validDate(r?.start)).map((r) => [monthsOf(r.start, false), Math.min(nowM, validDate(r.end) ? monthsOf(r.end, true) : nowM)]).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  let total = 0, cs = null, ce = null;
  for (const [s, e] of spans) { if (ce == null || s > ce) { if (ce != null) total += ce - cs; cs = s; ce = e; } else ce = Math.max(ce, e); }
  if (ce != null) total += ce - cs;
  return Math.floor((total / 12) * 2) / 2;
}
// A finished degree, by its title: not coursework, a certificate or a bootcamp.
const DEGREE = /\b(b\.?s\.?|b\.?sc\.?|b\.?a\.?|bba|b\.?eng\.?|bachelor'?s?|master'?s?|m\.?s\.?|m\.?sc\.?|m\.?a\.?|m\.?ed\.?|m\.?eng\.?|mba|associate'?s? (?:degree|of)|a\.?a\.?s?\.?|ph\.?d\.?|doctorate|degree)(?=\W|$)/i;
const NOT_DEGREE = /\b(coursework|no degree|certificate|certification|bootcamp|incomplete|some college|in progress|toward|towards|did not|didn't|withdrew|attended|prep|course|diploma in)\b/i;

/**
 * @param {object} bank the résumé bank
 * @param {{ current?: object|null, now?: Date }} [opts] current = the profile in use, if any
 * @returns {{ profile: object, skills: object[], dropped: object[], carried: object[], unmapped: string[], families: object[] }}
 *   skills: one row per skill in the profile, with where it came from; dropped: skills the current
 *   profile has that this one doesn't, and why; carried: values taken from `current` (to confirm);
 *   unmapped: tools in your facts that job matching has no skill for yet.
 */
export function profileFromBank(bank, { current = null, now = new Date() } = {}) {
  const cur = current && typeof current === 'object' ? current : {};
  const vocab = vocabFor(bank);
  const facts = [...usable(bank).values()].filter((f) => f.kind !== 'exclusion');
  const roles = new Map(confirmedRoles(bank).map((r) => [r.id, r]));
  const carried = [];
  const carry = (field, value, why) => { carried.push({ field, value, why }); return value; };

  // Never claimed: skills that ARE a tool or phrase your exclusions rule out, plus the current list.
  const excluded = new Set([...excludedTools(bank)]);
  const gapIds = new Set([...excluded, ...excludedPhrases(bank)].map(toolSkill).filter(Boolean));
  for (const g of arr(cur.gaps)) if (typeof g === 'string' && Object.hasOwn(SKILLS, g) && !gapIds.has(g)) gapIds.add(carry('gaps', g, 'in your current never-claim list'));

  // Skills: every matching skill a confirmed fact claims, with the first such fact as evidence.
  const byId = new Map();
  for (const f of facts) {
    for (const id of factSkills(f, vocab, excluded)) {
      const row = byId.get(id) || { id, facts: [], roles: new Set() };
      row.facts.push(f);
      const role = roles.get(f.roleId);
      if (role && role.kind !== 'education' && !SELDOM.test(String(f.claim || ''))) row.roles.add(role);
      byId.set(id, row);
    }
  }
  const skills = {};
  const rows = [];
  const dropped = [];
  for (const [id, row] of [...byId].sort(([a], [b]) => a.localeCompare(b))) {
    if (gapIds.has(id)) { dropped.push({ id, why: 'on your never-claim list' }); continue; }
    // A level word counts only in a fact about this one skill ("Linux basics"), claim and quote alike.
    const one = (f) => [f.claim, f.source?.quote].every((t) => { const s = findSkills(claimedText(t)); return s.length === 1 && s[0] === id; });
    const stated = row.facts.filter(one).map((f) => levelFor(claimedText(f.source?.quote), id)).find(Boolean) || null;
    const was = cur.skills && typeof cur.skills === 'object' ? cur.skills[id] : null;
    const wasLevel = LEVELS.includes(was?.level) ? was.level : null;
    const level = stated || wasLevel || 'basic';
    const levelFrom = stated ? 'your words' : wasLevel ? 'current profile' : 'not stated';
    const years = spanYears([...row.roles], now);
    const evidence = plainQuote(row.facts[0].source?.quote || row.facts[0].claim).slice(0, MAX_EVIDENCE);
    skills[id] = { level, ...(years ? { years } : {}), evidence };
    rows.push({ id, level, levelFrom, years: years || null, evidence, factIds: row.facts.map((f) => f.id), was: was ? { level: was.level ?? null, years: was.years ?? null } : null });
    if (levelFrom === 'current profile') carry(`skills.${id}.level`, level, 'your résumé does not state a level');
  }
  // Skills only your current profile has, each with the reason it leaves.
  for (const id of Object.keys(cur.skills && typeof cur.skills === 'object' ? cur.skills : {})) {
    if (!skills[id] && !dropped.some((d) => d.id === id)) dropped.push({ id, why: gapIds.has(id) ? 'on your never-claim list' : 'no confirmed fact says so' });
  }

  // Tools you confirmed that job matching has no skill for yet.
  const unmapped = [...new Set(facts.flatMap((f) => arr(f.tools)))].filter((t) => typeof t === 'string' && !findSkills(t).length).sort();

  // Role types, from your versions' target titles, in your current order where you have one.
  const families = [];
  for (const t of arr(bank.tracks)) {
    if (!t || typeof t !== 'object') continue;
    for (const title of [t.name, ...arr(t.targets)]) {
      const fam = classifyRole(title).family;
      if (fam && !families.some((x) => x.family === fam)) families.push({ family: fam, from: title });
    }
  }
  const order = arr(cur.targetFamilies).filter((x) => typeof x === 'string');
  const targetFamilies = families.map((x) => x.family);
  for (const fam of order) if (!targetFamilies.includes(fam)) targetFamilies.push(carry('targetFamilies', fam, 'in your current profile; none of your versions aims at it'));
  // Your current order wins for every type, carried ones included.
  targetFamilies.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  families.sort((a, b) => targetFamilies.indexOf(a.family) - targetFamilies.indexOf(b.family));

  // Education: a confirmed degree (by its title) that has ended by now.
  const nowKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const finished = (r) => validDate(r.end) && (r.end.length === 4 ? `${r.end}-12` : r.end) <= nowKey;
  let hasDegree = confirmedRoles(bank).some((r) => r.kind === 'education' && finished(r) && DEGREE.test(`${r.title} `) && !NOT_DEGREE.test(r.title));
  if (!hasDegree && cur.hasDegree === true) hasDegree = carry('hasDegree', true, 'your current profile says yes; no confirmed finished degree shows it');

  let totalYears = 0;
  // Whole years across your jobs, overlaps once, nothing counted past today.
  try { totalYears = Math.floor(spanYears(confirmedRoles(bank).filter((r) => r.kind !== 'education'), now)); } catch { totalYears = 0; }
  if (!Number.isFinite(totalYears)) totalYears = 0;

  const profile = {
    targetFamilies,
    skills,
    gaps: [...gapIds].sort(),
    totalYears,
    hasDegree,
    hasClearance: cur.hasClearance === true ? carry('hasClearance', true, 'your résumé does not say') : false,
    eligibleLocations: arr(cur.eligibleLocations).length ? carry('eligibleLocations', [...cur.eligibleLocations], 'where you will work is yours to say') : ['dfw', 'remote_us'],
    dealBreakers: arr(cur.dealBreakers).length ? carry('dealBreakers', [...cur.dealBreakers], 'yours to say') : [],
    ...(Number.isFinite(cur.maxAgeDays) ? { maxAgeDays: carry('maxAgeDays', cur.maxAgeDays, 'yours to say') } : {}),
  };
  return { profile, skills: rows, dropped, carried, unmapped, families };
}
