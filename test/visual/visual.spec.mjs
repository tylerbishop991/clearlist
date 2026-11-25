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
const PATTERN = 'http://127.0.0.1:4402'; // sample decisions: 8 of 10 Not for me on jobs that don't list pay
const PIXELS = process.platform === 'linux' || process.env.VISUAL_PIXELS === '1';

const SCENES = [
  { name: 'today', path: '/' },
  // Today moved on to the third job (the progress strip and up next follow).
  { name: 'today-third', path: '/', act: async (page) => { for (const _ of [1, 2]) await page.locator('[data-move="1"]').click(); await expect(page.locator('#pane-2')).toBeVisible(); await page.evaluate(() => scrollTo(0, 0)); } },
  // A decision's confirmation, as it shows after a reload.
  { name: 'today-toast', path: '/', init: () => sessionStorage.setItem('clearlist.toast', JSON.stringify({ msg: 'Passed. It moves to Done. Press u to undo.' })), act: async (page) => { await expect(page.locator('#toast')).toBeVisible(); await page.locator('#toast').hover(); }, check: async (page) => page.evaluate(() => {
    // The toast must never sit over the decision buttons (you decide again right after).
    const t = document.getElementById('toast').getBoundingClientRect();
    return [...document.querySelectorAll('.pane:not([hidden]) .vb > *, .tdnav button')].filter((b) => { const r = b.getBoundingClientRect(); return r.height && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }).map((b) => 'the toast covers the "' + b.textContent.trim() + '" button');
  }) },
  // A job to check before applying (the reposted Lakeshore role), so its box is audited too.
  { name: 'today-check', path: '/', act: async (page) => { for (let i = 0; i < 20 && !(await page.locator('.pane:not([hidden]) .lchk').count()); i += 1) await page.locator('[data-move="1"]').click(); await expect(page.locator('.pane:not([hidden]) .lchk')).toBeVisible(); await page.evaluate(() => scrollTo(0, 0)); } },
  // Companies: the employers Clearlist can't read, searchable, by reason.
  { name: 'companies-unread', path: '/companies?view=unread' },
  // The daily run has a problem: the banner.
  { name: 'today-banner', url: `${NO_RUN}/`, act: async (page) => { await expect(page.locator('.banner')).toBeVisible(); } },
  // Clearlist noticed: a pattern in your Not for me picks, offered as a filter.
  { name: 'today-noticed', url: PATTERN + '/', act: async (page) => { await expect(page.locator('section.lnc').filter({ visible: true })).toHaveCount(1); } },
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
  // Editing: one skill open, a skill added from the in-demand list, the save bar showing.
  { name: 'profile-editing', path: '/profile', act: async (page) => { await page.locator('.erow').first().locator('[data-edit]').click(); const add = page.locator('[data-add]').first(); if (await add.count()) await add.click(); else { await page.locator('#add-q').fill('Docker'); await page.locator('[data-add-q]').click(); } await expect(page.locator('#savebar')).toBeVisible(); } },
  // See the effect (the fixture refuses writes, so the answer is given here).
  { name: 'profile-effect', path: '/profile', act: async (page) => { await page.route('**/api/profile/preview', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: "{\"ok\":true,\"effect\":{\"jobs\":16,\"shownBefore\":7,\"shownAfter\":9,\"joined\":[{\"title\":\"QA Analyst\",\"company\":\"Pecan Street Media\",\"from\":58,\"to\":66},{\"title\":\"Application Production Support Analyst II for Scheduling and Customer Portal Systems, Northern Region (Hybrid)\",\"company\":\"The Extraordinarily Long-Named Regional Healthcare Cooperative of North Central Texas\",\"from\":52,\"to\":61}],\"joinedN\":2,\"left\":[],\"leftN\":0,\"up\":11,\"down\":0,\"biggest\":[{\"title\":\"QA Engineer\",\"company\":\"Granite Systems\",\"from\":20,\"to\":44}]}}" })); await page.locator('#add-q').fill('Docker'); await page.locator('[data-add-q]').click(); await page.locator('[data-preview]').click(); await expect(page.locator('#fx')).toBeVisible(); } },
  { name: 'insights', path: '/insights' },
  // A skill chosen from a link (Profile links here), and the Grow filter on.
  { name: 'insights-skill', path: '/insights#skill-sql', act: async (page) => { await expect(page.locator('#skill-sql')).toBeVisible(); await page.locator('[data-f="grow"]').click(); await expect(page.locator('.smapwrap')).toHaveAttribute('data-f', 'grow'); } },
  { name: 'applications', path: '/applications' },
  // The first role's Update panel open: add a step (with Branches from), follow-up, outcome, people, note.
  { name: 'applications-update', path: '/applications', act: async (page) => { await page.locator('details.upd > summary').first().click(); await expect(page.locator('details.upd[open] form[data-op="step"]')).toBeVisible();
    // Opening the panel scrolls it into view; the full-page shot is taken from the top so the sticky bar sits where it always does.
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForFunction(() => window.scrollY === 0); } },
  { name: 'applications-empty', url: `${EMPTY}/applications` },
  // Add an application by hand, open over the page.
  { name: 'applications-add', path: '/applications', act: async (page) => { await page.locator('details.addapp > summary').click(); await expect(page.locator('#new-co')).toBeVisible(); } },
  { name: 'resumes', path: '/resumes' },
  { name: 'original', path: '/resumes/original' },
  { name: 'version', path: '/resumes/version/support' },
  // The hidden Tune résumé page, opened from a job: one approved change, one waiting, the gaps.
  { name: 'tune', path: '/jobs', act: async (page) => { const href = await page.locator('.jlist a.jl').filter({ hasText: 'Redbud Insurance' }).first().getAttribute('href'); await page.goto(`/tune?job=${href.slice(5)}`); await expect(page.locator('#t-chg')).toBeVisible(); } },
  // The résumé on the job itself: the best-fitting base, tuned for this posting.
  { name: 'job-resume', path: '/jobs', act: async (page) => { const href = await page.locator('.jlist a.jl').filter({ hasText: 'Redbud Insurance' }).first().getAttribute('href'); await page.goto(`${href}#resume`); await expect(page.locator('#resume #t-chg')).toBeVisible(); } },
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

