// Where runtime data lives, and the settings file beside it.
// Code and data are kept apart so every release reads the same store: set CLEARLIST_DATA to a
// folder outside the code (the daily runner does); development defaults to <repo>/data.
// Seeds are not runtime data: they are versioned with the code and stay in <repo>/data/seeds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rejectRuleProblems, resolveRejectRules } from './matching/reject-rules.js';
import { ROLE_FAMILIES } from './sourcing/classify.js';

export const SEARCH_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];
export const SEARCH_FAMILIES = ROLE_FAMILIES.map(([id]) => id);

export const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function dataDir(env = process.env) {
  return path.resolve(env.CLEARLIST_DATA || path.join(repoRoot, 'data'));
}

/** A path inside the data folder, e.g. dataPath('logs', 'run.json'). */
export function dataPath(...parts) {
  return path.join(dataDir(), ...parts);
}

export const DEFAULT_SETTINGS = Object.freeze({
  // Local rotation: at most 14 backups and 200 MB in total, whichever comes first. copyTo is an
  // optional second folder (another drive); none by default.
  backup: Object.freeze({ keep: 14, maxMB: 200, copyTo: null }),
  // Jobs scoring at or above showAt are shown (when no filter hides them).
  matching: Object.freeze({ showAt: 60 }),
  search: Object.freeze({ eligibleLocations: null, targetFamilies: null, dealBreakers: null }),
  // The candidate profile the daily run matches against (kept outside Clearlist: personal data).
  profilePath: null,
});

/** Validate raw settings (as stored) and resolve them over the defaults. Throws on any problem. */
export function settingsFrom(raw, env = process.env, label = 'settings.json') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: must be a JSON object`);
  if (raw.backup !== undefined && (!raw.backup || typeof raw.backup !== 'object' || Array.isArray(raw.backup))) throw new Error(`${label}: backup must be an object`);
  const backup = { ...DEFAULT_SETTINGS.backup, ...(raw.backup || {}) };
  if (env.CLEARLIST_BACKUP_COPY) backup.copyTo = env.CLEARLIST_BACKUP_COPY;
  const matching = { ...DEFAULT_SETTINGS.matching, ...(raw.matching || {}) };
  const search = { ...DEFAULT_SETTINGS.search, ...(raw.search || {}) };
  const profilePath = env.CLEARLIST_PROFILE || (raw.profilePath ?? null);
  const problems = [
    ...backupProblems(backup),
    ...rejectRuleProblems(raw.rejectRules),
    ...matchingProblems(raw.matching, matching),
    ...searchProblems(raw.search, search),
    ...(profilePath !== null && (typeof profilePath !== 'string' || !profilePath.trim()) ? [`profilePath must be a file path or null (got ${JSON.stringify(profilePath)})`] : []),
  ];
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  return { ...raw, backup, matching, search, profilePath, rejectRules: resolveRejectRules(raw.rejectRules) };
}

/** Resolve editable search controls once, without changing the private evidence file. */
export function effectiveProfile(settings, profile) {
  const effective = { ...profile };
  for (const key of Object.keys(DEFAULT_SETTINGS.search)) {
    const value = settings.search?.[key];
    if (value !== null && value !== undefined) effective[key] = [...value];
  }
  return effective;
}

function searchProblems(raw, resolved) {
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) return ['search must be an object'];
  const errors = [];
  for (const key of Object.keys(raw || {})) if (!Object.hasOwn(DEFAULT_SETTINGS.search, key)) errors.push(`search.${key} is not a setting`);
  for (const key of Object.keys(DEFAULT_SETTINGS.search)) {
    const list = resolved[key];
    if (list === null) continue;
    if (!Array.isArray(list) || list.length > 30 || list.some((item) => typeof item !== 'string' || !item.trim() || item.length > 160) || new Set(list).size !== list.length) {
      errors.push(`search.${key} must be a unique list of up to 30 non-empty strings or null`);
      continue;
    }
    const allowed = key === 'eligibleLocations' ? SEARCH_LOCATIONS : key === 'targetFamilies' ? SEARCH_FAMILIES : null;
    if (allowed && list.some((item) => !allowed.includes(item))) errors.push(`search.${key} contains an unknown value`);
  }
  return errors;
}

function readRaw(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/**
 * Settings from <data>/settings.json merged over the defaults, then environment overrides.
 * A missing file is fine; a broken one is an error, so a typo never silently disables something.
 */
export function loadSettings({ dir = dataDir(), env = process.env } = {}) {
  const file = path.join(dir, 'settings.json');
  return settingsFrom(readRaw(file), env, file);
}

/**
 * Merge `patch` into the stored settings (top-level keys; objects merged one level deep), validate
 * the result exactly as loadSettings would, then write it atomically. On any problem it throws and
 * the file is left untouched. Keys it does not know are kept. Returns the resolved settings.
 */
export function saveSettings(patch, { dir = dataDir(), env = process.env } = {}) {
  const file = path.join(dir, 'settings.json');
  const raw = readRaw(file);
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const next = { ...raw };
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'rejectRules' && isObj(v) && isObj(raw.rejectRules)) {
      // Per rule: a patch for one setting of a rule keeps that rule's other stored settings.
      next.rejectRules = { ...raw.rejectRules };
      for (const [id, cfg] of Object.entries(v)) next.rejectRules[id] = isObj(cfg) && isObj(raw.rejectRules[id]) ? { ...raw.rejectRules[id], ...cfg } : cfg;
    } else {
      next[k] = isObj(v) && isObj(raw[k]) ? { ...raw[k], ...v } : v;
    }
  }
  // The file must be valid on its own, without environment overrides, or a later run without
  // them would fail to load it.
  settingsFrom(next, {}, file);
  const resolved = settingsFrom(next, env, file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return resolved;
}

/** The candidate profile named by settings, checked for the fields the engine needs. */
export function loadProfile(settings) {
  if (!settings.profilePath) throw new Error('no profile: set "profilePath" in settings.json or CLEARLIST_PROFILE');
  if (!fs.existsSync(settings.profilePath)) throw new Error(`profile not found: ${settings.profilePath}`);
  const profile = JSON.parse(fs.readFileSync(settings.profilePath, 'utf8'));
  const missing = ['targetFamilies', 'eligibleLocations', 'skills'].filter((k) => !profile[k]);
  if (missing.length) throw new Error(`profile ${settings.profilePath} is missing ${missing.join(', ')}`);
  return profile;
}

/** Bad backup limits would quietly delete backups, so they are rejected instead. */
function backupProblems({ keep, maxMB, copyTo }) {
  const out = [];
  if (!Number.isInteger(keep) || keep < 1) out.push(`backup.keep must be a whole number of at least 1 (got ${JSON.stringify(keep)})`);
  if (typeof maxMB !== 'number' || !(maxMB > 0)) out.push(`backup.maxMB must be a number above 0 (got ${JSON.stringify(maxMB)})`);
  if (copyTo !== null && (typeof copyTo !== 'string' || !copyTo.trim())) out.push(`backup.copyTo must be a folder path or null (got ${JSON.stringify(copyTo)})`);
  return out;
}

function matchingProblems(raw, { showAt }) {
  const out = [];
  if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) return ['matching must be an object'];
  for (const key of Object.keys(raw || {})) if (!Object.hasOwn(DEFAULT_SETTINGS.matching, key)) out.push(`matching.${key} is not a setting`);
  if (!Number.isInteger(showAt) || showAt < 0 || showAt > 100) out.push(`matching.showAt must be a whole number from 0 to 100 (got ${JSON.stringify(showAt)})`);
  return out;
}
