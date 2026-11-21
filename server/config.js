// Where runtime data lives, and the optional settings file beside it.
// Code and data are kept apart so every release reads the same store: set CLEARLIST_DATA to a
// folder outside the code (the daily runner does); development defaults to <repo>/data.
// Seeds are not runtime data: they are versioned with the code and stay in <repo>/data/seeds.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rejectRuleProblems, resolveRejectRules } from './matching/reject-rules.js';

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
});

/**
 * Settings from <data>/settings.json merged over the defaults, then environment overrides.
 * A missing file is fine; a broken one is an error, so a typo never silently disables a backup copy.
 */
export function loadSettings({ dir = dataDir(), env = process.env } = {}) {
  const file = path.join(dir, 'settings.json');
  const fromFile = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const backup = { ...DEFAULT_SETTINGS.backup, ...(fromFile.backup || {}) };
  if (env.CLEARLIST_BACKUP_COPY) backup.copyTo = env.CLEARLIST_BACKUP_COPY;
  const problems = [...settingsProblems(backup), ...rejectRuleProblems(fromFile.rejectRules)];
  if (problems.length) throw new Error(`${file}: ${problems.join('; ')}`);
  return { ...fromFile, backup, rejectRules: resolveRejectRules(fromFile.rejectRules) };
}

/** Bad backup limits would quietly delete backups, so they are rejected instead. */
function settingsProblems({ keep, maxMB, copyTo }) {
  const out = [];
  if (!Number.isInteger(keep) || keep < 1) out.push(`backup.keep must be a whole number of at least 1 (got ${JSON.stringify(keep)})`);
  if (typeof maxMB !== 'number' || !(maxMB > 0)) out.push(`backup.maxMB must be a number above 0 (got ${JSON.stringify(maxMB)})`);
  if (copyTo !== null && (typeof copyTo !== 'string' || !copyTo.trim())) out.push(`backup.copyTo must be a folder path or null (got ${JSON.stringify(copyTo)})`);
  return out;
}
