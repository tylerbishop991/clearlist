// Proves the visual gate has teeth: each deliberate breakage below must make it fail.
//   npm run test:visual:mutants      (restores the page source afterwards, even on error)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = path.join(root, 'server', 'daily', 'render.js');
const original = fs.readFileSync(file, 'utf8');
const MUTANTS = [
  ['faint muted text', (s) => s.replace('--muted:#5b5a55;', '--muted:#a9a8a3;'), /contrast/],
  ['too-wide element', (s) => s.replace('.todayhead { display:flex;', '.todayhead { width:3000px; display:flex;'), /horizontal scroll/],
  ['focus ring removed', (s) => s.replace(':focus-visible { outline:2px solid var(--accent); outline-offset:2px; }', ':focus-visible { outline:none; }'), /focus: no visible focus ring/],
  ['tiny phone buttons', (s) => s.replace('  .b, .b.sm { min-height:44px; }', '  .b, .b.sm { min-height:20px; padding:2px 6px; }'), /touch target/, 'phone-light'],
  ['content under the phone bar', (s) => s.replace('  .content main { padding:20px 0 120px; }', '  .content main { padding:20px 0 0; }'), /content hidden under the action bar/, 'phone-light'],
  ['no motion between jobs', (s) => s.replace("if (sel !== was && !calm.matches) {", "if (false) {"), /moving to the next job does not animate the card/],
  ['sluggish motion', (s) => s.replace("{ duration: 240, easing: EASE }", "{ duration: 900, easing: EASE }"), /next-job animation too long/],
  ['press hidden by hover', (s) => s.replace('  .b:not(:disabled):not([aria-disabled="true"]):hover:active { transform:scale(.96); transition-duration:.08s; }', ''), /press does not shrink the button/],
  ['card lost after a failed save', (s) => s.replace('undoAnim: () => { if (anim) anim.cancel();', 'undoAnim: () => { if (false) anim.cancel();'), /after a failed save the card is not restored/],
  ['board lanes do not animate in', (s) => s.replace('.focus, .board .lane, .reasons', '.focus, .reasons'), /done: .board .lane has no entrance animation/],
  // Pixel-only: passes every strict check, so only the screenshot comparison can catch it (Linux).
  ['subtle colour shift', (s) => s.replace('--surface:#ffffff;', '--surface:#f1f1f1;'), /pixels \(ratio/, 'desktop-light', true],
  ['rounder corners', (s) => s.replace('section.job { background:var(--surface); border:1px solid var(--line); border-radius:22px;', 'section.job { background:var(--surface); border:1px solid var(--line); border-radius:8px;'), /pixels \(ratio/, 'desktop-light', true],
];
const pixels = process.platform === 'linux' || process.env.VISUAL_PIXELS === '1';
let ok = true;
try {
  for (const [name, mutate, expect, project = 'desktop-light', pixelOnly = false] of MUTANTS) {
    if (pixelOnly && !pixels) { console.log(`skipped ${name} (screenshots are compared on Linux only)`); continue; }
    const m = mutate(original);
    if (m === original) { console.log(`MUTANT NOT APPLIED: ${name}`); ok = false; continue; }
    fs.writeFileSync(file, m);
    const r = spawnSync('npx', ['playwright', 'test', '-c', 'test/visual/playwright.config.mjs', '--reporter=line', `--project=${project}`], { cwd: root, encoding: 'utf8', shell: true });
    const out = r.stdout + r.stderr;
    const caught = r.status !== 0 && expect.test(out);
    console.log(`${caught ? 'caught ' : 'MISSED '} ${name} (exit ${r.status})`);
    if (!caught) ok = false;
  }
} finally {
  fs.writeFileSync(file, original);
}
console.log(ok ? 'gate catches every mutant' : 'GATE HAS HOLES');
process.exit(ok ? 0 : 1);
