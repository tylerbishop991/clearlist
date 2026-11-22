// Local design review helper: full-page screenshots of every page against a running server
// (the fixture, or the branch on a scratch copy of the data). Not part of the gate.
//   node test/visual/shots.mjs [outDir] [baseUrl]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = process.argv[2] || '.visual/shots';
const base = process.argv[3] || 'http://127.0.0.1:4399';
fs.mkdirSync(out, { recursive: true });
const PAGES = ['/', '/done', '/filtered', '/settings', '/applications', '/jobs', '/companies', '/profile', '/insights', '/resumes', '/welcome', 'job', 'company'];
const browser = await chromium.launch();
for (const [name, vp, scheme] of [['desktop-dark', { width: 1440, height: 900 }, 'dark'], ['desktop-light', { width: 1440, height: 900 }, 'light'], ['phone-dark', { width: 390, height: 844 }, 'dark']]) {
  const page = await browser.newPage({ viewport: vp, colorScheme: scheme, reducedMotion: 'reduce', timezoneId: 'America/Chicago' });
  for (const p of PAGES) {
    let target = p;
    // A real job and company: the first ones the Jobs and Companies registers link to.
    if (p === 'job') { await page.goto(`${base}/jobs`); target = (await page.evaluate(() => document.querySelector('table.register a[href^="/job/"]')?.getAttribute('href'))) || '/jobs'; }
    if (p === 'company') { await page.goto(`${base}/companies`); target = (await page.evaluate(() => document.querySelector('table.register a[href^="/company/"]')?.getAttribute('href'))) || '/companies'; }
    await page.goto(base + target);
    if (p === '/filtered') await page.evaluate(() => { const d = document.querySelector('details.group'); if (d) d.open = true; });
    const file = p === '/' ? 'today' : p.replace(/^\//, '').replace(/\//g, '-');
    await page.screenshot({ path: path.join(out, `${name}-${file}.png`), fullPage: !name.startsWith('phone') });
  }
  await page.close();
}
await browser.close();
console.log('shots in', out);
