// The profile Clearlist owns (roadmap 4.1): a copy in the data folder that you edit in the app, with
// every saved version kept. "Make it Clearlist's own" copies the profile named in settings into
// <data>/profile.json, keeps that as version 1 and points settings at it, so the daily run and every
// page read the same file as before. The original file is never changed.
// Versions live beside it as <data>/profile-versions/0001.json ... and are never edited or removed.
import fs from 'node:fs';
import path from 'node:path';
import { loadSettings, saveSettings } from './config.js';
import { SKILL_NAMES } from './matching/summary.js';
import { ROLE_FAMILIES } from './sourcing/classify.js';

export const LEVELS = ['basic', 'intermediate', 'advanced'];
export const FAMILIES = ROLE_FAMILIES.map(([id]) => id);
export const PLACES = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us'];
const EVIDENCE_MAX = 500;
const NOTE_MAX = 200;
const MAX_SKILLS = 60;

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const text = (v, max) => (typeof v === 'string' ? Array.from(v.replace(/\0/g, '').trim()).slice(0, max).join('') : '');

/**
 * The editable part of a profile, checked strictly: known skills with a level, optional years and
 * evidence; total years; degree and clearance; role families and places from the known lists.
 * Anything else in the stored profile (gaps, deal-breakers, age limits, comments) is kept as it was.
 */
export function validateDraft(draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw bad('the profile must be an object');
  const out = {};
  if (!draft.skills || typeof draft.skills !== 'object' || Array.isArray(draft.skills)) throw bad('skills must be an object of skill → { level, years, evidence }');
  const ids = Object.keys(draft.skills);
  if (ids.length > MAX_SKILLS) throw bad(`at most ${MAX_SKILLS} skills`);
  out.skills = {};
  for (const id of ids) {
    if (!Object.hasOwn(SKILL_NAMES, id)) throw bad(`unknown skill "${String(id).slice(0, 40)}"`);
    const s = draft.skills[id];
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw bad(`${SKILL_NAMES[id]}: expected { level, years, evidence }`);
    if (!LEVELS.includes(s.level)) throw bad(`${SKILL_NAMES[id]}: level is basic, intermediate or advanced`);
    const skill = { level: s.level };
    if (s.years !== undefined && s.years !== null && s.years !== '') {
      const y = Number(s.years);
      if (typeof s.years === 'boolean' || !Number.isFinite(y) || y < 0 || y > 50) throw bad(`${SKILL_NAMES[id]}: years is a number from 0 to 50`);
      skill.years = Math.round(y * 10) / 10;
    }
    if (s.evidence !== undefined && s.evidence !== null && typeof s.evidence !== 'string') throw bad(`${SKILL_NAMES[id]}: evidence must be text`);
    const ev = text(s.evidence, EVIDENCE_MAX);
    if (ev) skill.evidence = ev;
    out.skills[id] = skill;
  }
  const y = Number(draft.totalYears);
  if (draft.totalYears === undefined || draft.totalYears === null || draft.totalYears === '' || typeof draft.totalYears === 'boolean' || !Number.isFinite(y) || y < 0 || y > 60) throw bad('years of work is a number from 0 to 60');
  out.totalYears = Math.round(y * 10) / 10;
  for (const k of ['hasDegree', 'hasClearance']) {
    if (typeof draft[k] !== 'boolean') throw bad(`${k === 'hasDegree' ? 'degree' : 'clearance'} is yes or no`);
    out[k] = draft[k];
  }
  for (const [k, allowed, what] of [['targetFamilies', FAMILIES, 'role'], ['eligibleLocations', PLACES, 'place']]) {
    const v = draft[k];
    if (!Array.isArray(v) || !v.length) throw bad(`choose at least one ${what}`);
    const bad1 = v.find((x) => !allowed.includes(x));
    if (bad1 !== undefined) throw bad(`unknown ${what} "${String(bad1).slice(0, 40)}"`);
    out[k] = [...new Set(v)];
  }
  return out;
}

