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
  { name: 'today-toast', path: '/', init: () => sessionStorage.setItem('clearlist.toast', JSON.stringify({ msg: 'Not for me · Pay · Application Production Support Analyst II for Scheduling and Customer Portal Systems', undo: { key: 'x', prev: null } })), act: async (page) => { await page.locator('#toast').hover(); await expect(page.locator('#toast')).toBeVisible(); await page.mouse.move(0, 0); await page.locator('#toast').focus().catch(() => {}); }, check: async (page) => page.evaluate(() => {
    // The toast must never sit over the decision buttons (you decide again right after a stamp).
    const t = document.getElementById('toast').getBoundingClientRect();
    return [...document.querySelectorAll('.actions .b')].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }).map((b) => 'the toast covers the "' + b.textContent.trim().replace(/s+/g, ' ') + '" button');
  }) },
  // The saved job selected: its panel offers Unsave.
  { name: 'today-saved', path: '/', act: async (page) => { await page.locator('[aria-labelledby=saved-l] .row').first().click(); await expect(page.locator('[data-act=cleared]:visible').first()).toBeVisible(); await page.evaluate(() => scrollTo(0, 0)); } },
  // Phone job view scrolled to the end: the last section must clear the fixed action bar.
  { name: 'today-job-end', path: '/', phoneOnly: true, viewportOnly: true, act: async (page) => { await page.locator('.row').nth(1).click(); await expect(page.locator('#job-1')).toBeVisible(); await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); }, check: async (page) => page.evaluate(() => { const bar = [...document.querySelectorAll('.actions')].find((e) => e.getBoundingClientRect().height > 0).getBoundingClientRect(); const last = [...document.querySelectorAll('section.job:not([hidden]) .sec')].pop().getBoundingClientRect(); return last.bottom > bar.top + 1 ? [`content hidden under the action bar: last section ends at ${Math.round(last.bottom)}px, bar starts at ${Math.round(bar.top)}px`] : []; }) },
  // The daily run has a problem: the banner.
  { name: 'today-banner', url: `${NO_RUN}/`, act: async (page) => { await expect(page.locator('.banner')).toBeVisible(); } },
  { name: 'done', path: '/done' },
  { name: 'filtered', path: '/filtered', act: async (page) => { for (const d of await page.locator('details.group').all()) await d.evaluate((e) => { e.open = true; }); } },
  { name: 'settings', path: '/settings' },
  { name: 'empty', url: `${EMPTY}/` },
  { name: 'jobs', path: '/jobs' },
  { name: 'jobs-search', path: '/jobs?q=support&min=55' },
  { name: 'job', path: '/jobs', act: async (page) => { await page.goto(await page.locator('.jlist a.jl').first().getAttribute('href')); await expect(page.locator('h1.title')).toBeVisible(); } },
  { name: 'companies', path: '/companies' },
  { name: 'company', path: '/companies', act: async (page) => { await page.goto(await page.locator('table.register a[href^="/company/"]').first().getAttribute('href')); await expect(page.locator('h1.title')).toBeVisible(); } },
  { name: 'profile', path: '/profile' },
  { name: 'insights', path: '/insights' },
  { name: 'applications', path: '/applications' },
  { name: 'resumes', path: '/resumes' },
  { name: 'welcome', path: '/welcome' },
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
    // Exactly one decision bar is visible: the card's own on wide screens, the shared one on phones.
    const bars = await page.evaluate(() => [...document.querySelectorAll('.actions')].filter((e) => getComputedStyle(e).display !== 'none' && !e.closest('[hidden]')).length);
    if (scene.path === '/' && !scene.url && bars > 1) problems.push(`${bars} decision bars are visible at once`);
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
  const own = await page.evaluate(() => ({ card: document.querySelector('section.job:not([hidden])').getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length, chip: document.querySelector('.row[aria-selected="true"]').getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length }));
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

