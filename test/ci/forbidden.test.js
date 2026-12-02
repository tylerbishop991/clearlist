import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bannedPackage, packageProblems, sourceProblems, forbiddenProblems } from '../../scripts/ci/forbidden.mjs';

// The banned text is assembled at run time so this file does not trip the check it tests.
const j = (...p) => p.join('');
const HL = j('head', 'less');
const LAUNCH = j('chromium.', 'launch');
const PW = j("import { chromium } from 'play", "wright';\n");
const rules = (src, file) => sourceProblems(src, file).map((p) => p.rule);

test('banned package names fail; ordinary ones pass', () => {
  for (const bad of ['playwright-extra', 'puppeteer-extra-plugin-stealth', 'puppeteer-extra-plugin-anonymize-ua', '@extra/stealth', '@extra/humanize', 'undetected-chromedriver', '2captcha', '@2captcha/captcha-solver', 'capsolver', 'recaptcha-solver', 'ghost-cursor', 'fingerprint-injector', 'patchright', 'rebrowser-playwright', 'rebrowser-anything', '@ulixee/hero', 'node_modules/hcaptcha-solver']) {
    assert.ok(bannedPackage(bad), bad);
  }
  for (const ok of ['playwright', '@playwright/test', 'playwright-core', '@napi-rs/keyring', '@anthropic-ai/sdk', '']) {
    assert.equal(bannedPackage(ok), null, ok);
  }
});

test('package.json and package-lock.json are both checked: transitive, aliased and renamed', () => {
  assert.deepEqual(packageProblems({ devDependencies: { '@playwright/test': '1.65.1' } }, { packages: { '': {}, 'node_modules/playwright': {} } }), []);
  assert.match(packageProblems({ devDependencies: { 'playwright-extra': '4' } }).join(), /playwright-extra/);
  assert.match(packageProblems({ devDependencies: { foo: 'npm:puppeteer-extra@3' } }).join(), /puppeteer-extra/);
  assert.match(packageProblems({}, { packages: { 'node_modules/a/node_modules/puppeteer-extra-plugin-stealth': {} } }).join(), /stealth/);
  assert.match(packageProblems({}, { packages: { 'node_modules/foo': { name: 'ghost-cursor' } } }).join(), /ghost-cursor/);
  assert.match(packageProblems({}, { dependencies: { 'anti-captcha': {} } }).join(), /anti-captcha/);
  assert.match(packageProblems({}, { dependencies: { foo: { version: 'npm:patchright@1' } } }).join(), /patchright/);
});

test('every way of asking for headless mode fails', () => {
  for (const src of [`x({ ${HL}: true })`, `x({ '${HL}': true })`, `{"${HL}": true}`, `x({ ${HL}: !0 })`, `x({ ${HL}: 1 })`, `x({ ${HL}: process.env.CI === '1' })`, `x({ ${HL}: 'new' })`, `const ${HL} = !0; x({ ${HL} })`]) {
    assert.ok(rules(src).includes('headless'), src);
  }
  assert.ok(rules(`args: ['${j('--head', 'less')}=new']`).includes('headless-flag'));
});

test('a browser launch must say headless: false; the default is headless', () => {
  assert.ok(rules(`${PW}const b = await ${LAUNCH}();`).includes('launch-headed'));
  assert.ok(rules(`${PW}const b = await ${LAUNCH}({ channel: 'chrome' });`).includes('launch-headed'));
  assert.ok(rules(`${PW}await ${j('chromium.launchPersistent', 'Context')}('d', { channel: 'chrome' });`).includes('launch-headed'));
  assert.deepEqual(rules(`${PW}const b = await ${LAUNCH}({ channel: 'chrome', ${HL}: false });`), []);
  assert.deepEqual(rules(`${PW}const b = await ${LAUNCH}({ args: [f(1)], ${HL}: false });`), [], 'nested parentheses are balanced');
  // A Playwright test config is headless unless it says otherwise.
  const cfg = j("import { defineConfig } from '@play", "wright/test';\nexport default defineConfig({ use: {} });");
  assert.ok(rules(cfg).includes('config-headed'));
  assert.deepEqual(rules(cfg.replace('use: {}', `use: { ${HL}: false }`)), []);
  // The visual gate's own fixture pages are the listed exception.
  assert.deepEqual(rules(`${PW}const b = await ${LAUNCH}();`, 'test/visual/shots.mjs'), []);
  assert.ok(rules(`${PW}const b = await ${LAUNCH}();`, 'scripts/x.mjs').includes('launch-headed'));
});

