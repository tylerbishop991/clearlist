// Behaviour of filters that learn from your choices, on the fixture with a sample pattern (port + 3).
import { test, expect } from '@playwright/test';

const PATTERN = 'http://127.0.0.1:4402';

test('Clearlist noticed: one card where it can be seen, buttons send the choice, a refused one is reported', async ({ browser }, info) => {
  test.skip(!['desktop-light', 'phone-light'].includes(info.project.name), 'one desktop and one phone');
  const phone = info.project.name.startsWith('phone');
  const ctx = await browser.newContext({ baseURL: PATTERN, viewport: info.project.use.viewport, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US' });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
  await page.goto('/');
  const card = page.locator('section.lnc').filter({ visible: true });
  if ((await card.count()) !== 1) problems.push(`${await card.count()} visible noticed cards (want 1)`);
  const box = await card.first().boundingBox();
  if (!box || box.y > info.project.use.viewport.height) problems.push(`the noticed card is below the first screen (${JSON.stringify(box)})`);
  const text = await card.first().innerText();
  if (!/You said Not for me to 8 of 10 jobs that don't list pay/.test(text)) problems.push(`the card says: ${text.slice(0, 120)}`);
  // The fixture refuses writes: reported, buttons usable again.
  await card.first().locator('[data-learn="lower"]').click();
  await expect(page.locator('#toast-msg')).toContainText('Not saved');
  if (await card.first().locator('[data-learn="lower"]').isDisabled()) problems.push('a refused choice left the buttons disabled');
  const sent = [];
  await page.route('**/api/learned', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await Promise.all([page.waitForEvent('load'), card.first().locator('[data-learn="dismiss"]').click()]);
  await expect(page.locator('#toast-msg')).toContainText('keeps showing these');
  if (!(sent[0] && sent[0].trait === 'nopay' && sent[0].action === 'dismiss')) problems.push(`No, keep showing these sent ${JSON.stringify(sent[0])}`);
  await ctx.close();
  expect(problems, problems.join('\n')).toEqual([]);
});
