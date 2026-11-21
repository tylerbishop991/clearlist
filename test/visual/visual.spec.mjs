// The visual gate. Every scene, in every project (desktop/phone × light/dark), must:
//   1. load with no console errors, page errors or Content-Security-Policy violations;
//   2. pass the in-page audit: text contrast (WCAG AA), no horizontal scroll, no clipped text,
//      touch targets, no overlapping controls, accessible names;
//   3. match the approved screenshot (Linux CI only; at most 25 pixels may differ, colour-sensitive);
//   4. show a visible focus ring on every keyboard stop (25 Tab presses, in the scene's own state).
// A failure lists every problem at once, so one run tells you everything to fix.
import { test, expect } from '@playwright/test';
import { audit, focusRing } from './audit.js';

const EMPTY = 'http://127.0.0.1:4400';
const NO_RUN = 'http://127.0.0.1:4401';
const PIXELS = process.platform === 'linux' || process.env.VISUAL_PIXELS === '1';

const SCENES = [
  { name: 'today', path: '/' },
  { name: 'today-reason', path: '/', act: async (page) => { await page.keyboard.press('n'); await expect(page.locator('#pop')).toBeVisible(); } },
  { name: 'today-keys', path: '/', act: async (page) => { await page.keyboard.press('?'); await expect(page.locator('#keys')).toBeVisible(); } },
  // The phone job view is scrolled with a fixed action bar: capture what the phone shows, not a stitched full page.
  { name: 'today-job', path: '/', phoneOnly: true, viewportOnly: true, act: async (page) => { await page.locator('.row').nth(1).click(); await expect(page.locator('#job-1')).toBeVisible(); } },
  // A decision's confirmation, as it shows after the reload.
  { name: 'today-toast', path: '/', init: () => sessionStorage.setItem('clearlist.toast', JSON.stringify({ msg: 'Not for me · Pay · Application Production Support Analyst II for Scheduling and Customer Portal Systems', undo: { key: 'x', prev: null } })), act: async (page) => { await page.locator('#toast').hover(); await expect(page.locator('#toast')).toBeVisible(); await page.mouse.move(0, 0); await page.locator('#toast').focus().catch(() => {}); } },
  // The saved job selected: its panel offers Unsave.
  { name: 'today-saved', path: '/', act: async (page) => { await page.locator('[aria-labelledby=saved-l] .row').first().click(); await expect(page.locator('section.job:not([hidden]) [data-act=cleared]')).toBeVisible(); await page.evaluate(() => scrollTo(0, 0)); } },
  // Phone job view scrolled to the end: the last section must clear the fixed action bar.
  { name: 'today-job-end', path: '/', phoneOnly: true, viewportOnly: true, act: async (page) => { await page.locator('.row').nth(1).click(); await expect(page.locator('#job-1')).toBeVisible(); await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); }, check: async (page) => page.evaluate(() => { const bar = document.querySelector('section.job:not([hidden]) .actions').getBoundingClientRect(); const last = [...document.querySelectorAll('section.job:not([hidden]) .sec')].pop().getBoundingClientRect(); return last.bottom > bar.top + 1 ? [`content hidden under the action bar: last section ends at ${Math.round(last.bottom)}px, bar starts at ${Math.round(bar.top)}px`] : []; }) },
  // The daily run has a problem: the banner.
  { name: 'today-banner', url: `${NO_RUN}/`, act: async (page) => { await expect(page.locator('.banner')).toBeVisible(); } },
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
    if (scene.init) await page.addInitScript(scene.init);
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => { (window.__csp ||= []).push(`${e.violatedDirective} ${e.blockedURI}`); });
    });
    const res = await page.goto(scene.url || scene.path);
    expect(res.status(), 'HTTP status').toBe(200);
    await page.evaluate(() => document.fonts.ready);
    if (scene.act) await scene.act(page);

    const problems = [...errors, ...(await page.evaluate(() => window.__csp || [])).map((v) => `CSP violation: ${v}`)];
    problems.push(...(await page.evaluate(audit, { phone })));
    if (scene.check) problems.push(...(await scene.check(page)));

    // Phone Today has a fixed dock: capture what the phone shows, not a stitched full page.
    const viewportOnly = scene.viewportOnly || (phone && scene.name.startsWith('today'));
    if (PIXELS) await expect.soft(page).toHaveScreenshot(`${info.project.name}-${scene.name}.png`, { fullPage: !viewportOnly });

    // Keyboard focus, in the scene's own state (popover, dialog, phone job view): every stop shows a ring.
    for (let i = 0; i < 25; i += 1) {
      await page.keyboard.press('Tab');
      const miss = await page.evaluate(focusRing);
      if (miss && !problems.includes(`focus: ${miss}`)) problems.push(`focus: ${miss}`);
    }
    expect.soft(problems, `${problems.length} visual problem(s) on ${scene.name} (${info.project.name}):\n  ${problems.join('\n  ')}`).toEqual([]);
  });
}

// Motion gate (desktop-light only): with motion allowed, moving between jobs must animate, every
// animation must be short (<= 400 ms) and settle; hovers must respond in
// <= 200 ms; with reduced motion nothing may animate.
test('motion: runs, stays short, settles, and respects reduced motion', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const base = info.project.use.baseURL;
  const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => ({ name: a.animationName || a.constructor.name, d: a.effect.getTiming().duration, delay: a.effect.getTiming().delay || 0 })));
  const problems = [];

  const live = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await live.newPage();
  await page.goto('/');
  const entrance = await running(page);
  if (!entrance.length) problems.push('no entrance animation on load');
  for (const a of entrance) if (a.d + a.delay > 560) problems.push(`entrance too long: ${a.name} ${a.d}ms + ${a.delay}ms`);
  await page.waitForTimeout(1000);
  const settled = await running(page);
  if (settled.length) problems.push(`animations still running 1s after load: ${settled.map((a) => a.name).join(', ')}`);
  await page.keyboard.press('j');
  const move = await running(page);
  // The card itself must slide in, and the chosen chip must respond (not just the ring redrawing).
  const own = await page.evaluate(() => ({ card: document.querySelector('section.job:not([hidden])').getAnimations({ subtree: false }).length, chip: document.querySelector('.row[aria-selected="true"]').getAnimations({ subtree: false }).length }));
  if (!own.card) problems.push('moving to the next job does not animate the card');
  if (!own.chip) problems.push('moving to the next job does not animate the chosen chip');
  for (const a of move) if (a.d > 400) problems.push(`next-job animation too long: ${a.d}ms`);
  await page.waitForTimeout(450);
  if ((await running(page)).length) problems.push('next-job animation does not settle within 450 ms');
  const hover = await page.evaluate(() => { const b = document.querySelector('section.job:not([hidden]) [data-act="saved"]'); return parseFloat(getComputedStyle(b).transitionDuration) * 1000; });
  if (!(hover > 0 && hover <= 200)) problems.push(`button hover transition ${hover}ms (want 1-200)`);
  await live.close();

  const still = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const calm = await still.newPage();
  await calm.goto('/');
  await calm.keyboard.press('j');
  const moving = (await running(calm)).filter((a) => a.d > 20);
  if (moving.length) problems.push(`reduced motion still animates: ${moving.map((a) => `${a.name} ${a.d}ms`).join(', ')}`);
  await still.close();

  expect(problems, problems.join('\n')).toEqual([]);
});
