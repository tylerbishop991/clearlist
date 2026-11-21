// Run the matching engine over the open jobs in the store and print what would be shown and why.
// Read-only: nothing is written back yet.
//   node scripts/match-report.mjs --profile <profile.json> [--db data/sourcing.db] [--top 10] [--rules]
// Reject rules come from <data>/settings.json "rejectRules"; --rules prints their before/after effect.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { matchJob } from '../server/matching/engine.js';
import { dataPath, loadSettings } from '../server/config.js';
import { REJECT_RULES } from '../server/matching/reject-rules.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    profile: { type: 'string' },
    db: { type: 'string', default: dataPath('sourcing.db') },
    top: { type: 'string', default: '10' },
    rules: { type: 'boolean', default: false },
  },
});
if (!values.profile) {
  console.error('usage: node scripts/match-report.mjs --profile <profile.json> [--db <sourcing.db>] [--top 10]');
  process.exit(2);
}

const profile = JSON.parse(fs.readFileSync(values.profile, 'utf8'));
const store = openStore(values.db);
// Every open job from the last 90 days, any location, so location filtering shows up as a reason.
const jobs = store.openJobs({ locClasses: ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'], maxAgeDays: 90 });
store.close();

const now = new Date().toISOString();
const { rejectRules } = loadSettings();
const results = jobs.map((job) => ({ job, m: matchJob(job, profile, { now, rejectRules }) }));

if (values.rules) {
  // Before = every rule off, after = current settings; per rule, how many jobs it matches (with
  // all rules forced on) and how many come back if only that rule is switched off.
  const allOff = Object.fromEntries(REJECT_RULES.map((r) => [r.id, { ...rejectRules[r.id], enabled: false }]));
  const allOn = Object.fromEntries(REJECT_RULES.map((r) => [r.id, { ...rejectRules[r.id], enabled: true }]));
  const shownWith = (rules) => jobs.filter((job) => matchJob(job, profile, { now, rejectRules: rules }).status === 'shown');
  const before = shownWith(allOff);
  console.log('Reject rules (settings.json): before = all off, after = current settings');
  console.log(`  shown before ${before.length}, after ${results.filter((r) => r.m.status === 'shown').length}\n`);
  console.log(`  ${'rule'.padEnd(16)}${'on'.padEnd(5)}${'matches'.padStart(8)}${'hides alone'.padStart(13)}  examples`);
  const matched = {};
  for (const job of jobs) {
    for (const id of matchJob(job, profile, { now, rejectRules: allOn }).rejectedBy) (matched[id] ||= []).push(job.title);
  }
  for (const r of REJECT_RULES) {
    const without = { ...rejectRules, [r.id]: { ...rejectRules[r.id], enabled: false } };
    const alone = shownWith(without).length - results.filter((x) => x.m.status === 'shown').length;
    const ex = (matched[r.id] || []).slice(0, 2).join('; ');
    console.log(`  ${r.id.padEnd(16)}${(rejectRules[r.id].enabled ? 'yes' : 'no').padEnd(5)}${String(matched[r.id]?.length || 0).padStart(8)}${String(alone).padStart(13)}  ${ex.slice(0, 90)}`);
  }
  console.log('');
}
const shown = results.filter((r) => r.m.status === 'shown').sort((a, b) => b.m.score - a.m.score);
const hiddenBy = {};
for (const r of results.filter((x) => x.m.status === 'hidden')) {
  const key = r.m.reasons[0].replace(/:.*$/, '').replace(/^posted \d+ days ago$/, 'too old').replace(/^score \d+ is below \d+$/, 'score below threshold').replace(/^.* is a staffing agency$/, 'staffing agency');
  hiddenBy[key] = (hiddenBy[key] || 0) + 1;
}

console.log(`${jobs.length} open jobs checked: ${shown.length} shown, ${jobs.length - shown.length} hidden`);
console.log('Hidden, by first reason:');
for (const [k, n] of Object.entries(hiddenBy).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${k}`);
console.log(`\nTop ${values.top} shown:`);
for (const { job, m } of shown.slice(0, Number(values.top))) {
  console.log(`\n  ${m.score}${m.confidence === 'limited' ? ' (limited details)' : ''}  ${job.title}, ${job.company} (${job.location})`);
  for (const s of m.shownBecause) console.log(`      + ${s.slice(0, 150)}`);
  for (const w of m.watchOut.slice(0, 3)) console.log(`      ! ${w.slice(0, 150)}`);
}
