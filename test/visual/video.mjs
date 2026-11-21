// Owner review helper: real-use videos of the Today flow at normal and half speed, desktop and phone.
// Run against a server on a throwaway copy of the store (it records real decisions there):
//   node test/visual/video.mjs <outDir> http://127.0.0.1:4330
// Half speed slows every CSS and Web Animation through the DevTools Animation domain.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const out = process.argv[2] || '.visual/video';
const base = process.argv[3] || 'http://127.0.0.1:4330';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const runs = [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]];
for (const [name, viewport] of runs) {
  for (const speed of [1, 0.5]) {
    const ctx = await browser.newContext({ viewport, colorScheme: 'dark', reducedMotion: 'no-preference', recordVideo: { dir: out, size: viewport } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Animation.enable');
    const slow = async () => { if (speed !== 1) await cdp.send('Animation.setPlaybackRate', { playbackRate: speed }); };
    const wait = (ms) => page.waitForTimeout(ms / speed);
    await page.goto(base + '/'); await slow(); await wait(1200);
    for (const k of ['j', 'j', 'k']) { await page.keyboard.press(k); await wait(700); }
    // Drag the card part way and let it spring back, then drag it all the way to stamp Applied.
    const grab = await page.locator('section.job:not([hidden]) .score').boundingBox();
    if (grab) {
      const x = grab.x + grab.width / 2, y = grab.y + grab.height / 2;
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x - 90, y, { steps: Math.round(12 / speed) }); await wait(400);
      await page.mouse.move(x, y, { steps: Math.round(10 / speed) }); await page.mouse.up(); await wait(700);
    }
    await page.keyboard.press('a'); await page.waitForLoadState('load'); await slow(); await wait(1400);
    await page.keyboard.press('n'); await wait(700); await page.keyboard.press('3'); await page.waitForLoadState('load'); await slow(); await wait(1400);
    await page.keyboard.press('s'); await page.waitForLoadState('load'); await slow(); await wait(1200);
    await page.keyboard.press('u'); await page.waitForLoadState('load'); await slow(); await wait(1200);
    await page.keyboard.press('u'); await page.waitForLoadState('load'); await slow(); await wait(1200);
    await page.keyboard.press('u'); await page.waitForLoadState('load'); await slow(); await wait(1500);
    const video = page.video();
    await ctx.close();
    const file = path.join(out, `today-${name}-${speed === 1 ? 'normal' : 'half'}-speed.webm`);
    fs.renameSync(await video.path(), file);
    console.log(file);
  }
}
await browser.close();
