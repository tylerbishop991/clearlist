import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bannedPackage, packageProblems, sourceProblems, forbiddenProblems } from '../../scripts/ci/forbidden.mjs';

// The banned text is assembled at run time so this file does not trip the check it tests.
const j = (...p) => p.join('');
const HEADLESS = j('head', 'less: true');
const DEBUG_PORT = j('--remote-', 'debugging-port=9222');

test('banned package names fail; ordinary ones pass', () => {
  for (const bad of ['playwright-extra', 'puppeteer-extra-plugin-stealth', '@extra/stealth', 'undetected-chromedriver', '2captcha', '@2captcha/captcha-solver', 'capsolver', 'recaptcha-solver', 'ghost-cursor', 'fingerprint-injector', 'patchright', 'rebrowser-playwright', 'node_modules/hcaptcha-solver']) {
    assert.ok(bannedPackage(bad), bad);
  }
  for (const ok of ['playwright', '@playwright/test', 'playwright-core', '@napi-rs/keyring', '@anthropic-ai/sdk', '']) {
    assert.equal(bannedPackage(ok), null, ok);
  }
});

test('package.json and package-lock.json are both checked, including transitive packages', () => {
  assert.deepEqual(packageProblems({ devDependencies: { '@playwright/test': '1.65.1' } }, { packages: { '': {}, 'node_modules/playwright': {} } }), []);
  assert.match(packageProblems({ devDependencies: { 'playwright-extra': '4' } }).join(), /playwright-extra/);
  assert.match(packageProblems({}, { packages: { 'node_modules/a/node_modules/puppeteer-extra-plugin-stealth': {} } }).join(), /stealth/);
  assert.match(packageProblems({}, { dependencies: { 'anti-captcha': {} } }).join(), /anti-captcha/);
});

test('source with headless mode, a debugging port or evasion flags fails', () => {
  const cases = {
    headless: `const b = await chromium.launch({ ${HEADLESS} });`,
    'headless-flag': `args: ['${j('--head', 'less')}=new']`,
    'debug-port': `args: ['${DEBUG_PORT}']`,
    'automation-controlled': `args: ['--disable-blink-features=${j('Automation', 'Controlled')}']`,
    'enable-automation': `chromium.launch({ ${j('ignoreDefault', 'Args')}: ['--${j('enable-', 'automation')}'] })`,
    webdriver: `Object.${j('define', 'Property(')}navigator, 'webdriver', { get: () => false })`,
    'stealth-import': `import s from '${j('puppeteer-extra-plugin-', 'stealth')}';`,
  };
  for (const [rule, src] of Object.entries(cases)) {
    assert.ok(sourceProblems(src).some((p) => p.rule === rule), `${rule}: ${src}`);
  }
  assert.ok(sourceProblems(`const x = 1;\nheadless = ${'"'}new${'"'};`).some((p) => p.rule === 'headless' && p.line === 2), 'reports the line');
});

test('user-agent and proxy settings fail only in files that drive a browser', () => {
  const ua = j('user', 'Agent: ', "'Mozilla/5.0 (Windows NT 10.0)'");
  assert.ok(sourceProblems(`import { chromium } from 'playwright';\nconst ctx = await b.newContext({ ${ua} });`).some((p) => p.rule === 'user-agent'));
  assert.ok(sourceProblems(`import { chromium } from 'playwright';\nawait chromium.launch({ ${j('pro', 'xy')}: { server: 'http://x' } });`).some((p) => p.rule === 'proxy'));
  // The polite crawler announces itself with its own User-Agent: allowed.
  assert.deepEqual(sourceProblems(`const http = createHttpClient({ ${ua} });`), []);
});

test('headed, unmodified Playwright passes', () => {
  assert.deepEqual(sourceProblems("import { chromium } from 'playwright';\nconst b = await chromium.launch({ channel: 'chrome', headless: false });"), []);
});

test('the repo check finds a planted file and a planted package, and passes a clean folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-forbidden-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ devDependencies: { '@playwright/test': '1' } }));
    fs.writeFileSync(path.join(dir, 'ok.mjs'), 'export const x = 1;\n');
    fs.mkdirSync(path.join(dir, 'node_modules', 'evil'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'evil', 'i.js'), `x({ ${HEADLESS} })`); // dependencies' own code is not ours
    assert.deepEqual(forbiddenProblems(dir), []);
    fs.writeFileSync(path.join(dir, 'run.mjs'), `await chromium.launch({ ${HEADLESS} });\n`);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { 'playwright-extra': '4' } }));
    const problems = forbiddenProblems(dir);
    assert.ok(problems.some((p) => p.startsWith('run.mjs:1:')), problems.join('\n'));
    assert.ok(problems.some((p) => p.includes('playwright-extra')), problems.join('\n'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('this repo passes the check', () => {
  assert.deepEqual(forbiddenProblems(), []);
});
