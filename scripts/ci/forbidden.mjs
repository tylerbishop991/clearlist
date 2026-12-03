// Forbidden automation techniques (auto-apply plan C2, hard limit: no bot-detection or CAPTCHA
// evasion, no headless mode, no stealth). Fails the build when:
//   - package.json or package-lock.json names a banned package (stealth and fingerprint plugins,
//     patched browsers, CAPTCHA-solving services, synthetic mouse paths), direct, transitive or
//     installed under an npm alias;
//   - any source file imports one, or contains an evasion flag or setting;
//   - a browser is launched without an explicit `headless: false` (Playwright is headless by
//     default, so leaving it out is headless mode).
// The patterns are regexes written so this file does not match itself.
//   node scripts/ci/forbidden.mjs          check the repo; exit 1 with one line per problem
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { isMain } from '../../server/is-main.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Top-level folders that are not our code (anchored at the repo root, so server/x/data is checked).
const SKIP_TOP = new Set(['node_modules', '.git', 'data', '.visual', '.ci']);
const CODE = /\.(m?js|cjs|ts|mts|cts|ps1|json)$/;

// Allowed exceptions, each with its reason. Paths are repo-relative, forward slashes.
export const EXCEPTIONS = Object.freeze([
  // The visual gate drives Clearlist's own pages on a fixture server at 127.0.0.1, never an
  // employer site; it runs headless (Playwright's default) so a test run does not open windows.
  { prefix: 'test/visual/', rules: ['launch-headed', 'config-headed'], why: 'screenshots of our own pages on 127.0.0.1' },
  // The polite job crawler announces itself with its own honest User-Agent; no browser involved.
  { prefix: 'server/sourcing/', rules: ['user-agent'], why: 'the crawler names itself in its User-Agent' },
]);

// Exact package names, then name patterns. Lower-cased before matching.
export const BANNED_PACKAGES = Object.freeze([
  'patchright', 'camoufox', 'camoufox-js', 'puppeteer-real-browser', 'botasaurus', 'nodriver', '@ulixee/hero',
  'ghost-cursor', 'ghost-cursor-playwright', 'fingerprint-injector', 'fingerprint-generator', 'header-generator',
  'got-scraping', '2captcha', 'capsolver', 'capmonster', 'nopecha', 'anticaptcha', 'deathbycaptcha',
]);
export const BANNED_NAME_PATTERNS = Object.freeze([
  /^@extra\//, /^(?:puppeteer|playwright)-extra/, /^rebrowser-/, /^@ulixee\//,
  /stealth/, /undetect/, /captcha/, /anti-?bot/, /humani[sz]e/, /fingerprint-(?:suite|spoof)/, /user-?agents?-(?:rotat|random)/,
]);