test('evasion flags and settings fail', () => {
  const cases = [
    ['debug-port', `args: ['${j('--remote-', 'debugging-port=9222')}']`],
    ['automation-controlled', `args: ['--disable-blink-features=${j('Automation', 'Controlled')}']`],
    ['enable-automation', `x({ ${j('ignoreDefault', 'Args')}: ['--${j('enable-', 'automation')}'] })`],
    ['enable-automation', `x({ ${j('ignoreDefault', 'Args')}: true })`],
    ['webdriver', `Object.${j('define', 'Property(')}navigator, 'webdriver', { get: () => false })`],
    ['webdriver', `Object.${j('define', 'Property(')}Navigator.prototype, 'webdriver', {})`],
    ['webdriver', j("navigator['web", "driver'] = false")],
    ['stealth-import', `import s from '${j('puppeteer-extra-plugin-', 'stealth')}';`],
    ['stealth-import', `const h = require('${j('@extra/', 'humanize')}');`],
    ['user-agent', `x({ ${j('user', 'Agent')}: 'Mozilla/5.0' })`],
    ['user-agent', `x({ '${j('user', 'Agent')}': 'Mozilla/5.0' })`],
    ['user-agent', `args: ['${j('--user-', 'agent')}=Mozilla']`],
    ['proxy', `export const opts = { ${j('pro', 'xy')}: { server: 'http://x' } };`], // in a helper with no browser import
  ];
  for (const [rule, src] of cases) assert.ok(rules(src).includes(rule), `${rule}: ${src}`);
  assert.ok(sourceProblems(`const x = 1;\n${HL} = "new";`).some((p) => p.rule === 'headless' && p.line === 2), 'reports the line');
});

test('reading navigator.webdriver is fine; the crawler may name itself', () => {
  assert.deepEqual(rules(j('const ok = navigator.web', 'driver === true;')), []);
  assert.deepEqual(rules(`const http = createHttpClient({ ${j('user', 'Agent')}: 'ClearlistBot/1' });`, 'server/sourcing/http.js'), []);
  assert.ok(rules(`const http = createHttpClient({ ${j('user', 'Agent')}: 'x' });`, 'server/runner/x.js').includes('user-agent'));
});

test('the repo check finds planted problems at any depth, and passes a clean folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-forbidden-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@playwright/test': '1' } }));
    fs.writeFileSync(path.join(dir, 'ok.mjs'), 'export const x = 1;\n');
    fs.mkdirSync(path.join(dir, 'node_modules', 'evil'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'evil', 'i.js'), `x({ ${HL}: true })`); // dependencies' own code is not ours
    assert.deepEqual(forbiddenProblems(dir), []);
    fs.mkdirSync(path.join(dir, 'server', 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'server', 'data', 'run.mjs'), `await x({ ${HL}: true });\n`);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { 'playwright-extra': '4' } }));
    const problems = forbiddenProblems(dir);
    assert.ok(problems.some((p) => p.startsWith('server/data/run.mjs:1:')), problems.join('\n'));
    assert.ok(problems.some((p) => p.includes('playwright-extra')), problems.join('\n'));
    fs.writeFileSync(path.join(dir, 'package-lock.json'), '{ not json');
    assert.throws(() => forbiddenProblems(dir), /could not be read as JSON/, 'a corrupt lock file is not a silent pass');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('this repo passes the check', () => {
  assert.deepEqual(forbiddenProblems(), []);
});
