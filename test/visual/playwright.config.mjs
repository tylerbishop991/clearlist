// Visual gate: every page × light/dark × desktop/phone, against a fixed-data, frozen-clock server.
//   npm run test:visual                 strict checks + pixel comparison with the approved screenshots
//   npm run test:visual -- --update-snapshots   re-approve screenshots (CI does this on the Linux runner only)
// Screenshots are compared only where they were made (Linux in CI): fonts differ between systems.
import { defineConfig } from '@playwright/test';

const PORT = 4399;
export default defineConfig({
  testDir: '.',
  testMatch: /visual\.spec\.mjs$/,
  outputDir: '../../.visual/results',
  snapshotPathTemplate: '{testDir}/baselines/{platform}/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: '../../.visual/report', open: 'never' }]],
  expect: {
    // Strict: renders on the pinned CI image are deterministic, so at most 25 pixels may differ
    // per screenshot (a ratio let a 14px-to-6px corner change on every row slip through).
    toHaveScreenshot: { maxDiffPixels: 25, threshold: 0.1, animations: 'disabled', caret: 'hide', scale: 'css' },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'en-US',
    timezoneId: 'America/Chicago',
    reducedMotion: 'reduce',
  },
  webServer: {
    command: `node test/visual/fixture-server.mjs ${PORT}`,
    cwd: '../..',
    url: `http://127.0.0.1:${PORT}/api/status`,
    env: { TZ: 'America/Chicago' },
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [
    { name: 'desktop-light', use: { viewport: { width: 1440, height: 900 }, colorScheme: 'light' } },
    { name: 'desktop-dark', use: { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' } },
    { name: 'phone-light', use: { viewport: { width: 390, height: 844 }, colorScheme: 'light', hasTouch: true } },
    { name: 'phone-dark', use: { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true } },
  ],
});