// Motion gate, part 2 (desktop-light): the interactions themselves. Hover lifts and press shrinks a
// button; a decision flies the card out and, when saving fails (the fixture refuses POSTs), brings
// it back and forgets the slide-in; counts tick; the other pages animate in and settle; and under
// reduced motion a decision does not animate at all.
test('motion: press, decisions, failure recovery, counts, other pages', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const base = info.project.use.baseURL;
  const problems = [];
  const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.waitForTimeout(900);
  const matrix = (sel) => page.evaluate((s) => { const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector(s)).transform); return { a: m.a, f: m.f }; }, sel);
  const save = 'section.job:not([hidden]) [data-act="saved"]';
  const border = () => page.evaluate((s) => getComputedStyle(document.querySelector(s)).borderColor, save);
  const rest = await border();
  await page.hover(save);
  await page.waitForTimeout(250);
  if ((await border()) === rest) problems.push('hover does not change the button');
  const hovered = await matrix(save);
  await page.mouse.down();
  await page.waitForTimeout(150);
  const pressed = await matrix(save);
  if (!(pressed.a < 0.99 || pressed.f > hovered.f + 0.5)) problems.push(`press does not move the button (scale ${pressed.a}, y ${pressed.f})`);
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);

  // A decision: the card flies out; the fixture refuses the save, so it must come back.
  // Start from a clean toast so a stale message cannot satisfy the failure check.
  await page.evaluate(() => { document.getElementById('toast-msg').textContent = ''; document.getElementById('toast').hidden = true; });
  await page.click('section.job:not([hidden]) [data-act="applied"]');
  const flying = await page.evaluate(() => document.querySelector('section.job:not([hidden])').getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length);
  if (!flying) problems.push('a decision does not animate the card out');
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => { const s = document.querySelector('section.job:not([hidden])'); return { opacity: getComputedStyle(s).opacity, anims: s.getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length, toast: document.getElementById('toast-msg').textContent, enter: sessionStorage.getItem('clearlist.enter') }; });
  if (after.opacity !== '1' || after.anims) problems.push(`after a failed save the card is not restored (opacity ${after.opacity}, ${after.anims} animations)`);
  if (!/Could not save/.test(after.toast)) problems.push(`a failed save is not reported (toast "${after.toast}")`);
  if (after.enter !== null) problems.push('a failed save leaves the slide-in flag behind');

  // Drag: a small nudge never decides; a long drag right does (the fixture then refuses the save).
  const box = await page.locator('section.job:not([hidden]) .score').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.evaluate(() => { document.getElementById('toast-msg').textContent = ''; document.getElementById('toast').hidden = true; });
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 14, cy, { steps: 1 }); await page.mouse.up();
  await page.waitForTimeout(400);
  const nudge = await page.evaluate(() => ({ toast: document.getElementById('toast-msg').textContent, tf: document.querySelector('section.job:not([hidden])').style.transform }));
  if (nudge.toast) problems.push(`a 14 px nudge made a decision (toast "${nudge.toast}")`);
  if (nudge.tf) problems.push(`the card did not settle after a nudge (${nudge.tf})`);
  await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 80, cy, { steps: 6 });
  const dragging = await page.evaluate(() => { const s = document.querySelector('section.job:not([hidden])'); return { tf: s.style.transform, stamp: getComputedStyle(s.querySelector('.stamp')).opacity, sel: String(getSelection()) }; });
  if (!/rotate/.test(dragging.tf)) problems.push('dragging does not move and tilt the card');
  if (!(Number(dragging.stamp) > 0.3)) problems.push(`the stamp does not fade in while dragging (opacity ${dragging.stamp})`);
  if (dragging.sel) problems.push(`dragging selects text ("${dragging.sel.slice(0, 30)}")`);
  await page.mouse.move(cx + 170, cy, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(700);
  const dropped = await page.evaluate(() => ({ toast: document.getElementById('toast-msg').textContent, op: getComputedStyle(document.querySelector('section.job:not([hidden])')).opacity }));
  if (!/Could not save/.test(dropped.toast)) problems.push('a long drag right does not decide');
  if (dropped.op !== '1') problems.push('after a refused drag decision the card is not restored');

  // Counts tick up from what the tab last saw.
  await page.evaluate(() => sessionStorage.setItem('clearlist.counts', JSON.stringify({ today: 0, done: 0, hidden: 0 })));
  await page.reload();
  const early = Number(await page.textContent('[data-count="hidden"]'));
  await page.waitForTimeout(700);
  const final = Number(await page.textContent('[data-count="hidden"]'));
  if (!(final > 0 && early < final)) problems.push(`counts do not tick (${early} -> ${final})`);

  // The other pages animate in and settle.
  for (const [path, own] of [['/done', '.ledger section'], ['/filtered', '.shred details.group'], ['/settings', '.sheet']]) {
    await page.goto(path);
    const anims = await page.evaluate(() => document.getAnimations().map((a) => a.effect.getTiming()));
    // The page's own content must animate in, not just the shared header and run card.
    if (!(await page.evaluate((sel) => [...document.querySelectorAll(sel)].some((e) => e.getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length), own))) problems.push(`${path}: ${own} has no entrance animation`);
    for (const t of anims) if (t.duration + (t.delay || 0) > 560) problems.push(`${path}: entrance too long (${t.duration}+${t.delay}ms)`);
    await page.waitForTimeout(800);
    if (await page.evaluate(() => document.getAnimations().some((a) => a.playState === 'running'))) problems.push(`${path}: animations still running after 800 ms`);
  }
  await ctx.close();

  const still = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const calm = await still.newPage();
  await calm.goto('/');
  await calm.click('section.job:not([hidden]) [data-act="applied"]');
  const calmAnims = await calm.evaluate(() => document.querySelector('section.job:not([hidden])').getAnimations({ subtree: false }).filter((a) => a.effect.getTiming().duration > 20).length);
  if (calmAnims) problems.push('reduced motion: a decision still animates the card');
  await still.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

test('Jobs: picking a job shows it in the pane, keys move, and Save updates in place', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
  await page.goto('/jobs');
  const items = page.locator('a.jl');
  if ((await items.count()) < 2) problems.push('fewer than two matched jobs in the fixture');
  await items.nth(1).click();
  if (!(await page.locator('#pane-1').isVisible()) || (await page.locator('#pane-0').isVisible())) problems.push('clicking a job did not show its pane');
  if (!/\/jobs/.test(page.url())) problems.push('clicking a job navigated away instead of using the pane');
  await page.keyboard.press('ArrowDown');
  if (!(await page.locator('#pane-2').isVisible())) problems.push('arrow down did not move to the next job');
  // The fixture refuses writes; answer decisions here: first a failure, then success.
  const save = page.locator('#pane-2 button.save');
  await page.route('**/api/action', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }));
  await save.click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if ((await save.getAttribute('aria-pressed')) !== 'false') problems.push('a failed save still shows as saved');
  await page.unroute('**/api/action');
  await page.route('**/api/action', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"id":1}' }));
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  if (!(await page.locator('[data-tag="2"]').isVisible())) problems.push('the list did not tag the saved job');
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  if (await page.locator('[data-tag="2"]').isVisible()) problems.push('unsaving left the tag in the list');
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

test('Jobs on a phone: tapping a job opens its detail as a sheet, and Back closes it', async ({ browser }, info) => {
  test.skip(info.project.name !== 'phone-light', 'one phone project is enough');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
  await page.goto('/jobs');
  if (await page.locator('.dcol').isVisible()) problems.push('the detail shows before a job is tapped');
  await page.locator('a.jl').nth(1).click();
  await expect(page.locator('#pane-1')).toBeVisible();
  if (!/\/jobs/.test(page.url())) problems.push('tapping navigated away instead of opening the sheet');
  // Measure once the slide-in has settled.
  await page.waitForFunction(() => document.querySelector('.dcol').getAnimations().every((x) => x.playState !== 'running'));
  const box = await page.locator('.dcol').boundingBox();
  if (!box || box.width < 380 || box.y > 1) problems.push(`the sheet does not cover the screen (${JSON.stringify(box)})`);
  const audit = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  if (audit) problems.push('the sheet scrolls sideways');
  await page.locator('.sheetbar .back').click();
  await expect(page.locator('.dcol')).toBeHidden();
  await expect(page.locator('a.jl').nth(1)).toBeFocused();
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});
