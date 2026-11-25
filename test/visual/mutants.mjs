// Proves the visual gate has teeth: each deliberate breakage below must make it fail.
//   npm run test:visual:mutants      (restores the page source afterwards, even on error)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// The fixture listens on 4399-4402 (playwright.config.mjs and fixture-server.mjs).
function freeFixturePorts() {
  if (process.platform !== 'win32') return;
  spawnSync('powershell', ['-NoProfile', '-Command', 'Get-NetTCPConnection -State Listen -LocalPort 4399,4400,4401,4402 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }'], { encoding: 'utf8' });
}
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RENDER = path.join(root, 'server', 'daily', 'render.js');
const BOARD = path.join(root, 'server', 'daily', 'board.js');
const APPS = path.join(root, 'server', 'daily', 'applications-page.js');
const SKILLS = path.join(root, 'server', 'daily', 'skills-pages.js');
const originals = new Map([RENDER, BOARD, APPS, SKILLS].map((f) => [f, fs.readFileSync(f, 'utf8')]));
// [name, file, mutate, expected failure, project, pixel-only]
const MUTANTS = [
  ['faint muted text', RENDER, (s) => s.replace('--ink:#101114; --muted:#5A5F6B;', '--ink:#101114; --muted:#B4BAC5;'), /contrast/],
  ['too-wide element', RENDER, (s) => s.replace('.today2 .tdhead { display:flex;', '.today2 .tdhead { width:3000px; display:flex;'), /horizontal scroll/],
  ['focus ring removed', RENDER, (s) => s.replace(':focus-visible { outline:2px solid var(--focus); outline-offset:2px; }', ':focus-visible { outline:none; }'), /focus: no visible focus ring/],
  ['tiny phone buttons', RENDER, (s) => s.replace('  .b.sm, button.status { min-height:44px; }', ''), /touch target/, 'phone-light'],
  ['no motion between jobs', BOARD, (s) => s.replace('if (!reduce && prev !== i) panes[i].animate(', 'if (false) panes[i].animate('), /moving to the next job does not animate it in/],
  ['sluggish motion', BOARD, (s) => s.replace("{ duration: 220, easing: 'cubic-bezier(0.23,1,0.32,1)' });\n  if (root.getBoundingClientRect", "{ duration: 900, easing: 'cubic-bezier(0.23,1,0.32,1)' });\n  if (root.getBoundingClientRect"), /next-job animation too long/],
  ['press does nothing', RENDER, (s) => s.replace('.ob:active { transform:scale(.97); }', ''), /press does not move the button/],
  ['failed save moves on anyway', BOARD, (s) => s.replace("  } catch (err) { toast('Not saved: ' + err.message); }\n  finally { for (const x of group) x.disabled = false; }\n}\nroot.addEventListener", "  } catch (err) { toast('Not saved: ' + err.message); show(cur + 1, 1); }\n  finally { for (const x of group) x.disabled = false; }\n}\nroot.addEventListener"), /a failed save still moved on/],
  ['ledger does not animate in', RENDER, (s) => s.replace('.ledger section, .shred details.group, .sheet {', '.shred details.group, .sheet {'), /done: .ledger section has no entrance animation/],
  ['toast over the decision buttons', RENDER, (s) => s.replace('  body.clean .toast { top:76px; bottom:auto; }', '  body.clean .toast { top:700px; bottom:auto; }'), /the toast covers the/, 'phone-light'],
  // Applications: faint step dates, date fields that push past their card, a refused change that reloads anyway.
  ['faint step dates', APPS, (s) => s.replace('.lab small { font:500 11px var(--mono); color:#5A5F6B; }', '.lab small { font:500 11px var(--mono); color:#B4BAC5; }'), /contrast/],
  ['update fields overflow', APPS, (s) => s.replace('width:100%; min-width:0; box-sizing:border-box;', 'width:100%; min-width:240px; box-sizing:border-box;'), /overlap|horizontal scroll|clipped/],
  ['refused change reloads anyway', APPS, (s) => s.replaceAll("catch (err) { toast('Not saved: ' + err.message);", "catch (err) { location.reload(); toast('Not saved: ' + err.message);"), /refused change is reported/],
  // Today: the decision buttons must stay on the first screen (very long titles on phones, a pushed-down header).
  ['very long titles uncapped on phones', RENDER, (s) => s.replace('  .today2 .pt h2 a, .today2 .pco { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }', ''), /decision buttons end \d+px below the screen/, 'phone-light'],
  ['Today header pushed down', RENDER, (s) => s.replace('.board.today2 { padding-top:16px; }', '.board.today2 { padding-top:520px; }'), /decision buttons end \d+px below the screen/],
  ['right column stuck on the first job', BOARD, (s) => s.replace("  root.querySelectorAll('.tdside').forEach((s) => { s.hidden = +s.dataset.i !== i; });\n", ''), /right column shows the notes for/],
  ['right column shows every job', RENDER, (s) => s.replace(' .today2 .tdside[hidden] { display:none; }', ''), /right column shows the notes for/],
  // Insights skills map: the choice must follow the address, the pay chart must follow the choice, filters must work.
  ['map ignores the address', SKILLS, (s) => s.replace("window.addEventListener('hashchange', () => select(fromHash(), true));", ''), /chosen skill is not marked/],
  ['pay chart ignores the skill', SKILLS, (s) => s.replace("r.setAttribute('height', h.toFixed(1));", ''), /pay chart did not change/],
  ['Grow filter does nothing', SKILLS, (s) => s.replace('  wrap.dataset.f = b.dataset.f;', ''), /Grow filter does not set the rest aside/],
  ['faint map labels', SKILLS, (s) => s.replace('.smap .lane { font:500 12px var(--sans); fill:#4A4F5A; }', '.smap .lane { font:500 12px var(--sans); fill:#C9CDD5; }'), /contrast/],
  // Follow-ups on Today: Done must say done; phones must start folded so the decision stays on the first screen.
  ['Done forgets it was done', BOARD, (s) => s.replace("{ id, op: 'follow_up', date: '', done: true }", "{ id, op: 'follow_up', date: '' }"), /Done sent/],
  ['phone follow-ups start open', BOARD, (s) => s.replace("if (matchMedia('(max-width: 960px)').matches) q.open = false;", ''), /do not start folded|decision buttons end/, 'phone-light'],
  // Profile editing: the draft must carry what you typed, the save bar must appear, a title must stay text.
  ['draft drops the evidence', SKILLS, (s) => s.replace('    if (ev.trim()) skills[id].evidence = ev;', ''), /the draft sent is/],
  ['save bar never shows', SKILLS, (s) => s.replace('  bar.hidden = !c.length;', '  bar.hidden = true;'), /does not say|toBeVisible/],
  ['effect shown as HTML', SKILLS, (s) => s.replace("if (text != null) n.textContent = text;", "if (text != null) n.innerHTML = text;"), /not shown as plain text/],
  // Clearlist noticed: phones must see the card; "No, keep showing these" must send dismiss.
  ['noticed card hidden on phones', RENDER, (s) => s.replace(' .lnc-top { display:block; }', ''), /visible noticed cards/, 'phone-light'],
  ['keep showing sends the wrong choice', BOARD, (s) => s.replace('data-learn="dismiss"', 'data-learn="off"'), /No, keep showing these sent/],
  // Listing check: a job to check must say so beside the decision, legibly.
  ['listing check never shown', BOARD, (s) => s.replace('<p class="lchk">', '<p class="lchk" hidden>'), /only the reposted Lakeshore role is flagged/],
  ['faint listing check', RENDER, (s) => s.replace('border:1px solid #F5D0AC; color:#4A2A0A;', 'border:1px solid #F5D0AC; color:#E0B48A;'), /contrast/],
  // Pixel-only: passes every strict check, so only the screenshot comparison can catch it (Linux).
  ['subtle colour shift', RENDER, (s) => s.replace('body.clean { --paper:#FFFFFF;', 'body.clean { --paper:#F3F4F6;'), /pixels \(ratio/, 'desktop-light', true],
  ['rounder corners', RENDER, (s) => s.replace('.tdcard { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:22px;', '.tdcard { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:6px;'), /pixels \(ratio/, 'desktop-light', true],
];
const pixels = process.platform === 'linux' || process.env.VISUAL_PIXELS === '1';
let ok = true;
try {
  for (const [name, file, mutate, expect, project = 'desktop-light', pixelOnly = false] of MUTANTS) {
    if (pixelOnly && !pixels) { console.log(`skipped ${name} (screenshots are compared on Linux only)`); continue; }
    const original = originals.get(file);
    const m = mutate(original);
    if (m === original) { console.log(`MUTANT NOT APPLIED: ${name}`); ok = false; continue; }
    fs.writeFileSync(file, m);
    // A run that crashes (not a pass or a test failure) can leave the fixture server holding its
    // ports, which would fail every later run: free them and try that mutant once more.
    const run = () => spawnSync('npx', ['playwright', 'test', '-c', 'test/visual/playwright.config.mjs', '--reporter=line', '--retries=0', `--project=${project}`], { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
    let r = run();
    if (r.status !== 0 && r.status !== 1) { freeFixturePorts(); r = run(); }
    freeFixturePorts();
    // A run that failed for some other reason (a busy machine can fail an unrelated scene first)
    // gets one more run, and says so. A clean pass is a hole and is never retried.
    let retried = false;
    if (r.status !== 0 && !expect.test(r.stdout + r.stderr)) { r = run(); freeFixturePorts(); retried = true; }
    fs.writeFileSync(file, original);
    const out = r.stdout + r.stderr;
    const caught = r.status !== 0 && expect.test(out);
    console.log(`${caught ? 'caught ' : 'MISSED '} ${name} (exit ${r.status})${retried ? ' on a second run: the first failed for another reason' : ''}`);
    if (!caught) ok = false;
  }
} finally {
  for (const [f, s] of originals) fs.writeFileSync(f, s);
}
console.log(ok ? 'gate catches every mutant' : 'GATE HAS HOLES');
process.exit(ok ? 0 : 1);
