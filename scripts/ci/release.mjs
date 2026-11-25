// Local release (replaces the Release workflow, so no Actions minutes): tags main at the version in
// package.json and publishes a GitHub Release with generated notes, through the GitHub API only.
//   node scripts/ci/release.mjs              refuse unless main is clean, pushed, and passed a full
//                                            local CI run (node scripts/ci/local.mjs --full) at HEAD
//   node scripts/ci/release.mjs --install    then install it on this PC (scripts/update.ps1)
// The PC's updater reads tags only, so a release is just the tag; the notes are for you.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMain } from '../../server/is-main.js';
import { headSha, treeClean, passedFull } from './local.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sh = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });

/** Why this commit can't be released, or []. Pure: the state is passed in, so it is tested. */
export function releaseProblems({ branch, clean, sha, remoteSha, passed, version, tagExists }) {
  const out = [];
  if (branch !== 'main') out.push(`release from main (on ${branch || 'a detached HEAD'})`);
  if (!clean) out.push('commit or drop the uncommitted changes first');
  if (remoteSha && sha !== remoteSha) out.push(`main is not the same as origin/main (${sha.slice(0, 7)} vs ${remoteSha.slice(0, 7)}): pull or push first`);
  if (!remoteSha) out.push('could not read origin/main');
  if (!passed) out.push(`no full local CI pass for ${sha.slice(0, 7)}: run node scripts/ci/local.mjs --full`);
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) out.push(`package.json version "${version}" is not X.Y.Z`);
  if (tagExists) out.push(`v${version} already exists: bump "version" in package.json and package-lock.json first`);
  return out;
}

export function release({ install = false } = {}) {
  if (sh('git', ['fetch', '--quiet', '--tags', 'origin', 'main']).status !== 0) { process.stdout.write('Not released: could not fetch origin (check git access).\n'); return false; }
  const sha = headSha();
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const tag = `v${version}`;
  const state = {
    branch: sh('git', ['branch', '--show-current']).stdout.trim(),
    clean: treeClean(),
    sha,
    remoteSha: sh('git', ['rev-parse', '-q', '--verify', 'origin/main']).stdout.trim(),
    passed: passedFull(sha),
    version,
    tagExists: sh('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).status === 0
      || sh('git', ['ls-remote', '--exit-code', '--tags', 'origin', tag]).status !== 2, // 2 = surely absent; an error counts as present
  };
  const problems = releaseProblems(state);
  if (problems.length) { process.stdout.write(`Not released:\n- ${problems.join('\n- ')}\n`); return false; }
  const r = spawnSync('gh', ['release', 'create', tag, '--target', sha, '--title', tag, '--generate-notes'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    // The PC's updater needs only the tag, so when GitHub's release API is down (it has returned 500s),
    // tag the same commit with git and push the tag; the release notes can be added later.
    process.stdout.write(r.error ? `gh could not be run (${r.error.message}).\n` : `gh release create failed (exit ${r.status}).\n`);
    const exists = sh('git', ['ls-remote', '--exit-code', '--tags', 'origin', tag]).status === 0;
    if (!exists) {
      const t = sh('git', ['tag', '-a', tag, '-m', tag, sha]);
      const p = t.status === 0 ? sh('git', ['push', 'origin', `refs/tags/${tag}`]) : t;
      if (p.status !== 0) {
        if (t.status === 0) sh('git', ['tag', '-d', tag]); // never leave a tag only here: the next run would think it shipped
        process.stdout.write(`Tagging with git failed too: ${(p.stderr || '').trim()}\n`); return false;
      }
    }
    process.stdout.write(`Tagged ${tag} with git instead (no GitHub Release page; add one later with gh release create ${tag} --verify-tag --generate-notes).\n`);
  }
  process.stdout.write(`Released ${tag} at ${sha.slice(0, 7)}.\n`);
  if (install) {
    const u = spawnSync('powershell', ['-NoProfile', '-File', path.join(root, 'scripts', 'update.ps1')], { cwd: root, stdio: 'inherit' });
    if (u.status !== 0) { process.stdout.write('The release exists, but installing it on this PC failed; see above.\n'); return false; }
  }
  return true;
}

if (isMain(import.meta.url)) process.exit(release({ install: process.argv.includes('--install') }) ? 0 : 1);
