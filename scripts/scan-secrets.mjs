// Secrets and personal-data scanner.
//   node scripts/scan-secrets.mjs --tree <dir>      scan the files in a directory (default: repo root)
//   node scripts/scan-secrets.mjs --history <repo>  scan every version of every file in a git repo's history
// It checks generic secret patterns plus the owner's own personal values, read at run time from
// data/application-profile.json (never committed), so the check knows exactly what must not leak.
// Findings print file, line and rule only; matched values are never printed. Exit code 1 on findings.
import { isMain } from '../server/is-main.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const GENERIC_RULES = [
  ['anthropic-key', /sk-ant-[A-Za-z0-9_-]{10,}/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/],
  ['openrouter-key', /\bsk-or-v1-[A-Za-z0-9_-]{20,}\b/],
  ['groq-key', /\bgsk_[A-Za-z0-9_-]{20,}\b/],
  ['gemini-key', /\bAIza[A-Za-z0-9_-]{28,}\b/],
  ['xai-key', /\bxai-[A-Za-z0-9_-]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['google-oauth-secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  // Password-like names (password, accountPassword, PASS, pwd) assigned a literal, including
  // HTML-escaped quotes inside attributes. A value read from elsewhere (prompt(), a variable) does not match.
  ['stored-password', /\b\w*(password|passwd|pass|pwd)\b["']?\s*[:=]\s*(&quot;|["'`])[^"'`&\s]{6,}(&quot;|["'`])/i],
  ['env-secret', /^\s*[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD)\s*=\s*[^\s#.<>]{8,}/],
];

const PERSONAL_KEYS = ['email', 'phone', 'phoneDigits', 'address', 'linkedin', 'github', 'website', 'fullName'];

/** Exact personal strings to look for, from the owner's local profile. */
export function personalRules(profileFile = path.join(root, 'data', 'application-profile.json')) {
  if (!fs.existsSync(profileFile)) return [];
  const p = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  const out = [];
  for (const k of PERSONAL_KEYS) {
    // Links are matched without their scheme and "www." so "linkedin.com/in/x" is caught too.
    const v = String(p[k] || '').trim().replace(/^https?:\/\/(www\.)?/i, '');
    if (v.length < 6) continue;
    const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out.push([`personal-${k}`, new RegExp(esc, 'i')]);
  }
  return out;
}

export function scanText(text, rules, label) {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, i) => {
    // Deliberately fake values in tests carry this marker on the same line.
    if (line.includes('scan-secrets: fake value')) return;
    for (const [name, re] of rules) if (re.test(line)) findings.push({ where: `${label}:${i + 1}`, rule: name });
  });
  return findings;
}

const SKIP_DIR = new Set(['node_modules', '.git']);
const SKIP_FILE = /\.(png|jpe?g|gif|ico|docx|pdf|db|db-wal|db-shm|zip)$/i;

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (!SKIP_FILE.test(e.name)) out.push(path.relative(base, p));
  }
  return out;
}

export function scanTree(dir, rules) {
  return walk(dir).flatMap((f) => scanText(fs.readFileSync(path.join(dir, f), 'utf8'), rules, f));
}

export function scanHistory(repo, rules) {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 30 });
  const findings = [];
  const seen = new Set();
  for (const rev of git('rev-list', '--all').split('\n').filter(Boolean)) {
    for (const line of git('ls-tree', '-r', rev).split('\n').filter(Boolean)) {
      const [, , blob, file] = line.match(/^(\d+) blob ([0-9a-f]+)\t(.+)$/) || [];
      if (!blob || seen.has(blob) || SKIP_FILE.test(file)) continue;
      seen.add(blob);
      findings.push(...scanText(git('cat-file', '-p', blob), rules, `${rev.slice(0, 7)}:${file}`));
    }
  }
  return findings;
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { tree: { type: 'string' }, history: { type: 'string' }, profile: { type: 'string' } } });
  const rules = [...GENERIC_RULES, ...personalRules(values.profile)];
  const findings = values.history ? scanHistory(values.history, rules) : scanTree(values.tree || root, rules);
  const personal = rules.length - GENERIC_RULES.length;
  console.log(`scanned with ${GENERIC_RULES.length} generic and ${personal} personal rules: ${findings.length} finding(s)`);
  for (const f of findings.slice(0, 200)) console.log(`  ${f.where}  [${f.rule}]`);
  process.exit(findings.length ? 1 : 0);
}