/** Why a package name is banned, or null. */
export function bannedPackage(name) {
  const n = String(name || '').toLowerCase().replace(/^.*node_modules\//, '');
  if (!n) return null;
  if (BANNED_PACKAGES.includes(n)) return 'banned package';
  const hit = BANNED_NAME_PATTERNS.find((re) => re.test(n));
  return hit ? `name matches ${hit}` : null;
}

// "npm:real-name@1" -> "real-name"
const aliasTarget = (spec) => { const m = /^npm:((?:@[^/@]+\/)?[^@]+)/.exec(String(spec || '')); return m ? m[1] : null; };

/** Problems in package.json and package-lock.json contents (objects). */
export function packageProblems(pkg = {}, lock = {}) {
  const names = new Set();
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [n, spec] of Object.entries(pkg[field] || {})) { names.add(n); const t = aliasTarget(spec); if (t) names.add(t); }
  }
  for (const [key, entry] of Object.entries(lock.packages || {})) {
    if (key) names.add(key.replace(/^.*node_modules\//, ''));
    if (entry && typeof entry.name === 'string') names.add(entry.name);
  }
  for (const [n, entry] of Object.entries(lock.dependencies || {})) { names.add(n); const t = aliasTarget(entry?.version); if (t) names.add(t); }
  return [...names].sort().flatMap((n) => { const why = bannedPackage(n); return why ? [`package "${n}" is forbidden (${why})`] : []; });
}

export const SOURCE_RULES = Object.freeze([
  { id: 'headless', re: /['"]?\bheadless['"]?\s*[:=]\s*(?!false\b)[^\s,})]/, why: 'headless mode is not allowed: the browser is always visible (only `headless: false`)' },
  { id: 'headless', re: /[{,]\s*headless\s*[,}]/, why: 'headless mode is not allowed: pass `headless: false` explicitly' },
  { id: 'headless-flag', re: /-[-]headless\b/, why: 'headless mode is not allowed: the browser is always visible' },
  { id: 'debug-port', re: /--remote-debugging[-]port/, why: 'no remote debugging port: Playwright uses its default pipe' },
  { id: 'automation-controlled', re: /Automation[C]ontrolled/, why: 'hiding automation (disable-blink-features) is evasion' },
  { id: 'enable-automation', re: /ignoreDefaultArgs\s*:\s*(?:true|\[[^\]]*enable[-]automation)/, why: 'dropping the automation flag is evasion' },
  { id: 'webdriver', re: /navigator\s*(?:\.\s*webdriver|\[\s*['"]webdriver['"]\s*\])\s*=(?!=)|defineProperty\(\s*(?:window\s*\.\s*)?(?:navigator|Navigator\s*\.\s*prototype)\s*,\s*['"]webdriver['"]/, why: 'changing navigator.webdriver is evasion' },
  { id: 'stealth-import', re: /(?:from\s+|require\(\s*|import\(\s*)['"][^'"]*(?:stealth|undetect|captcha|playwright-extra|puppeteer-extra|@extra\/|ghost-cursor|fingerprint-injector|patchright|rebrowser|humani[sz]e)[^'"]*['"]/i, why: 'imports an evasion or CAPTCHA-solving package' },
  { id: 'user-agent', re: /['"]?\buserAgent['"]?\s*:|setUserAgent\s*\(|['"]user-agent['"]\s*:|-[-]user-agent=/i, why: 'no user-agent spoofing' },
  { id: 'proxy', re: /['"]?\bproxy['"]?\s*:\s*[{'"`]|-[-]proxy-server/, why: 'no proxies: applications go out from your own connection' },
]);

const BROWSER = /['"](?:playwright|playwright-core|@playwright\/test|puppeteer|puppeteer-core|selenium-webdriver)['"]|\b(?:chromium|firefox|webkit|browserType)\s*\.\s*launch/;

/** The argument text of a call starting at `open` (the index of its "("), balanced. */
function callArgs(src, open) {
  let depth = 0;
  for (let i = open; i < src.length && i < open + 4000; i += 1) {
    if (src[i] === '(') depth += 1;
    else if (src[i] === ')') { depth -= 1; if (depth === 0) return src.slice(open + 1, i); }
  }
  return src.slice(open + 1, open + 4000);
}

const lineAt = (src, index) => src.slice(0, index).split(/\r?\n/).length;
const allowed = (file, rule) => Boolean(file) && EXCEPTIONS.some((e) => file.startsWith(e.prefix) && e.rules.includes(rule));

/** Problems in one file's text: [{ rule, line, why, text }]. `file` (repo-relative) applies the exceptions. */
export function sourceProblems(text, file = '') {
  const src = String(text || '');
  const lines = src.split(/\r?\n/);
  const out = [];
  const add = (rule, index, why) => { if (!allowed(file, rule)) { const line = lineAt(src, index); out.push({ rule, line, why, text: lines[line - 1].trim().slice(0, 120) }); } };
  for (const rule of SOURCE_RULES) {
    const m = new RegExp(rule.re.source, rule.re.flags.replace('g', '')).exec(src);
    if (m && !out.some((p) => p.rule === rule.id)) add(rule.id, m.index, rule.why);
  }
  if (BROWSER.test(src)) {
    // Every launch must say headless: false; Playwright's default is headless.
    const launch = /\.\s*(launch|launchPersistentContext|launchServer)\s*\(/g;
    for (let m; (m = launch.exec(src));) {
      const args = callArgs(src, m.index + m[0].length - 1);
      if (!/['"]?\bheadless['"]?\s*:\s*false\b/.test(args)) add('launch-headed', m.index, `${m[1]}() without \`headless: false\` runs headless (Playwright's default)`);
    }
  }
  const cfg = /\bdefineConfig\s*\(/.exec(src);
  if (cfg && /['"]@playwright\/test['"]/.test(src) && !/['"]?\bheadless['"]?\s*:\s*false\b/.test(src)) add('config-headed', cfg.index, 'a Playwright test config without `headless: false` runs headless');
  return out;
}

const isCode = (name) => CODE.test(name) && path.basename(name) !== 'package-lock.json';
const skipped = (rel) => SKIP_TOP.has(rel.split('/')[0]);

/** Code files to check (repo-relative, forward slashes): in a git checkout, every file git tracks
 * or would add (git-ignored scratch such as work/ is left out); otherwise a walk of the folder. */
export function codeFiles(dir = root) {
  const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8' });
  if (r.status === 0) {
    return [...new Set(r.stdout.split('\0').filter(Boolean))]
      .filter((f) => isCode(f) && !skipped(f) && fs.existsSync(path.join(dir, f)));
  }
  return walk(dir, dir);
}

function walk(base, dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replaceAll('\\', '/');
    if (skipped(rel)) continue;
    if (entry.isDirectory()) out.push(...walk(base, full));
    else if (isCode(entry.name)) out.push(rel);
  }
  return out;
}

/** A missing file is empty; a file that cannot be parsed is an error (never a silent pass). */
function readJson(f) {
  if (!fs.existsSync(f)) return {};
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { throw new Error(`${path.basename(f)} could not be read as JSON: ${err.message}`); }
}

/** Every problem in a repo folder, as printable lines. */
export function forbiddenProblems(dir = root) {
  const problems = packageProblems(readJson(path.join(dir, 'package.json')), readJson(path.join(dir, 'package-lock.json')));
  for (const rel of codeFiles(dir)) {
    for (const p of sourceProblems(fs.readFileSync(path.join(dir, rel), 'utf8'), rel)) {
      problems.push(`${rel}:${p.line}: ${p.why} [${p.rule}] ${p.text}`);
    }
  }
  return problems;
}

if (isMain(import.meta.url)) {
  let problems;
  try { problems = forbiddenProblems(process.argv[2] ? path.resolve(process.argv[2]) : root); } catch (err) { problems = [err.message]; }
  for (const p of problems) console.error(`::error::${p}`);
  console.log(problems.length ? `forbidden techniques: ${problems.length} problem(s)` : 'forbidden techniques: none');
  process.exit(problems.length ? 1 : 0);
}