export function profileStore({ dir, env = process.env }) {
  const ownPath = path.join(dir, 'profile.json');
  const versionsDir = path.join(dir, 'profile-versions');
  const writeAtomic = (file, obj) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`);
    fs.renameSync(tmp, file);
  };
  const versionFiles = () => (fs.existsSync(versionsDir) ? fs.readdirSync(versionsDir).filter((f) => /^\d{4}\.json$/.test(f)).sort() : []);
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const settings = () => loadSettings({ dir, env });
  const owned = () => {
    const p = settings().profilePath;
    return !!p && path.resolve(p) === path.resolve(ownPath) && fs.existsSync(ownPath);
  };
  // A version records the whole profile as saved, when, and why.
  function addVersion(profile, note, at) {
    const n = versionFiles().length + 1;
    if (n > 9999) throw bad('too many profile versions');
    const file = path.join(versionsDir, `${String(n).padStart(4, '0')}.json`);
    if (fs.existsSync(file)) throw new Error(`profile version ${n} already exists`);
    writeAtomic(file, { version: n, at, note: text(note, NOTE_MAX) || null, profile });
    return n;
  }

  /** Is the profile Clearlist's own yet, where it is read from, and how many versions there are. */
  function status() {
    const p = settings().profilePath;
    return { owned: owned(), path: p, ownPath, versions: versionFiles().length };
  }

  /**
   * Copy the profile named in settings into the data folder as version 1 and point settings at it.
   * Idempotent: once owned, it does nothing. The source file is only read.
   */
  function adopt({ at = new Date().toISOString() } = {}) {
    if (owned()) return status();
    const src = settings().profilePath;
    if (!src) throw bad('no profile to copy: set a profile file in settings first');
    if (!fs.existsSync(src)) throw bad(`the profile file was not found: ${src}`);
    let profile;
    try { profile = readJson(src); } catch { throw bad('the profile file is not valid JSON'); }
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw bad('the profile file must hold an object');
    if (fs.existsSync(ownPath) && path.resolve(src) !== path.resolve(ownPath)) throw bad(`${ownPath} already exists; move it aside first`);
    writeAtomic(ownPath, profile);
    addVersion(profile, `Copied from ${src}`, at);
    saveSettings({ profilePath: ownPath }, { dir, env: {} });
    return status();
  }

  /** The current owned profile. */
  function current() {
    if (!owned()) throw bad("make the profile Clearlist's own before editing it");
    return readJson(ownPath);
  }

  /** The edited profile a draft would produce (validated), without saving anything. */
  function apply(draft) {
    return { ...current(), ...validateDraft(draft) };
  }

  /** Save a draft as the new current profile and a new version. Returns { version, profile }. */
  function save(draft, { note = null, at = new Date().toISOString() } = {}) {
    const next = apply(draft);
    // A profile that already lived here (no versions yet): keep what it was as version 1 first.
    if (!versionFiles().length) addVersion(current(), 'As it was before editing', at);
    const version = addVersion(next, note || 'Edited in Clearlist', at);
    writeAtomic(ownPath, next);
    return { version, profile: next };
  }

  /** Every version, newest first: number, when, why, and how many skills it had. */
  function versions() {
    return versionFiles().reverse().map((f) => {
      const v = readJson(path.join(versionsDir, f));
      return { version: v.version, at: v.at, note: v.note, skills: Object.keys(v.profile?.skills || {}).length };
    });
  }

  /** Make an earlier version current again, as a new version (history only grows). */
  function restore(n, { at = new Date().toISOString() } = {}) {
    if (!owned()) throw bad("make the profile Clearlist's own first");
    if (!Number.isSafeInteger(n) || n < 1) throw bad('which version?');
    const file = path.join(versionsDir, `${String(n).padStart(4, '0')}.json`);
    if (!fs.existsSync(file)) throw bad(`there is no version ${n}`);
    const { profile } = readJson(file);
    const version = addVersion(profile, `Restored version ${n}`, at);
    writeAtomic(ownPath, profile);
    return { version, profile };
  }

  return { status, adopt, current, apply, save, versions, restore, ownPath };
}
