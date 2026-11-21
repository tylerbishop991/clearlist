// Compare the matching engine with your labels from the labelling page. Read-only.
//   node scripts/label-report.mjs --profile <profile.json> [--db data/sourcing.db]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { matchJob, SHOW_AT, ENGINE_VERSION } from '../server/matching/engine.js';
import { compare } from '../server/matching/eval.js';
import { dataPath, loadSettings } from '../server/config.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    profile: { type: 'string' },
    db: { type: 'string', default: dataPath('sourcing.db') },
    dir: { type: 'string', default: dataPath('labels') },
  },
});
if (!values.profile) {
  console.error('usage: node scripts/label-report.mjs --profile <profile.json> [--db <sourcing.db>]');
  process.exit(2);
}

const profile = JSON.parse(fs.readFileSync(values.profile, 'utf8'));
const labels = JSON.parse(fs.readFileSync(path.join(values.dir, 'labels.json'), 'utf8'));
const sample = JSON.parse(fs.readFileSync(path.join(values.dir, 'sample.json'), 'utf8'));
// Any state: a labelled job that has since closed still tells us about the engine.
const store = openStore(values.db);
const jobs = store.jobsByDedupeKeys(sample.keys);
store.close();
// Score as of the day the sample was taken, so age filters match what you saw.
const results = jobs.map((j) => ({ key: j.dedupe_key, title: j.title, company: j.company, ...matchJob(j, profile, { now: sample.createdAt, rejectRules: loadSettings().rejectRules }) }));
const r = compare(labels, results);

console.log(`Engine v${ENGINE_VERSION}, show line ${SHOW_AT}. ${r.labelled} labelled: ${r.counts.apply} apply, ${r.counts.maybe} maybe, ${r.counts.no} no.`);
console.log(`Precision ${r.precision ?? '-'}%: of the jobs the engine would show, the share you'd consider.`);
console.log(`Recall ${r.recall ?? '-'}%: of the jobs you'd consider, the share the engine would show.`);
console.log(`Average score by your label: apply ${r.meanScore.apply ?? '-'}, maybe ${r.meanScore.maybe ?? '-'}, no ${r.meanScore.no ?? '-'}.`);
const line = (x) => `  ${String(x.score).padStart(3)}  ${labels[x.key].label.padEnd(5)}  ${x.title}, ${x.company}${labels[x.key].note ? `  ("${labels[x.key].note}")` : ''}\n       ${x.reasons[0] || x.watchOut[0] || ''}`;
if (r.missed.length) console.log(`\nHidden but you'd consider (${r.missed.length}):\n${r.missed.map(line).join('\n')}`);
if (r.wrongShown.length) console.log(`\nShown but you said no (${r.wrongShown.length}):\n${r.wrongShown.map(line).join('\n')}`);
