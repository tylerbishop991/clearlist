// Where runtime data lives, and the settings file beside it.
// Code and data are kept apart so every release reads the same store: set CLEARLIST_DATA to a
// folder outside the code (the daily runner does); development defaults to <repo>/data.
// Seeds are not runtime data: they are versioned with the code and stay in <repo>/data/seeds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rejectRuleProblems, resolveRejectRules } from './matching/reject-rules.js';
import { PROVIDERS } from './resume/llm.js';

const ALLOWED_AI_PROVIDERS = new Set(['auto', 'plan', 'api', ...PROVIDERS.map((p) => p.id)]);

/** Loads KEY=VALUE pairs from a .env file into `env` without overwriting variables already set. */
export function loadDotEnv(file, env = process.env) {
  if (!file || !fs.existsSync(file)) return env;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (env[key] === undefined || env[key] === '') env[key] = val;
  }
  return env;
}

export const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function dataDir(env = process.env) {
  return path.resolve(env.CLEARLIST_DATA || path.join(repoRoot, 'data'));
}

/**
 * Why a data folder must not be used, or null. OneDrive is refused (auto-apply plan H): the store,
 * screenshots and application records would be copied to the cloud and synced mid-write.
 * Checked against the OneDrive folders Windows names in the environment, and any path segment
 * called "OneDrive" or "OneDrive - <organisation>".
 */
export function dataDirProblem(dir, env = process.env) {
  const norm = (p) => String(p).replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  // Follow junctions and symlinks in the deepest part of the path that exists, so a link into
  // OneDrive is caught even when the folder itself is not created yet.
  let real = path.resolve(String(dir));
  for (let head = real, tail = ''; ; ) {
    try { real = path.join(fs.realpathSync.native(head), tail); break; } catch { /* go up */ }
    const up = path.dirname(head);
    if (up === head) break;
    tail = path.join(path.basename(head), tail);
    head = up;
  }
  const d = norm(real);
  const roots = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter(Boolean).map(norm);
  const inRoot = roots.some((r) => d === r || d.startsWith(`${r}/`));
  const segment = d.split('/').some((s) => s === 'onedrive' || s.startsWith('onedrive - '));
  if (!inRoot && !segment) return null;
  return `Clearlist's data folder (${dir}) is inside OneDrive. Keep it out of synced folders: set CLEARLIST_DATA to a local folder such as %LOCALAPPDATA%\\Clearlist, move the data there, and start again.`;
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
  // The candidate profile the daily run matches against (kept outside Clearlist: personal data).
  profilePath: null,
  // Where the profile in use comes from: 'file' (profilePath) or 'resume' (your résumé facts and
  // What you want, falling back to the file). See server/active-profile.js.
  profileSource: 'file',
  // Which LLM provider powers the Résumés & Tuning agents ('auto' probes signed-in CLIs and API keys).
  ai: Object.freeze({ provider: 'auto', model: null, baseUrl: null }),
});

/** Validate raw settings (as stored) and resolve them over the defaults. Throws on any problem. */
export function settingsFrom(raw, env = process.env, label = 'settings.json') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: must be a JSON object`);
  if (raw.backup !== undefined && (!raw.backup || typeof raw.backup !== 'object' || Array.isArray(raw.backup))) throw new Error(`${label}: backup must be an object`);
  const backup = { ...DEFAULT_SETTINGS.backup, ...(raw.backup || {}) };
  if (env.CLEARLIST_BACKUP_COPY) backup.copyTo = env.CLEARLIST_BACKUP_COPY;
  const matching = { ...DEFAULT_SETTINGS.matching, ...(raw.matching || {}) };
  const ai = resolveAi(raw.ai);
  const profilePath = env.CLEARLIST_PROFILE || (raw.profilePath ?? null);
  const problems = [
    ...backupProblems(backup),
    ...rejectRuleProblems(raw.rejectRules),
    ...matchingProblems(raw.matching, matching),
    ...aiProblems(raw.ai, ai),
    ...(profilePath !== null && (typeof profilePath !== 'string' || !profilePath.trim()) ? [`profilePath must be a file path or null (got ${JSON.stringify(profilePath)})`] : []),
    ...(raw.profileSource !== undefined && !['file', 'resume'].includes(raw.profileSource) ? [`profileSource must be "file" or "resume" (got ${JSON.stringify(raw.profileSource)})`] : []),
  ];
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  return { ...raw, backup, matching, ai, profilePath, rejectRules: resolveRejectRules(raw.rejectRules) };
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

function resolveAi(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_SETTINGS.ai };
  const trimOrNull = (v) => (typeof v === 'string' ? (v.trim() || null) : v ?? null);
  return {
    provider: typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : (raw.provider ?? DEFAULT_SETTINGS.ai.provider),
    model: trimOrNull(raw.model),
    baseUrl: trimOrNull(raw.baseUrl),
  };
}

function aiProblems(raw, ai) {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['ai must be an object'];
  const out = [];
  for (const key of Object.keys(raw)) if (!Object.hasOwn(DEFAULT_SETTINGS.ai, key)) out.push(`ai.${key} is not a setting`);
  if (typeof ai.provider !== 'string' || !ALLOWED_AI_PROVIDERS.has(ai.provider)) {
    out.push(`ai.provider must be a known provider (got ${JSON.stringify(ai.provider)})`);
  }
  if (ai.model !== null && (typeof ai.model !== 'string' || ai.model.length > 120)) {
    out.push('ai.model must be a model name up to 120 characters or null');
  }
  if (ai.baseUrl !== null && (typeof ai.baseUrl !== 'string' || ai.baseUrl.length > 300 || !/^https?:\/\/[^\s]+$/i.test(ai.baseUrl))) {
    out.push('ai.baseUrl must be an http:// or https:// URL up to 300 characters or null');
  }
  return out;
}
