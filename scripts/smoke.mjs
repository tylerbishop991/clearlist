// Offline smoke test for a release, run by scripts/update.ps1 before it switches to that release.
// Never touches the network or the live store:
//   node scripts/smoke.mjs --from <live sourcing.db> --work <scratch dir> [--previous <release dir>]
//     copies the live store (VACUUM INTO), opens and migrates the copy with THIS release, checks
//     integrity and that no rows were lost, loads seeds and settings, runs the engine over open
//     jobs, and with --previous checks the previous release still reads the migrated copy.
//   node scripts/smoke.mjs --verify-live <sourcing.db>
//     read-only integrity check of the live store after a switch.
// Prints one JSON line; exit code 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../server/sourcing/store.js';
import { schemaShape, schemaChanges } from '../server/db/migrations.js';
import { loadSeeds } from '../server/sourcing/seeds.js';
import { loadSettings, repoRoot } from '../server/config.js';
import { matchJob } from '../server/matching/engine.js';

// A neutral profile: enough for the engine to run end to end, not anyone's real data.
const PROFILE = {
  targetFamilies: ['app_support', 'qa_test', 'tech_support', 'it_ops', 'sre_devops'],
  skills: { sql: { level: 'intermediate', years: 3 } }, gaps: [], totalYears: 3,
  hasDegree: false, hasClearance: false, eligibleLocations: ['dfw', 'remote_us'], dealBreakers: [], maxAgeDays: 45,
};

const tableCounts = (db) => Object.fromEntries(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .map(({ name }) => [name, db.prepare(`SELECT count(*) n FROM "${name}"`).get().n]),
);

function check(db) {
  const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
  if (integrity !== 'ok') throw new Error(`integrity_check: ${integrity}`);
  const fk = db.prepare('PRAGMA foreign_key_check').all();
  if (fk.length) throw new Error(`foreign_key_check: ${fk.length} violation(s)`);
}

export function smoke({ from, work, previous = null }) {
  const started = Date.now();
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const copy = path.join(work, 'sourcing.db');
  let before = {};
  let shapeBefore = null;
  if (from && fs.existsSync(from)) {
    const live = new DatabaseSync(from, { readOnly: true });
    try { live.prepare('VACUUM INTO ?').run(copy); } finally { live.close(); }
    const raw = new DatabaseSync(copy, { readOnly: true });
    try { before = tableCounts(raw); shapeBefore = schemaShape(raw); } finally { raw.close(); }
    const settings = path.join(path.dirname(from), 'settings.json');
    if (fs.existsSync(settings)) fs.copyFileSync(settings, path.join(work, 'settings.json'));
  }

  const store = openStore(copy);
  let jobs;
  let schema;
  let matched = 0;
  try {
    check(store.db);
    const after = tableCounts(store.db);
    for (const [table, n] of Object.entries(before)) {
      if (after[table] === undefined) throw new Error(`table ${table} disappeared`);
      if (after[table] < n) throw new Error(`table ${table} lost rows: ${n} -> ${after[table]}`);
    }
    // Destructive migrations that keep row counts (dropped or renamed columns, new NOT NULL or
    // UNIQUE constraints on existing tables) would break the previous release: refuse them.
    if (shapeBefore) {
      const changes = schemaChanges(shapeBefore, schemaShape(store.db));
      if (changes.length) throw new Error(`migration is not additive: ${changes.join('; ')}`);
    }
    const { rejectRules } = loadSettings({ dir: work });
    loadSeeds(path.join(repoRoot, 'data', 'seeds', 'dfw-employers.json'));
    jobs = store.openJobs();
    const now = new Date().toISOString();
    for (const job of jobs.slice(0, 200)) {
      const m = matchJob(job, PROFILE, { now, rejectRules });
      if (!['shown', 'hidden'].includes(m.status)) throw new Error(`engine returned status ${m.status}`);
      matched += 1;
    }
    schema = store.schema;
  } finally {
    store.close();
  }

  if (previous) {
    // The previous release must still read the store this release migrated (additive migrations).
    const r = spawnSync(process.execPath, [path.join(previous, 'scripts', 'coverage-report.mjs')], {
      env: { ...process.env, CLEARLIST_DATA: work }, encoding: 'utf8', timeout: 120000,
    });
    if (r.status !== 0) throw new Error(`previous release could not read the migrated store: ${(r.stderr || '').trim().split(/\r?\n/).slice(-3).join(' | ')}`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return { ok: true, schemaFrom: schema.from, schemaTo: schema.to, jobs: jobs.length, matched, previousChecked: Boolean(previous), ms: Date.now() - started };
}

export function verifyLive(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    check(db);
    return { ok: true, version: db.prepare('PRAGMA user_version').get().user_version };
  } finally {
    db.close();
  }
}

function main() {
  const { values } = parseArgs({ options: { from: { type: 'string' }, work: { type: 'string' }, previous: { type: 'string' }, 'verify-live': { type: 'string' } } });
  try {
    let result;
    if (values['verify-live']) result = verifyLive(values['verify-live']);
    else if (values.work) result = smoke({ from: values.from, work: values.work, previous: values.previous || null });
    else {
      console.error('usage: node scripts/smoke.mjs --from <db> --work <dir> [--previous <release dir>] | --verify-live <db>');
      process.exit(2);
    }
    console.log(JSON.stringify(result));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: err.message }));
    if (values.work) fs.rmSync(values.work, { recursive: true, force: true });
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
