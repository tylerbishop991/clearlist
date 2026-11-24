// Small CI checks with no dependencies. Each is a pure function (tested in test/ci) plus a CLI:
//   node scripts/ci/checks.mjs syntax              node --check every .js/.mjs file
//   node scripts/ci/checks.mjs deps                fail if package.json has runtime dependencies
//                                                  (ALLOW_DEPENDENCY=1 skips, set from the PR label)
//   node scripts/ci/checks.mjs pr-title "<title>"  Conventional Commit form
import { isMain } from '../../server/is-main.js';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'data']);

export const PR_TITLE = /^(feat|fix|docs|test|chore|refactor|ci|perf|build)(\([\w./-]+\))?!?: \S.{2,}$/;

/** Problems with a PR title, or [] when it is a Conventional Commit title. */
export function prTitleProblems(title) {
  return PR_TITLE.test(String(title || '').trim())
    ? []
    : [`PR title "${title}" is not a Conventional Commit, for example "feat: add reject rules" or "fix(store): close stale jobs"`];
}

// Runtime dependencies accepted on purpose, each with its reason. A PR label exists only on its PR,
// so a dependency it let in would fail every later push to main; list it here instead.
export const ALLOWED_DEPENDENCIES = Object.freeze({
  '@anthropic-ai/sdk': 'the résumé agent (scripts/resume-agent.mjs) calls Claude; loaded only when a paid call is made',
});

/** Runtime dependencies that are not allowed. Dev dependencies are fine. */
export function dependencyProblems(pkg, { allow = false } = {}) {
  const deps = Object.keys(pkg.dependencies || {}).filter((d) => !Object.hasOwn(ALLOWED_DEPENDENCIES, d));
  if (!deps.length || allow) return [];
  return [`runtime dependencies are not allowed without the allow-dependency label and a written reason: ${deps.join(', ')}`];
}

export function sourceFiles(dir = root) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(m?js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function syntaxProblems(files = sourceFiles()) {
  return files.flatMap((f) => {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status === 0) return [];
    // Keep the error line ("SyntaxError: ...") and where it points; drop Node's stack frames.
    const lines = r.stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('at ') && !l.startsWith('Node.js'));
    return [`${path.relative(root, f)}: ${lines.join(' | ')}`];
  });
}

function main([cmd, arg]) {
  let problems;
  if (cmd === 'syntax') problems = syntaxProblems();
  else if (cmd === 'deps') problems = dependencyProblems(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')), { allow: process.env.ALLOW_DEPENDENCY === '1' });
  else if (cmd === 'pr-title') problems = prTitleProblems(arg);
  else {
    console.error('usage: node scripts/ci/checks.mjs syntax | deps | pr-title "<title>"');
    process.exit(2);
  }
  for (const p of problems) console.error(`::error::${p}`);
  console.log(problems.length ? `${cmd}: ${problems.length} problem(s)` : `${cmd}: ok`);
  process.exit(problems.length ? 1 : 0);
}

if (isMain(import.meta.url)) main(process.argv.slice(2));
