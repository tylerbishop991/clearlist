// Local design review helper: the whole Today flow in motion, as frame strips, at several sizes.
// Run against a server that accepts decisions on a throwaway copy of the store, e.g.
//   node test/visual/flow.mjs <outDir> http://127.0.0.1:4330
// Frames: load (0/150/400 ms), next job (j), Applied stamp + fly + next card, drag halfway, Pass.
// Not part of the gate.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = process.argv[2] || '.visual/flow';
const base = process.argv[3] || 'http://127.0.0.1:4330';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const sizes = [['wide', 1600, 1000], ['laptop', 1280, 800], ['tablet', 820, 1100], ['phone', 390, 844]];
for (const [name, width, height] of sizes) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: 'dark', reducedMotion: 'no-preference' });
  // A frame taken while the page reloads after a decision can fail; skip it rather than stop.
  const shot = (tag) => page.screenshot({ path: path.join(out, `${name}-${tag}.png`) }).catch(() => {});
  await page.goto(base + '/');
  await shot('load-000'); await page.waitForTimeout(150); await shot('load-150'); await page.waitForTimeout(250); await shot('load-400');
  await page.keyboard.press('j'); await page.waitForTimeout(90); await shot('next-090'); await page.waitForTimeout(200); await shot('next-290');
  // Drag the card halfway: it should rotate and the APPLIED stamp should fade in.
  const card = await page.locator('section.job:not([hidden]) .cardhead').boundingBox();
  if (card) {
    await page.mouse.move(card.x + card.width / 2, card.y + 40); await page.mouse.down();
    await page.mouse.move(card.x + card.width / 2 + 30, card.y + 40, { steps: 3 });
    await page.mouse.move(card.x + card.width / 2 + 90, card.y + 40, { steps: 5 }); await shot('drag-90');
    await page.mouse.move(card.x + card.width / 2, card.y + 40, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(250); await shot('drag-released');
  }
  // Decide: Applied. Stamp at ~140 ms, fly at ~300 ms, then the page reloads with the next card.
  await page.keyboard.press('a'); await page.waitForTimeout(120); await shot('applied-120'); await page.waitForTimeout(220); await shot('applied-340');
  await page.waitForLoadState('load'); await page.waitForTimeout(120); await shot('after-120'); await page.waitForTimeout(400); await shot('after-520');
  // Undo puts it back.
  await page.keyboard.press('u'); await page.waitForLoadState('load'); await page.waitForTimeout(500); await shot('undone');
  await page.close();
}
await browser.close();
console.log('frames in', out);
