// What you want (onboarding spec, step 4): the part of your matching profile only you can say.
// Role types in order, places, clearance, pay floor, titles to avoid, deal-breakers, how old a
// posting may be, and a level for each skill your résumé names without one. Your skills, years and
// degree come from your confirmed résumé facts (profile-from-bank.js); this never adds a skill.
import { FAMILIES, PLACES, LEVELS } from '../profile-store.js';
import { SKILL_NAMES } from './summary.js';

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const clean = (v) => (typeof v === 'string' ? Array.from(v.replace(/\0/g, '').replace(/\s+/g, ' ').trim()).join('') : '');

/** A list of short phrases: trimmed, deduplicated ignoring case, each min..max characters, at most `cap`. */
function phrases(v, what, { min, max, cap }) {
  if (v == null || v === '') return [];
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : null;
  if (!list) throw bad(`${what}: one per line`);
  const seen = new Set(), out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') throw bad(`${what}: each one is text`);
    const p = clean(raw);
    if (!p) continue;
    if (p.length < min || p.length > max) throw bad(`${what}: "${p.slice(0, 40)}" must be ${min} to ${max} characters`);
    if (seen.has(p.toLowerCase())) continue;
    seen.add(p.toLowerCase());
    out.push(p);
  }
  if (out.length > cap) throw bad(`${what}: at most ${cap}`);
  return out;
}

/** Checks What you want strictly. Returns the clean record (without confirmedAt). */
export function validateWants(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('what you want must be an object');
  const out = { version: 1 };
  for (const [k, allowed, what] of [['targetFamilies', FAMILIES, 'role type'], ['eligibleLocations', PLACES, 'place']]) {
    const v = raw[k];
    if (!Array.isArray(v) || !v.length) throw bad(`choose at least one ${what}`);
    const unknown = v.find((x) => !allowed.includes(x));
    if (unknown !== undefined) throw bad(`unknown ${what} "${String(unknown).slice(0, 40)}"`);
    out[k] = [...new Set(v)];
  }
  if (typeof raw.hasClearance !== 'boolean') throw bad('clearance is yes or no');
  out.hasClearance = raw.hasClearance;
  if (raw.payFloor == null || raw.payFloor === '') out.payFloor = null;
  else {
    // "60,000", "$60k", "60000.00", "60 000", "60k a year": all 60,000.
    const t = String(raw.payFloor).trim().toLowerCase().replace(/[$,\s]/g, '').replace(/(\/|per|a)?(yr|year|annum|annually)$/, '');
    const m = typeof raw.payFloor === 'number' ? [null, String(raw.payFloor), ''] : t.match(/^(\d+(?:\.\d+)?)(k?)$/);
    const n = m ? Math.round(Number(m[1]) * (m[2] ? 1000 : 1)) : NaN;
    if (!Number.isInteger(n) || n < 20000 || n > 400000) throw bad('pay floor is a yearly amount from 20,000 to 400,000, or empty');
    out.payFloor = n;
  }
  out.avoidTitles = phrases(raw.avoidTitles, 'titles to avoid', { min: 2, max: 60, cap: 30 });
  // The engine matches deal-breakers anywhere in a posting, so a very short one would hide almost everything.
  out.dealBreakers = phrases(raw.dealBreakers, 'deal-breakers', { min: 2, max: 80, cap: 30 });
  const age = typeof raw.maxAgeDays === 'number' ? raw.maxAgeDays : /^\s*\d+\s*$/.test(String(raw.maxAgeDays ?? '')) ? Number(raw.maxAgeDays) : NaN;
  if (!Number.isInteger(age) || age < 1 || age > 90) throw bad('oldest posting is a whole number of days from 1 to 90');
  out.maxAgeDays = age;
  const levels = raw.skillLevels ?? {};
  if (typeof levels !== 'object' || Array.isArray(levels)) throw bad('skill levels must be an object of skill → level');
  out.skillLevels = {};
  for (const [id, level] of Object.entries(levels)) {
    if (!Object.hasOwn(SKILL_NAMES, id)) throw bad(`unknown skill "${String(id).slice(0, 40)}"`);
    if (!LEVELS.includes(level)) throw bad(`${SKILL_NAMES[id]}: level is basic, intermediate or advanced`);
    out.skillLevels[id] = level;
  }
  return out;
}

/**
 * The profile with What you want laid over it, as a new object. A skill level you set applies only
 * where your résumé's own words don't state one; your words always win.
 * @param {object} profile from profileFromBank
 * @param {object[]} rows profileFromBank's skill rows (levelFrom per skill)
 * @param {object} wants a validated What you want
 */
export function applyWants(profile, rows, wants) {
  const skills = {};
  const said = new Map(rows.map((r) => [r.id, r.levelFrom]));
  for (const [id, s] of Object.entries(profile.skills || {})) {
    const own = said.get(id) === 'your words';
    skills[id] = { ...s, level: !own && wants.skillLevels?.[id] ? wants.skillLevels[id] : s.level };
  }
  const out = {
    ...profile,
    skills,
    targetFamilies: [...wants.targetFamilies],
    eligibleLocations: [...wants.eligibleLocations],
    hasClearance: wants.hasClearance,
    dealBreakers: [...wants.dealBreakers],
    avoidTitles: [...wants.avoidTitles],
    maxAgeDays: wants.maxAgeDays,
  };
  if (wants.payFloor) out.payFloor = wants.payFloor; else delete out.payFloor;
  return out;
}

/**
 * A first draft of What you want, for the form only (nothing is used until you save it): role types
 * from your versions' titles and your current profile, the rest from your current profile.
 * @param {object} built profileFromBank's result (built with your current profile, if any)
 * @param {object|null} fileProfile the profile in use from the old file, if any
 */
export function seedWants(built, fileProfile = null) {
  const f = fileProfile && typeof fileProfile === 'object' ? fileProfile : {};
  const fam = [...new Set([...(Array.isArray(f.targetFamilies) ? f.targetFamilies : []), ...built.families.map((x) => x.family)])].filter((x) => FAMILIES.includes(x));
  const places = (Array.isArray(f.eligibleLocations) ? f.eligibleLocations : []).filter((x) => PLACES.includes(x));
  const skillLevels = {};
  for (const r of built.skills) if (r.levelFrom !== 'your words' && LEVELS.includes(f.skills?.[r.id]?.level)) skillLevels[r.id] = f.skills[r.id].level;
  return {
    version: 1,
    targetFamilies: fam,
    eligibleLocations: places.length ? places : ['dfw', 'remote_us'],
    hasClearance: f.hasClearance === true,
    payFloor: null,
    avoidTitles: [],
    dealBreakers: (Array.isArray(f.dealBreakers) ? f.dealBreakers : []).filter((x) => typeof x === 'string' && x.trim().length >= 2 && x.trim().length <= 80),
    maxAgeDays: Number.isInteger(f.maxAgeDays) && f.maxAgeDays >= 1 && f.maxAgeDays <= 90 ? f.maxAgeDays : 45,
    skillLevels,
  };
}