// Motion gate (desktop-light only) for Today: moving between jobs animates the new job in, briefly,
// and settles; hovers respond within 200 ms; under reduced motion nothing animates.
const runningOf = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => ({ name: a.animationName || a.constructor.name, d: a.effect.getTiming().duration, delay: a.effect.getTiming().delay || 0 })));
test('motion: runs, stays short, settles, and respects reduced motion', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const base = info.project.use.baseURL;
  const problems = [];
  const live = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await live.newPage();
  await page.goto('/');
  const entrance = await runningOf(page);
  if (!entrance.length) problems.push('no entrance animation on load');
  for (const a of entrance) if (a.d + a.delay > 560) problems.push(`entrance too long: ${a.name} ${a.d}ms + ${a.delay}ms`);
  await page.waitForTimeout(1000);
  const settled = await runningOf(page);
  if (settled.length) problems.push(`animations still running 1s after load: ${settled.map((a) => a.name).join(', ')}`);
  const was = await page.evaluate(() => document.querySelector('.pane:not([hidden])').id);
  await page.keyboard.press('j');
  const own = await page.evaluate(() => { const p = document.querySelector('.pane:not([hidden])'); return { id: p.id, anims: p.getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length, dash: document.querySelector('.dash[aria-current="true"]')?.dataset.i }; });
  if (own.id === was) problems.push('j does not move to the next job');
  if (!own.anims) problems.push('moving to the next job does not animate it in');
  if (own.dash !== own.id.replace('pane-', '')) problems.push('the progress strip does not follow the current job');
  for (const a of await runningOf(page)) if (a.d > 400) problems.push(`next-job animation too long: ${a.d}ms`);
  await page.waitForTimeout(450);
  if ((await runningOf(page)).length) problems.push('next-job animation does not settle within 450 ms');
  const hover = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.pane:not([hidden]) button.save')).transitionDuration) * 1000);
  if (!(hover > 0 && hover <= 200)) problems.push(`button hover transition ${hover}ms (want 1-200)`);
  await live.close();

  const still = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const calm = await still.newPage();
  await calm.goto('/');
  await calm.keyboard.press('j');
  const moving = (await runningOf(calm)).filter((a) => a.d > 20);
  if (moving.length) problems.push(`reduced motion still animates: ${moving.map((a) => `${a.name} ${a.d}ms`).join(', ')}`);
  await still.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

// Motion gate, part 2 (desktop-light): the interactions. Hover and press respond; a refused decision
// (the fixture refuses POSTs) is reported and leaves the job where it was; an accepted one marks the
// progress strip and moves on; counts tick; other pages animate in and settle; reduced motion moves
// on without animating.
test('motion: press, decisions, failure recovery, counts, other pages', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const base = info.project.use.baseURL;
  const problems = [];
  const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference', timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.waitForTimeout(900);
  const save = '.pane:not([hidden]) button.save';
  const border = () => page.evaluate((x) => getComputedStyle(document.querySelector(x)).borderColor, save);
  const rest = await border();
  await page.hover(save);
  await page.waitForTimeout(250);
  if ((await border()) === rest) problems.push('hover does not change the button');
  await page.mouse.down();
  await page.waitForTimeout(150);
  const pressed = await page.evaluate((x) => new DOMMatrixReadOnly(getComputedStyle(document.querySelector(x)).transform).a, save);
  if (!(pressed < 0.99)) problems.push(`press does not move the button (scale ${pressed})`);
  await page.mouse.move(0, 0); await page.mouse.up();
  await page.waitForTimeout(250);

  // Refused: reported, nothing marked, still on the same job.
  await page.evaluate(() => { document.getElementById('toast-msg').textContent = ''; document.getElementById('toast').hidden = true; });
  const start = await page.evaluate(() => document.querySelector('.pane:not([hidden])').id);
  await page.click('.pane:not([hidden]) button[data-act="applied"]');
  await page.waitForTimeout(900);
  const refused = await page.evaluate(() => ({ id: document.querySelector('.pane:not([hidden])').id, toast: document.getElementById('toast-msg').textContent, pressed: document.querySelector('.pane:not([hidden]) button[data-act="applied"]').getAttribute('aria-pressed'), marked: document.querySelectorAll('.dash.d-ap').length }));
  if (!/Not saved/.test(refused.toast)) problems.push(`a failed save is not reported (toast "${refused.toast}")`);
  if (refused.id !== start) problems.push('a failed save still moved on to the next job');
  if (refused.pressed !== 'false' || refused.marked) problems.push('a failed save still marks the job as applied');

  // Accepted: marked on the strip, then on to the next job.
  await page.route('**/api/action', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"id":1}' }));
  await page.click('.pane:not([hidden]) button[data-act="applied"]');
  await page.waitForTimeout(900);
  const accepted = await page.evaluate(() => ({ id: document.querySelector('.pane:not([hidden])').id, marked: document.querySelectorAll('.dash.d-ap').length }));
  if (!accepted.marked) problems.push('an accepted decision does not mark the progress strip');
  if (accepted.id === start) problems.push('an accepted decision does not move on to the next job');
  await page.unroute('**/api/action');

  // Counts tick up from what the tab last saw.
  await page.evaluate(() => sessionStorage.setItem('clearlist.counts', JSON.stringify({ today: 0, done: 0, hidden: 0 })));
  await page.reload();
  const early = Number(await page.textContent('[data-count="today"]'));
  await page.waitForTimeout(700);
  const final = Number(await page.textContent('[data-count="today"]'));
  if (!(final > 0 && early < final)) problems.push(`counts do not tick (${early} -> ${final})`);

  // The other pages animate in and settle.
  for (const [path, sel] of [['/done', '.ledger section'], ['/filtered', '.shred details.group'], ['/settings', '.sheet']]) {
    await page.goto(path);
    const anims = await page.evaluate(() => document.getAnimations().map((a) => a.effect.getTiming()));
    if (!(await page.evaluate((x) => [...document.querySelectorAll(x)].some((e) => e.getAnimations({ subtree: false }).filter((a) => a.playState === 'running').length), sel))) problems.push(`${path}: ${sel} has no entrance animation`);
    for (const t of anims) if (t.duration + (t.delay || 0) > 560) problems.push(`${path}: entrance too long (${t.duration}+${t.delay}ms)`);
    await page.waitForTimeout(800);
    if (await page.evaluate(() => document.getAnimations().some((a) => a.playState === 'running'))) problems.push(`${path}: animations still running after 800 ms`);
  }
  await ctx.close();

  const still = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const calm = await still.newPage();
  await calm.route('**/api/action', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"id":1}' }));
  await calm.goto('/');
  const before = await calm.evaluate(() => document.querySelector('.pane:not([hidden])').id);
  await calm.click('.pane:not([hidden]) button[data-act="applied"]');
  await calm.waitForTimeout(150);
  const calmState = await calm.evaluate(() => { const p = document.querySelector('.pane:not([hidden])'); return { id: p.id, anims: p.getAnimations({ subtree: false }).filter((a) => a.effect.getTiming().duration > 20).length }; });
  if (calmState.id === before) problems.push('reduced motion: a decision does not move on');
  if (calmState.anims) problems.push('reduced motion: moving on still animates the job');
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

test('Applications: a refused change is reported and kept; an accepted one reloads with the panel open', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop-light', 'one project is enough');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
  await page.goto('/applications');
  // Adding by hand, refused by the fixture: the reason shows and the form keeps what you typed.
  await page.locator('details.addapp > summary').click();
  await page.locator('#new-co').fill('Sample Co'); await page.locator('#new-role').fill('Support Analyst');
  await page.locator('form[data-new] button[type="submit"]').click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if ((await page.locator('#new-co').inputValue()) !== 'Sample Co') problems.push('a refused add lost what was typed');
  await page.locator('details.addapp > summary').click();
  await page.evaluate(() => { document.getElementById('toast-msg').textContent = ''; document.getElementById('toast').hidden = true; });
  const panel = page.locator('details.upd').first();
  await panel.locator('summary').click();
  const form = panel.locator('form[data-op="step"]');
  await form.locator('input[name="name"]').fill('Round 2 · panel');
  await form.locator('input[name="date"]').fill('2026-12-01');
  // The fixture refuses writes: the reason is shown and what you typed stays.
  await form.locator('button[type="submit"]').click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if ((await form.locator('input[name="name"]').inputValue()) !== 'Round 2 · panel') problems.push('a refused step lost what was typed');
  if (await form.locator('button[type="submit"]').isDisabled()) problems.push('a refused step left the button disabled');
  let sent = null;
  await page.route('**/api/application', (r) => { sent = r.request().postDataJSON(); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  const id = await panel.getAttribute('id');
  await form.locator('select[name="parentId"]').selectOption({ index: 1 });
  await Promise.all([page.waitForEvent('load'), form.locator('button[type="submit"]').click()]);
  if (!sent || sent.op !== 'step' || sent.name !== 'Round 2 · panel' || sent.date !== '2026-12-01' || typeof sent.parentId !== 'number' || sent.id !== Number(id.slice(4))) problems.push(`the step was sent as ${JSON.stringify(sent)}`);
  if (!(await page.locator(`#${id}`).evaluate((d) => d.open))) problems.push('after saving, the panel is not open again');
  await expect(page.locator('#toast-msg')).toContainText('Step added');
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

// Today: for every job, the decision buttons are on the first screen, without scrolling (owner, Nov 23).
test('Today: every job\'s decision buttons are on the first screen', async ({ page }, info) => {
  const problems = [];
  await page.goto('/');
  const n = await page.locator('.pane').count();
  for (let i = 0; i < n; i += 1) {
    const r = await page.evaluate(() => { const p = document.querySelector('.pane:not([hidden])'); const side = [...document.querySelectorAll('.tdside')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.dataset.i); return { id: p.id, side, bottom: Math.round(p.querySelector('.vb').getBoundingClientRect().bottom) }; });
    if (r.bottom > info.project.use.viewport.height) problems.push(`${r.id}: the decision buttons end ${r.bottom - info.project.use.viewport.height}px below the screen`);
    // Wide screens: the right column shows this job's gap and heads-up, and only this job's.
    if (info.project.name.startsWith('desktop') && (r.side.length !== 1 || `pane-${r.side[0]}` !== r.id)) problems.push(`${r.id}: the right column shows the notes for ${r.side.map((x) => `pane-${x}`).join(', ') || 'no job'}`);
    if (i < n - 1) await page.locator('[data-move="1"]').click();
    await page.evaluate(() => scrollTo(0, 0));
  }
  expect(problems, problems.join('\n')).toEqual([]);
});

test('Insights: choosing a skill shows its detail and pay, follows the address, and filters dim the rest', async ({ browser }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const phone = info.project.name.startsWith('phone');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('script error: ' + e.message));
  await page.goto('/insights');
  const visibleDetail = () => page.evaluate(() => [...document.querySelectorAll('.sdetail')].filter((d) => getComputedStyle(d).display !== 'none').map((d) => d.dataset.s));
  const overlay = () => page.evaluate(() => [...document.querySelectorAll('.paychart .pmine')].map((r) => r.getAttribute('height')).join(','));
  if ((await visibleDetail()).length !== 1) problems.push('on load, not exactly one skill is shown');
  const before = await overlay();
  const target = page.locator(phone ? '.srow' : 'a.dot').filter({ hasText: 'Linux' }).first();
  await target.click();
  await expect(page).toHaveURL(/#skill-linux$/);
  await page.waitForFunction(() => document.querySelector('[data-s="linux"].sel'), null, { timeout: 3000 }).catch(() => {});
  const shown = await visibleDetail();
  if (shown.length !== 1 || shown[0] !== 'linux') problems.push('choosing Linux shows ' + JSON.stringify(shown));
  // The dark bars are the chosen skill's postings: a bar shows exactly where Linux has postings.
  const follows = await page.evaluate(() => { const bins = document.getElementById('skill-linux').dataset.bins.split(',').map(Number); return [...document.querySelectorAll('.paychart .pmine')].every((r, i) => (Number(r.getAttribute('height')) > 0) === (bins[i] > 0)); });
  if (!follows || (await overlay()) === before && before !== (await overlay())) problems.push('the pay chart did not change for the chosen skill');
  if (!(await target.evaluate((e) => e.classList.contains('sel')))) problems.push('the chosen skill is not marked');
  await page.goBack();
  if ((await visibleDetail())[0] === 'linux') problems.push('Back did not leave the chosen skill');
  await page.locator('[data-f="grow"]').click();
  await page.waitForTimeout(400);
  const f = await page.evaluate(() => ({ wrap: document.querySelector('.smapwrap').dataset.f, dimmed: [...document.querySelectorAll('a.dot:not(.z-grow)')].every((d) => getComputedStyle(d).opacity < 0.5), hidden: [...document.querySelectorAll('.srow:not(.z-grow)')].every((d) => getComputedStyle(d).display === 'none') }));
  if (f.wrap !== 'grow' || (!phone && !f.dimmed) || (phone && !f.hidden)) problems.push('the Grow filter does not set the rest aside ' + JSON.stringify(f));
  // Profile links open the map on that skill.
  await page.goto('/profile');
  await page.locator('.psk a[href^="/insights#skill-"], .erow a.askn').first().click();
  await expect(page).toHaveURL(/insights#skill-/);
  const want = page.url().split('#skill-')[1];
  if ((await visibleDetail())[0] !== want) problems.push('a Profile link does not open the map on its skill');
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

test('Today follow-ups: Done and Tomorrow send the right change; a refused one is reported and kept', async ({ browser }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const phone = info.project.name.startsWith('phone');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('script error: ' + e.message));
  await page.goto('/');
  const q = page.locator('details.fuq');
  if (phone && (await q.evaluate((d) => d.open))) problems.push('on a phone the follow-ups do not start folded');
  if (phone) await q.locator('summary').click();
  const first = q.locator('.fui').first();
  await first.locator('[data-fu="done"]').click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if (await first.locator('[data-fu="done"]').isDisabled()) problems.push('a refused follow-up left its buttons disabled');
  const sent = [];
  await page.route('**/api/application', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await Promise.all([page.waitForEvent('load'), first.locator('[data-fu="done"]').click()]);
  await expect(page.locator('#toast-msg')).toContainText('Follow-up done');
  if (phone) await page.locator('details.fuq summary').click();
  await Promise.all([page.waitForEvent('load'), page.locator('details.fuq .fui').first().locator('[data-fu="1"]').click()]);
  const tomorrow = await page.evaluate(() => { const d = new Date(Date.now() + 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  if (!(sent[0] && sent[0].op === 'follow_up' && sent[0].done === true && sent[0].date === '')) problems.push('Done sent ' + JSON.stringify(sent[0]));
  if (!(sent[1] && sent[1].op === 'follow_up' && sent[1].date === tomorrow && !sent[1].done)) problems.push('Tomorrow sent ' + JSON.stringify(sent[1]));
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

test('Profile editing: the draft follows the form, preview and save send it, a refused save keeps your changes', async ({ browser }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const phone = info.project.name.startsWith('phone');
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: info.project.use.viewport, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('script error: ' + e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto('/profile');
  if (await page.locator('#savebar').isVisible()) problems.push('the save bar shows before any change');
  const row = page.locator('.erow[data-id="sql"]');
  await row.locator('[data-edit]').click();
  await row.locator('input[type=radio][value="advanced"]').check({ force: true });
  await row.locator('[data-years]').fill('5');
  await row.locator('[data-evidence]').fill('Oracle SQL checks at a telecom');
  await page.locator('.erow[data-id="linux"] [data-edit]').click();
  await page.locator('.erow[data-id="linux"] [data-remove]').click();
  await page.locator('#add-q').fill('Docker'); await page.locator('[data-add-q]').click();
  await expect(page.locator('#savebar')).toBeVisible();
  const words = await page.locator('#changes').innerText();
  for (const w of ['SQL edited', 'Linux removed', 'Docker added']) if (!words.includes(w)) problems.push('the save bar does not say ' + w + ' (' + words + ')');
  if ((await row.locator('[data-lvword]').innerText()) !== 'Strong') problems.push('the level label does not follow the choice');
  const sent = [];
  await page.route('**/api/profile/**', (r) => { const u = r.request().url(); sent.push({ u, body: r.request().postDataJSON() }); if (u.endsWith('/preview')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, effect: { jobs: 3, shownBefore: 2, shownAfter: 3, joined: [{ title: '<b>x</b>', company: 'Co', from: 50, to: 60 }], joinedN: 1, left: [], leftN: 0, up: 2, down: 0, biggest: [] } }) }); return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }); });
  await page.locator('[data-preview]').click();
  await expect(page.locator('#fx')).toBeVisible();
  if (!(await page.locator('#fx-h').innerText()).includes('1 more job')) problems.push('the effect headline is wrong');
  if ((await page.locator('#fx-body b').filter({ hasText: '<b>x</b>' }).count()) !== 1) problems.push('a job title in the effect is not shown as plain text');
  const d = sent[0] && sent[0].body.draft;
  if (!d || d.skills.sql?.level !== 'advanced' || d.skills.sql?.years !== 5 || d.skills.sql?.evidence !== 'Oracle SQL checks at a telecom' || d.skills.linux || !d.skills.docker || d.skills.docker.level !== 'basic') problems.push('the draft sent is ' + JSON.stringify(d && d.skills));
  await page.locator('[data-close-fx]').click();
  await page.locator('[data-save]').click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if (!(await page.locator('#savebar').isVisible()) || (await page.locator('.erow[data-id="docker"]').count()) !== 1) problems.push('a refused save lost your changes');
  if (!sent[1] || !sent[1].u.endsWith('/save') || sent[1].body.draft.skills.sql.level !== 'advanced') problems.push('save did not send the draft');
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

// Listing check: a job reposted twice says "Check before applying" in its Fit box, next to the
// decision (on a phone, right under the buttons); a job with no signs says nothing extra.
test('Today: a job to check before applying says so beside the decision, and the others stay quiet', async ({ page }, info) => {
  await page.goto('/');
  const n = await page.locator('.pane').count();
  const seen = [];
  for (let i = 0; i < n; i += 1) {
    const r = await page.evaluate(() => {
      const p = document.querySelector('.pane:not([hidden])');
      const c = p.querySelector('.verdict .lchk');
      const vb = p.querySelector('.vb').getBoundingClientRect();
      return { title: p.querySelector('h2').textContent, check: c && c.getBoundingClientRect().height ? c.textContent : null, gap: c ? Math.round(Math.min(Math.abs(c.getBoundingClientRect().top - vb.bottom), Math.abs(vb.top - c.getBoundingClientRect().bottom))) : null };
    });
    seen.push(r);
    if (i < n - 1) await page.locator('[data-move="1"]').click();
  }
  const flagged = seen.filter((r) => r.check);
  expect(flagged.map((r) => r.title), 'only the reposted Lakeshore role is flagged').toEqual(['Application Support Analyst']);
  expect(flagged[0].check).toMatch(/^Check before applying: reposted 2 times in 90 days\. Open the posting/);
  expect(flagged[0].gap, 'the check sits right beside the decision buttons').toBeLessThan(info.project.name.startsWith('phone') ? 24 : 200);
});

test('Today: the résumé hub loads the tuned résumé, follows the picker, and stays quiet on phones', async ({ page }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const briefs = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/tune/brief')) briefs.push(JSON.parse(r.postData() || '{}')); });
  await page.goto('/');
  if (info.project.name.startsWith('phone')) {
    await page.waitForTimeout(600);
    expect(briefs, 'no tuning for a hub nobody sees').toEqual([]);
    return;
  }
  const hub = page.locator('.tdside:not([hidden]) .rhub');
  await expect(hub.locator('[data-hub-tune] .rhk').first()).toContainText(/^Tuned /);
  await expect(hub.locator('[data-hub-picked]')).toBeHidden();
  const sel = page.locator('.pane:not([hidden]) select[data-res-base]');
  const other = await sel.locator('option:not([selected])').first().getAttribute('value');
  const otherName = await sel.locator(`option[value="${other}"]`).getAttribute('data-name');
  await sel.selectOption(other);
  await expect(hub.locator('[data-hub-name]')).toHaveText(otherName);
  await expect(hub.locator('[data-hub-picked]')).toBeVisible();
  await expect(hub.locator('.rhwhy')).toBeHidden();
  await expect(hub.locator('[data-hub-tune] .rhk').first()).toContainText(`Tuned ${otherName}`);
  expect(briefs.map((b) => b.base)).toEqual([await page.locator('.tdside:not([hidden]) .rhub').getAttribute('data-base'), other]);
});

test('Version beside your original: rows pair your lines with the version, keys move, left-out lines listed', async ({ page }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/resumes/version/support');
  const rows = page.locator('.vrow');
  expect(await rows.count()).toBeGreaterThan(2);
  await expect(page.locator('.vrow .vtag.vrew').first()).toBeVisible();
  await expect(page.locator('.vrow .vl p').first()).not.toHaveText('');
  await expect(page.locator('.vrow.cur')).toHaveCount(1);
  const first = await page.locator('.vrow.cur').getAttribute('data-line-id');
  await page.keyboard.press('j');
  expect(await page.locator('.vrow.cur').getAttribute('data-line-id')).not.toBe(first);
  await page.keyboard.press('e');
  await expect(page.locator('.vrow.cur form[data-rewordform]')).toBeVisible();
  await expect(page.locator('.vleft li').first()).toBeVisible();
  await expect(page.locator('.vsheet .rname')).toBeVisible();
  await page.locator('button[data-filter="reworded"]').click();
  expect(await page.locator('.vrow:visible').evaluateAll((els) => els.every((e) => e.dataset.label === 'reworded'))).toBe(true);
  await page.locator('button[data-filter="all"]').click();
  await page.goto('/resumes');
  await expect(page.locator('a.cb[href="/resumes/version/support"]')).toBeVisible();
  await expect(page.locator('a[href="/resumes/original"]')).toBeVisible();
  expect(errors).toEqual([]);
});
