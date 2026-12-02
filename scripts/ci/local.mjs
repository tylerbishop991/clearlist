// Local CI: the same gates GitHub Actions ran, on this PC, at no cost (the repo stays private and
// Actions stays off). Stops at the first failing gate.
//   node scripts/ci/local.mjs            quick: syntax, deps, forbidden automation techniques, secrets (files + history), tests with
//                                        the coverage floor, deploy script tests
//   node scripts/ci/local.mjs --full     quick + the visual gate + its planted-defect check
//   node scripts/ci/local.mjs --title "feat: x"   also checks a PR title
//   node scripts/ci/local.mjs --approve-screenshots   re-approve this PC's screenshots after a
//                                        deliberate look change (then look at the diff before committing)
// Screenshots are compared against test/visual/baselines/<platform>/: this PC uses win32 ones.
// A full pass on a clean tree records the commit in .ci/passed (git-ignored); the local release
// (scripts/ci/release.mjs) requires it for the exact commit it ships; run --full before merging.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMain } from '../../server/is-main.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const node = process.execPath;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

/** The gates to run, in order: [{ name, cmd, args, env? }]. Pure, so it is tested. */
export function plan({ full = false, title = null, approve = false, platform = process.platform } = {}) {
  const pixels = { VISUAL_PIXELS: '1' }; // compare screenshots on this PC too, not only on Linux
  if (approve) return [{ name: 'Approve screenshots', cmd: npx, args: ['playwright', 'test', '-c', 'test/visual/playwright.config.mjs', '--update-snapshots'], env: pixels }];
  const steps = [];
  if (title != null) steps.push({ name: 'PR title is a Conventional Commit', cmd: node, args: ['scripts/ci/checks.mjs', 'pr-title', title] });
  steps.push(
    { name: 'Syntax', cmd: node, args: ['scripts/ci/checks.mjs', 'syntax'] },
    { name: 'No runtime dependencies', cmd: node, args: ['scripts/ci/checks.mjs', 'deps'], env: { ALLOW_DEPENDENCY: '0' } },
    { name: 'No forbidden automation techniques', cmd: node, args: ['scripts/ci/forbidden.mjs'] },
    { name: 'Secrets scan (files)', cmd: node, args: ['scripts/scan-secrets.mjs', '--tree', '.'] },
    { name: 'Secrets scan (history)', cmd: node, args: ['scripts/scan-secrets.mjs', '--history', '.'] },
    { name: 'Tests with coverage floor', cmd: node, args: ['--test', '--experimental-test-coverage', '--test-coverage-include=server/**', '--test-coverage-lines=90', '--test-coverage-branches=70', 'test/**/*.test.js'] },
  );
  if (platform === 'win32') {
    steps.push(
      { name: 'Deploy: updater (sandboxed)', cmd: 'powershell', args: ['-NoProfile', '-File', 'test/deploy/update.tests.ps1'] },
      { name: 'Deploy: cutover (sandboxed)', cmd: 'powershell', args: ['-NoProfile', '-File', 'test/deploy/cutover.tests.ps1'] },
    );
  }
  if (full) {
    steps.push(
      { name: 'Visual gate', cmd: npx, args: ['playwright', 'test', '-c', 'test/visual/playwright.config.mjs'], env: pixels },
      { name: 'Visual gate catches planted defects', cmd: node, args: ['test/visual/mutants.mjs'], env: pixels },
    );
  }
  return steps;
}

const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
export const headSha = () => git('rev-parse', 'HEAD').stdout.trim();
export const treeClean = () => git('status', '--porcelain').stdout.trim() === '';
const stampFile = path.join(root, '.ci', 'passed');

/** Whether a full local CI pass was recorded for this exact commit. */
export function passedFull(sha) {
  try { return fs.readFileSync(stampFile, 'utf8').split('\n').some((l) => l.startsWith(`${sha} full`)); } catch { return false; }
}

function record(sha, kind) {
  fs.mkdirSync(path.dirname(stampFile), { recursive: true });
  let lines = [];
  try { lines = fs.readFileSync(stampFile, 'utf8').split('\n').filter(Boolean); } catch { /* first pass */ }
  lines.push(`${sha} ${kind} ${new Date().toISOString()}`);
  fs.writeFileSync(stampFile, `${lines.slice(-50).join('\n')}\n`);
}

export function run({ full = false, title = null, approve = false } = {}) {
  const started = Date.now();
  const sha = headSha();
  const clean = treeClean();
  for (const s of plan({ full, title, approve })) {
    const t = Date.now();
    process.stdout.write(`\n== ${s.name}\n`);
    const r = spawnSync(s.cmd, s.args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...(s.env || {}) }, shell: s.cmd === npx && process.platform === 'win32' });
    if (r.status !== 0) {
      process.stdout.write(`\nLOCAL CI FAILED at "${s.name}" (exit ${r.status ?? r.error?.message}).\n`);
      return false;
    }
    process.stdout.write(`-- ok (${Math.round((Date.now() - t) / 1000)} s)\n`);
  }
  if (approve) { process.stdout.write('\nScreenshots re-approved: look at the changed images in git before committing them.\n'); return true; }
  const kind = full ? 'full' : 'quick';
  // Only if nothing moved while the gates ran: they tested the files, the stamp names a commit.
  const still = clean && treeClean() && headSha() === sha;
  if (still) record(sha, kind);
  process.stdout.write(`\nLOCAL CI PASSED (${kind}) for ${sha.slice(0, 7)} in ${Math.round((Date.now() - started) / 1000)} s${still ? '' : ' (uncommitted changes, or the tree changed during the run: not recorded)'}.\n`);
  return true;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const ti = argv.indexOf('--title');
  process.exit(run({ full: argv.includes('--full'), approve: argv.includes('--approve-screenshots'), title: ti >= 0 ? argv[ti + 1] ?? '' : null }) ? 0 : 1);
}
