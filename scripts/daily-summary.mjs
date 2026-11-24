// Record how each step of the daily run ended, for the daily page's banner.
//   node scripts/daily-summary.mjs --step update=0 --step sourcing=0 --step backup=0 --step match=0 --step verify=0
// Writes <data>/logs/daily-run-<local date>.json: { at, steps: [{ name, exit, ok, note }] }.
import { isMain } from '../server/is-main.js';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { dataPath } from '../server/config.js';
import { localDate } from '../server/matching/run.js';

// Exit codes that are not failures: an update that was deferred, or a step that did not run.
const NOTES = {
  update: { 0: null, 2: 'deferred until the next run', skipped: 'not run' },
  sourcing: { running: 'still running, or stopped before it finished' },
  backup: { running: 'still running, or stopped before it finished' },
  match: { 2: 'no profile configured: set "profilePath" in settings.json', running: 'still running, or stopped before it finished' },
  verify: { running: 'still running, or stopped before it finished' },
};

export function summarize(steps, at = new Date().toISOString()) {
  return {
    at,
    steps: steps.map(([name, raw]) => {
      const exit = /^-?\d+$/.test(raw) ? Number(raw) : raw;
      const note = NOTES[name]?.[raw] ?? (exit === 0 ? null : `exited with ${raw}`);
      const ok = exit === 0 || (name === 'update' && (exit === 2 || raw === 'skipped'));
      return { name, exit, ok, note };
    }),
  };
}

function main() {
  const { values } = parseArgs({ options: { step: { type: 'string', multiple: true, default: [] } } });
  const steps = values.step.map((s) => {
    const i = s.indexOf('=');
    return i < 0 ? [s, 'unknown'] : [s.slice(0, i), s.slice(i + 1)];
  });
  const summary = summarize(steps);
  fs.mkdirSync(dataPath('logs'), { recursive: true });
  fs.writeFileSync(dataPath('logs', `daily-run-${localDate(summary.at)}.json`), JSON.stringify(summary, null, 2));
  const failed = summary.steps.filter((s) => !s.ok).map((s) => `${s.name} (${s.note})`);
  console.log(failed.length ? `[clearlist] daily run finished with problems: ${failed.join(', ')}` : '[clearlist] daily run finished ok');
}

if (isMain(import.meta.url)) main();
