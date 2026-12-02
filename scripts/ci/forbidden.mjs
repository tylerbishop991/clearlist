// Forbidden automation techniques (auto-apply plan C2, hard limit: no bot-detection or CAPTCHA
// evasion, no headless mode, no stealth). Fails the build when:
//   - package.json or package-lock.json names a banned package (stealth and fingerprint plugins,
//     patched browsers, CAPTCHA-solving services, synthetic mouse paths), direct or transitive;
//   - any source file imports one, or contains an evasion flag or setting.
// The patterns are regexes written so this file does not match itself.
//   node scripts/ci/forbidden.mjs          check the repo; exit 1 with one line per problem
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { isMain } from '../../server/is-main.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', '.visual', '.ci']);
const CODE = /\.(m?js|cjs|ts|mts|cts|ps1|json)$/;

// Exact package names, then name patterns. Lower-cased before matching.
export const BANNED_PACKAGES = Object.freeze([
  'playwright-extra', 'puppeteer-extra', 'rebrowser-playwright', 'rebrowser-puppeteer', 'rebrowser-patches',
  'patchright', 'camoufox', 'camoufox-js', 'puppeteer-real-browser', 'botasaurus', 'nodriver',
  'ghost-cursor', 'ghost-cursor-playwright', 'fingerprint-injector', 'fingerprint-generator', 'header-generator',
  'got-scraping', '2captcha', 'capsolver', 'capmonster', 'nopecha', 'anticaptcha', 'deathbycaptcha',
]);
export const BANNED_NAME_PATTERNS = Object.freeze([
  /stealth/, /undetect/, /captcha/, /anti-?bot/, /fingerprint-(?:suite|spoof)/, /user-?agents?-(?:rotat|random)/,
]);

/** Why a package name is banned, or null. */
export function bannedPackage(name) {
  const n = String(name || '').toLowerCase().replace(/^.*node_modules\//, '');
  if (!n) return null;
  const bare = n.startsWith('@') ? n.split('/')[1] || n : n;
  if (BANNED_PACKAGES.includes(n) || BANNED_PACKAGES.includes(bare)) return 'banned package';
  const hit = BANNED_NAME_PATTERNS.find((re) => re.test(n));
  return hit ? `name matches ${hit}` : null;
}

/** Problems in package.json and package-lock.json contents (objects). */
export function packageProblems(pkg = {}, lock = {}) {
  const names = new Set();
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const n of Object.keys(pkg[field] || {})) names.add(n);
  }
  for (const key of Object.keys(lock.packages || {})) if (key) names.add(key.replace(/^.*node_modules\//, ''));
  for (const n of Object.keys(lock.dependencies || {})) names.add(n);
  return [...names].sort().flatMap((n) => { const why = bannedPackage(n); return why ? [`package "${n}" is forbidden (${why})`] : []; });
}

// Source rules. `browser: true` rules apply only to files that use a browser driver, so the
// sourcing crawler's own honest User-Agent and the like stay allowed.
export const SOURCE_RULES = Object.freeze([
  { id: 'headless', re: /\bheadless\s*[:=]\s*(?:true|['"]new['"]|['"]shell['"])/, why: 'headless mode is not allowed: the browser is always visible' },
  { id: 'headless-flag', re: /-[-]headless\b/, why: 'headless mode is not allowed: the browser is always visible' },
  { id: 'debug-port', re: /--remote-debugging[-]port/, why: 'no remote debugging port: Playwright uses its default pipe' },
  { id: 'automation-controlled', re: /Automation[C]ontrolled/, why: 'hiding automation (disable-blink-features) is evasion' },
  { id: 'enable-automation', re: /ignoreDefaultArgs[\s\S]{0,80}enable[-]automation/, why: 'dropping the automation flag is evasion' },
  { id: 'webdriver', re: /navigator\s*\.\s*webdriver\s*=|defineProperty\(\s*(?:window\.)?navigator\s*,\s*['"]webdriver['"]/, why: 'changing navigator.webdriver is evasion' },
  { id: 'stealth-import', re: /(?:from\s+|require\(\s*|import\(\s*)['"][^'"]*(?:stealth|undetect|captcha|playwright-extra|puppeteer-extra|ghost-cursor|fingerprint-injector|patchright|rebrowser)[^'"]*['"]/i, why: 'imports an evasion or CAPTCHA-solving package' },
  { id: 'user-agent', browser: true, re: /\buserAgent\s*:|setUserAgent\s*\(|['"]user-agent['"]\s*:/i, why: 'no user-agent spoofing in the browser' },
  { id: 'proxy', browser: true, re: /\bproxy\s*:|--proxy-server/, why: 'no proxies: applications go out from your own connection' },
]);

const BROWSER = /['"](?:playwright|playwright-core|@playwright\/test|puppeteer|puppeteer-core|selenium-webdriver)['"]|\bchromium\s*\.\s*launch/;

/** Problems in one file's text: [{ rule, line, why }]. */
export function sourceProblems(text) {
  const src = String(text || '');
  const browser = BROWSER.test(src);
  const out = [];
  const lines = src.split(/\r?\n/);
  for (const rule of SOURCE_RULES) {
    if (rule.browser && !browser) continue;
    const re = new RegExp(rule.re.source, rule.re.flags.replace('g', ''));
    // Multi-line rules are matched on the whole text; the line is where the match starts.
    const m = re.exec(src);
    if (!m) continue;
    const line = src.slice(0, m.index).split(/\r?\n/).length;
    out.push({ rule: rule.id, line, why: rule.why, text: lines[line - 1].trim().slice(0, 120) });
  }
  return out;
}

const isCode = (name) => CODE.test(name) && path.basename(name) !== 'package-lock.json';

/** Code files to check: in a git checkout, every file git tracks or would add (git-ignored
 * scratch such as work/ is left out); otherwise a walk of the folder. */
export function codeFiles(dir = root) {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8' });
  if (r.status === 0) {
    return [...new Set(r.stdout.split('\0').filter(Boolean))]
      .filter((f) => isCode(f) && !f.split('/').some((p) => SKIP_DIRS.has(p)))
      .map((f) => path.join(dir, f))
      .filter((f) => fs.existsSync(f));
  }
  return walk(dir);
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (isCode(entry.name)) out.push(full);
  }
  return out;
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

/** Every problem in a repo folder, as printable lines. */
export function forbiddenProblems(dir = root) {
  const problems = packageProblems(readJson(path.join(dir, 'package.json')), readJson(path.join(dir, 'package-lock.json')));
  for (const f of codeFiles(dir)) {
    for (const p of sourceProblems(fs.readFileSync(f, 'utf8'))) {
      problems.push(`${path.relative(dir, f).replaceAll('\\', '/')}:${p.line}: ${p.why} [${p.rule}] ${p.text}`);
    }
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const problems = forbiddenProblems(process.argv[2] ? path.resolve(process.argv[2]) : root);
  for (const p of problems) console.error(`::error::${p}`);
  console.log(problems.length ? `forbidden techniques: ${problems.length} problem(s)` : 'forbidden techniques: none');
  process.exit(problems.length ? 1 : 0);
}
