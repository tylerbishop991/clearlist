// Record today's matching run in the store (match_results), for the daily page.
//   node scripts/match-run.mjs [--profile <profile.json>] [--db <sourcing.db>]
// The profile comes from --profile, else the profile in use (server/active-profile.js): your résumé
// and What you want when settings say so, else settings.json "profilePath" or CLEARLIST_PROFILE.
// Every open job from the last 90 days in any location is matched, so the page can say why each
// hidden one was hidden. Running it again the same day replaces that day's results.
// Exit codes: 0 ok, 1 failed, 2 no profile configured.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { dataPath, dataDir, loadSettings, loadProfile } from '../server/config.js';
import { activeProfile } from '../server/active-profile.js';
import { runMatching } from '../server/matching/run.js';
import { activeLearned } from '../server/matching/traits.js';

const ALL_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];

const { values } = parseArgs({ options: { profile: { type: 'string' }, db: { type: 'string', default: dataPath('sourcing.db') } } });
let settings;
let profile;
let source = 'file', fallback = null;
try {
  settings = loadSettings();
  if (values.profile) profile = loadProfile({ profilePath: values.profile });
  else {
    const a = activeProfile({ dir: dataDir(), settings });
    if (!a.profile) throw new Error(a.problem || 'no profile');
    ({ profile, source, fallback } = a);
    if (fallback) console.warn(`match-run: using the profile file because: ${fallback.reason}`);
  }
} catch (err) {
  console.error(`match-run: ${err.message}`);
  process.exit(/no profile|profile not found/.test(err.message) ? 2 : 1);
}

let store;
try {
  store = openStore(values.db);
  const now = new Date().toISOString();
  // Stored rows keep the class they were read with: bring them up to the current classifier first.
  const moved = store.reclassifyLocations();
  if (moved.length) console.log(`match-run: ${moved.length} job location(s) reclassified`);
  const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90 });
  if (!jobs.length) {
    // An empty store (or a failed sourcing run) must not replace today's results with nothing.
    console.error('match-run: no open jobs in the store; keeping the existing results');
    process.exitCode = 1;
    throw Object.assign(new Error('no open jobs'), { quiet: true });
  }
  const run = runMatching(jobs, profile, { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt, learned: activeLearned(settings) });
  const saved = store.saveMatchRun(run.runDate, run.rows, { at: now });
  console.log(`match-run ${run.runDate}: ${jobs.length} jobs, ${run.counts.shown} shown, ${run.counts.hidden} hidden`);
  try {
    const summary = { runDate: run.runDate, at: now, jobs: jobs.length, ...run.counts, pruned: saved.pruned, profileSource: source, profileFallback: fallback?.reason || null };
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
