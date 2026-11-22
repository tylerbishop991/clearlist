// Record today's matching run in the store (match_results), for the daily page.
//   node scripts/match-run.mjs [--profile <profile.json>] [--db <sourcing.db>]
// The profile comes from --profile, else settings.json "profilePath" or CLEARLIST_PROFILE.
// Every open job from the last 90 days in any location is matched, so the page can say why each
// hidden one was hidden. Running it again the same day replaces that day's results.
// Exit codes: 0 ok, 1 failed, 2 no profile configured.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { dataPath, loadSettings, loadProfile, effectiveProfile } from '../server/config.js';
import { matchingContext } from '../server/matching/context.js';
import { runMatching } from '../server/matching/run.js';

const ALL_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];

const { values } = parseArgs({ options: { profile: { type: 'string' }, db: { type: 'string', default: dataPath('sourcing.db') } } });
let settings;
let profile;
try {
  settings = loadSettings();
  profile = loadProfile(values.profile ? { profilePath: values.profile } : settings);
} catch (err) {
  console.error(`match-run: ${err.message}`);
  process.exit(/no profile|profile not found/.test(err.message) ? 2 : 1);
}

let store;
try {
  store = openStore(values.db);
  const now = new Date().toISOString();
  const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90, allCopies: true, asOf: now });
  if (!jobs.length) {
    // An empty store (or a failed sourcing run) must not replace today's results with nothing.
    console.error('match-run: no open jobs in the store; keeping the existing results');
    process.exitCode = 1;
    throw Object.assign(new Error('no open jobs'), { quiet: true });
  }
  const run = runMatching(jobs, effectiveProfile(settings, profile), { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt });
  const saved = store.saveMatchRun(run.runDate, run.rows, { at: now, context: matchingContext(settings, profile) });
  if (saved.skipped) throw new Error('a newer matching run already completed; its results were retained');
  console.log(`match-run ${run.runDate}: ${jobs.length} jobs, ${run.counts.shown} shown, ${run.counts.hidden} hidden`);
  try {
    const summary = { runDate: run.runDate, at: now, jobs: jobs.length, ...run.counts, pruned: saved.pruned };
    fs.mkdirSync(dataPath('logs'), { recursive: true });
    fs.writeFileSync(dataPath('logs', `match-run-${run.runDate}.json`), JSON.stringify(summary, null, 2));
  } catch (err) {
    console.warn(`match-run: results saved, but the log could not be written: ${err.message}`);
  }
} catch (err) {
  if (!err.quiet) console.error(`match-run FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  store?.close();
}
