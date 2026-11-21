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
  ['too-wide element', (s) => s.replace('.hints { margin-top:8px; }', '.hints { margin-top:8px; width:2000px; }'), /horizontal scroll/],
  ['focus ring removed', (s) => s.replace(':focus-visible { outline:2px solid var(--accent); outline-offset:2px; }', ':focus-visible { outline:none; }'), /focus: no visible focus ring/],
  ['tiny phone buttons', (s) => s.replace('  .b { min-height:44px; }', '  .b { min-height:20px; padding:2px 6px; }'), /touch target/, 'phone-light'],
  ['content under the phone bar', (s) => s.replace('  .detail { position:static; max-height:none; padding-bottom:76px; }', '  .detail { position:static; max-height:none; padding-bottom:0; }').replace('main { padding:20px 0 96px; }', 'main { padding:20px 0 0; }'), /content hidden under the action bar/, 'phone-light'],
  // Pixel-only: passes every strict check, so only the screenshot comparison can catch it (Linux).
  ['subtle colour shift', (s) => s.replace('--surface:#ffffff;', '--surface:#f1f1f1;'), /pixels \(ratio/, 'desktop-light', true],
  ['rounder corners', (s) => s.replace('border-radius:14px; box-shadow:var(--shadow-sm); transition:', 'border-radius:6px; box-shadow:var(--shadow-sm); transition:'), /pixels \(ratio/, 'desktop-light', true],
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
