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
  ['faint muted text', (s) => s.replace('--muted:#5E574C;', '--muted:#B5AFA6;'), /contrast/],
  ['too-wide element', (s) => s.replace('.dateline { max-width:760px;', '.dateline { width:3000px; max-width:none;'), /horizontal scroll/],
  ['focus ring removed', (s) => s.replace(':focus-visible { outline:2px solid var(--focus); outline-offset:2px; }', ':focus-visible { outline:none; }'), /focus: no visible focus ring/],
  ['tiny phone buttons', (s) => s.replace('  .b.sm, button.status { min-height:44px; }', ''), /touch target/, 'phone-light'],
  ['content under the phone bar', (s) => s.replace('  main { padding:20px 12px 140px; }', '  main { padding:20px 12px 0; }'), /content hidden under the action bar/, 'phone-light'],
  ['no motion between jobs', (s) => s.replace("if (sel !== was && !calm.matches) {", "if (false) {"), /moving to the next job does not animate the chosen chip/],
  ['sluggish motion', (s) => s.replace("{ duration: 180, easing: EASE }", "{ duration: 900, easing: EASE }"), /next-job animation too long/],
  ['press does nothing', (s) => s.replace('.b:active { transform:translateY(1px); transition-duration:.08s; }', ''), /press does not move the button/],
  // Both safeguards removed: the stamp is not cancelled and the fly-out is not stopped.
  ['card lost after a failed save', (s) => s.replace("cancelled = true; if (fly) fly.cancel();\n    const st = s.querySelector('.stamp'); st.getAnimations().forEach((a) => a.cancel());", "const st = s.querySelector('.stamp');"), /after a failed save the card is not restored/],
  ['ledger does not animate in', (s) => s.replace('.ledger section, .shred details.group, .sheet {', '.shred details.group, .sheet {'), /done: .ledger section has no entrance animation/],
  // The original bug: speed measured from the moment the drag activated, and no minimum distance.
  ['nudge decides', (s) => s.replace('const v = Math.abs(d.dx - x0) / Math.max(16, performance.now() - t0);', 'const v = Math.abs(d.dx) / Math.max(1, performance.now() - t0);').replace('(v > 0.5 && Math.abs(d.dx) > 40)', '(v > 0.5)'), /nudge made a decision/],
  ['phone bar on desktop', (s) => s.replace('.actions.phonebar { display:none; }', ''), /decision bars are visible at once/],
  ['toast over the decision bar', (s) => s.replace('.toast { position:fixed; left:50%; top:72px;', '.toast { position:fixed; left:50%; top:auto; bottom:28px;'), /the toast covers the/],
  // Pixel-only: passes every strict check, so only the screenshot comparison can catch it (Linux).
  ['subtle colour shift', (s) => s.replace('--paper:#FBF8F2;', '--paper:#F1EEE8;'), /pixels \(ratio/, 'desktop-light', true],
  ['rounder corners', (s) => s.replace('section.job { z-index:3; border-radius:16px;', 'section.job { z-index:3; border-radius:6px;'), /pixels \(ratio/, 'desktop-light', true],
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
