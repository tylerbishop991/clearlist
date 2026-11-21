// The visual gate. Every scene, in every project (desktop/phone × light/dark), must:
//   1. load with no console errors, page errors or Content-Security-Policy violations;
//   2. pass the in-page audit: text contrast (WCAG AA), no horizontal scroll, no clipped text,
//      touch targets, no overlapping controls, accessible names;
//   3. show a visible focus ring on every keyboard stop (first 25 Tab presses);
//   4. match the approved screenshot (Linux CI only; strict: 0.1% of pixels).
// A failure lists every problem at once, so one run tells you everything to fix.
import { test, expect } from '@playwright/test';
import { audit, focusRing } from './audit.js';

const EMPTY = 'http://127.0.0.1:4400';
const PIXELS = process.platform === 'linux' || process.env.VISUAL_PIXELS === '1';

const SCENES = [
  { name: 'today', path: '/' },
  { name: 'today-reason', path: '/', act: async (page) => { await page.keyboard.press('n'); await expect(page.locator('#pop')).toBeVisible(); } },
  { name: 'today-keys', path: '/', act: async (page) => { await page.keyboard.press('?'); await expect(page.locator('#keys')).toBeVisible(); } },
  // The phone job view is scrolled with a fixed action bar: capture what the phone shows, not a stitched full page.
  { name: 'today-job', path: '/', phoneOnly: true, viewportOnly: true, act: async (page) => { await page.locator('.row').nth(1).click(); await expect(page.locator('#today')).toHaveClass(/reading/); } },
  { name: 'done', path: '/done' },
  { name: 'filtered', path: '/filtered', act: async (page) => { for (const d of await page.locator('details.group').all()) await d.evaluate((e) => { e.open = true; }); } },
  { name: 'settings', path: '/settings' },
  { name: 'empty', url: `${EMPTY}/` },
];

for (const scene of SCENES) {
  test(scene.name, async ({ page }, info) => {
    const phone = info.project.name.startsWith('phone');
    test.skip(scene.phoneOnly && !phone, 'phone-only scene');
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => { (window.__csp ||= []).push(`${e.violatedDirective} ${e.blockedURI}`); });
    });
    const res = await page.goto(scene.url || scene.path);
    expect(res.status(), 'HTTP status').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    if (scene.act) await scene.act(page);

    const problems = [...errors, ...(await page.evaluate(() => window.__csp || [])).map((v) => `CSP violation: ${v}`)];
    problems.push(...(await page.evaluate(audit, { phone })));

    // Keyboard focus: every stop must show a ring. Done on a fresh load so the screenshot is unaffected.
    const focusPage = await page.context().newPage();
    await focusPage.goto(scene.url || scene.path);
    for (let i = 0; i < 25; i += 1) {
      await focusPage.keyboard.press('Tab');
      const miss = await focusPage.evaluate(focusRing);
      if (miss && !problems.includes(`focus: ${miss}`)) problems.push(`focus: ${miss}`);
    }
    await focusPage.close();

    expect.soft(problems, `${problems.length} visual problem(s) on ${scene.name} (${info.project.name}):\n  ${problems.join('\n  ')}`).toEqual([]);
    if (PIXELS) await expect.soft(page).toHaveScreenshot(`${info.project.name}-${scene.name}.png`, { fullPage: !scene.viewportOnly });
  });
}
