// Auto-apply M0.5 reality spike. THROWAWAY (see scripts/spike/README.md). Runs ONLY with Tyler
// watching: a visible, unmodified Chrome opens each posting, fills the obvious fields, uploads the
// résumé, and STOPS before Submit. Nothing in this file clicks anything.
//
//   node scripts/spike/apply-spike.mjs --postings postings.json --profile profile.json --watching
//   node scripts/spike/apply-spike.mjs --results data/spike/<date> --email 3 yes   (record a confirmation email)
//
// postings.json: [{ "url": "https://job-boards.greenhouse.io/x/jobs/1", "mode": "fill" | "hand-submit" }]
//   fill         fill, then the request guard blocks anything that could send; you check and close
//   hand-submit  fill, then YOU press Submit in the browser; the script records what the page shows
// profile.json: { firstName, lastName, email, phone, linkedin, location, resumePath } (kept outside git)
// Real sites need --watching; LinkedIn and Indeed are refused. Results go to data/spike/<date>/.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { urlProblem, atsOf, challengesIn, classifyPage, keyForLabel, backgroundPost, looksLikeUpload, guardDecision, renderResults, SENSITIVE } from './lib.mjs';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SETTLE_MS = 5000;
const FIELDS = 'input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select';

/** Visible form fields with their labels and state; indexes line up with locator(FIELDS).nth(i). */
async function readFields(page) {
  return page.locator(FIELDS).evaluateAll((els) => els.map((el, i) => {
    const byId = (id) => (id ? document.getElementById(id)?.innerText || '' : '');
    const label = (el.labels && el.labels[0] ? el.labels[0].innerText : '') || el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(byId).join(' ') || el.getAttribute('placeholder') || el.name || '';
    const r = el.getBoundingClientRect();
    const visible = el.type === 'file' || (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden');
    return { i, tag: el.tagName.toLowerCase(), type: (el.type || '').toLowerCase(), label: label.replace(/\s+/g, ' ').trim().slice(0, 120), required: el.required || el.getAttribute('aria-required') === 'true', empty: el.type === 'file' ? !(el.files && el.files.length) : !String(el.value || '').trim(), invalid: el.getAttribute('aria-invalid') === 'true', visible };
  }));
}

/** A challenge the person has to act on: a big visible challenge frame (not the scoring badge). */
async function visibleChallenge(page) {
  for (const f of page.frames()) {
    if (!/recaptcha\/api2\/bframe|recaptcha\/enterprise\/bframe|hcaptcha\.com.*(challenge|frame=challenge)|challenges\.cloudflare\.com|captcha-delivery\.com|arkoselabs|funcaptcha/i.test(f.url())) continue;
    const el = await f.frameElement().catch(() => null);
    const box = el ? await el.boundingBox().catch(() => null) : null;
    if (box && box.width >= 200 && box.height >= 200) return true;
  }
  return false;
}

async function pageState(page, status) {
  const text = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
  const fields = await readFields(page).catch(() => []);
  const challengeVisible = await visibleChallenge(page);
  return { text, fields, challengeVisible, outcome: classifyPage({ text, url: page.url(), invalid: fields.filter((f) => f.invalid).length, challengeVisible, status }) };
}

async function hasSubmitButton(page) {
  const b = page.locator('button[type=submit], input[type=submit], button:has-text("Submit"), button:has-text("Apply")');
  const n = await b.count();
  for (let i = 0; i < n; i += 1) if (await b.nth(i).isVisible().catch(() => false)) return true;
  return false;
}

async function ask(rl, msg) {
  if (!rl) return;
  await rl.question(`${msg}\n  Press Enter here when done. `);
}

/** One posting, start to stop. Returns the record written to result.json. */
export async function runPosting(browser, posting, { profile, dir, rl = null, waitMs = 10 * 60_000, log = console.log }) {
  const mode = posting.mode === 'hand-submit' ? 'hand-submit' : 'fill';
  const { ats, hosted } = atsOf(posting.url);
  const rec = { url: posting.url, host: new URL(posting.url).host, ats, hosted, mode, startedAt: new Date().toISOString(), widgetsOnLoad: [], widgetsAfterFill: [], challengeDuringFill: false, emailCodePrompt: false, filled: [], leftForYou: [], sensitiveSkipped: [], uploadOnChoose: null, uploadRequests: [], backgroundPosts: [], blocked: [], reachedSubmit: false, outcome: null, confirmationEmail: null, screenshots: [], notes: posting.note || '' };
  fs.mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: null });
  let armed = false;
  let fileChosenAt = null;
  const resourceUrls = [];
  await context.route('**/*', (route) => {
    const req = route.request();
    if (guardDecision({ armed, method: req.method(), url: req.url() }) === 'abort') {
      const p = backgroundPost({ method: req.method(), url: req.url(), resourceType: req.resourceType() }) || { method: req.method(), host: (() => { try { return new URL(req.url()).host; } catch { return '?'; } })(), path: '', type: req.resourceType() };
      rec.blocked.push({ ...p, at: new Date().toISOString() });
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  context.on('request', (req) => {
    if (['script', 'document', 'sub_frame', 'subdocument'].includes(req.resourceType()) || /frame/i.test(req.resourceType())) resourceUrls.push(req.url());
    const p = backgroundPost({ method: req.method(), url: req.url(), resourceType: req.resourceType() });
    if (!p || armed) return;
    const entry = { ...p, at: new Date().toISOString(), afterFileChosen: fileChosenAt != null };
    rec.backgroundPosts.push(entry);
    if (looksLikeUpload(p, { sawFileChosen: fileChosenAt != null })) rec.uploadRequests.push(entry);
  });
  const page = await context.newPage();
  const shot = async (name) => { const f = path.join(dir, `${String(rec.screenshots.length + 1).padStart(2, '0')}-${name}.png`); await page.screenshot({ path: f, fullPage: true }).catch(() => null); rec.screenshots.push(path.basename(f)); };
  try {
    const resp = await page.goto(posting.url, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForTimeout(2000);
    rec.httpStatus = resp ? resp.status() : null;
    rec.widgetsOnLoad = challengesIn([...resourceUrls, ...page.frames().map((f) => f.url())]);
    await shot('loaded');
    const first = await pageState(page, rec.httpStatus);
    if (first.outcome === 'blocked' || first.outcome === 'human_step_captcha') {
      rec.outcome = first.outcome;
      rec.challengeDuringFill = first.outcome === 'human_step_captcha';
      log(`  ${first.outcome} on load: stopping this posting.`);
      return rec;
    }

    // Fill the obvious fields from the profile. Labels only are recorded, never values.
    const fields = await readFields(page);
    const all = page.locator(FIELDS);
    for (const f of fields) {
      if (!f.visible || f.type === 'file') continue;
      if (SENSITIVE.test(f.label)) { rec.sensitiveSkipped.push(f.label); continue; }
      const key = keyForLabel(f.label);
      const value = key === 'fullName' ? [profile.firstName, profile.lastName].filter(Boolean).join(' ') : key ? profile[key] : null;
      if (!value || !['input', 'textarea'].includes(f.tag) || !['', 'text', 'email', 'tel', 'url'].includes(f.type)) continue;
      await all.nth(f.i).fill(String(value));
      rec.filled.push({ label: f.label, key });
    }
    const files = fields.filter((f) => f.type === 'file');
    const resumeInput = files.find((f) => /resume|résumé|cv/i.test(f.label)) || files[0];
    if (resumeInput && profile.resumePath) {
      fileChosenAt = Date.now();
      await all.nth(resumeInput.i).setInputFiles(profile.resumePath);
      rec.filled.push({ label: resumeInput.label || 'file', key: 'resume' });
      await page.waitForTimeout(SETTLE_MS);
      rec.uploadOnChoose = rec.uploadRequests.length > 0;
    }
    if (mode === 'fill') { armed = true; log('  Guard armed: nothing can be sent from this page now.'); }
    await shot('auto-filled');

    if (mode === 'fill') await ask(rl, '  Fill anything still empty by hand if you like. Do NOT press Submit (it is blocked anyway).');
    else await ask(rl, '  Check every field. Then press Submit YOURSELF in the browser, wait for the next page, and come back.');
    const after = await pageState(page, rec.httpStatus);
    rec.widgetsAfterFill = challengesIn([...resourceUrls, ...page.frames().map((f) => f.url())]);
    rec.leftForYou = after.fields.filter((f) => f.visible && f.required && f.empty).map((f) => f.label);

    if (mode === 'fill') {
      rec.challengeDuringFill = after.outcome === 'human_step_captcha' || after.outcome === 'human_step_email_code';
      rec.emailCodePrompt = after.outcome === 'human_step_email_code';
      rec.reachedSubmit = !rec.challengeDuringFill && await hasSubmitButton(page);
      rec.outcome = rec.challengeDuringFill ? after.outcome : 'stopped_before_submit';
      await shot('stopped-before-submit');
      return rec;
    }
    // Hand-submit: wait for the page to move on (Tyler pressed Submit), up to waitMs.
    let state = after;
    const until = Date.now() + waitMs;
    while (state.outcome === 'form' && Date.now() < until && !rl) { await page.waitForTimeout(3000); state = await pageState(page, rec.httpStatus); }
    rec.outcome = state.outcome;
    rec.emailCodePrompt = state.outcome === 'human_step_email_code';
    rec.reachedSubmit = true;
    await shot(`after-submit-${state.outcome}`);
    if (rec.emailCodePrompt && rl) {
      await ask(rl, '  An emailed code was asked for. Type it yourself in the browser, then come back.');
      const later = await pageState(page, rec.httpStatus);
      rec.outcomeAfterCode = later.outcome;
      await shot(`after-code-${later.outcome}`);
    }
    return rec;
  } catch (err) {
    rec.outcome = 'error';
    rec.error = String(err.message || err).split('\n')[0].slice(0, 300);
    await shot('error');
    return rec;
  } finally {
    rec.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'result.json'), `${JSON.stringify(rec, null, 2)}\n`);
    await context.close().catch(() => null);
  }
}

function slug(url, i) {
  let host = 'x';
  try { host = new URL(url).host.replace(/[^a-z0-9.-]+/gi, '_'); } catch { /* listed as a problem first */ }
  return `${String(i + 1).padStart(2, '0')}-${host}`;
}

function writeSummary(outDir, results) {
  fs.writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'results.md'), renderResults(results, { date: path.basename(outDir) }));
}

export async function run({ postings, profile, outDir, watching = false, channel = 'chrome', interactive = process.stdin.isTTY, log = console.log, waitMs }) {
  const problems = postings.map((p) => urlProblem(p.url, { watching })).filter(Boolean);
  if (profile.resumePath && !fs.existsSync(profile.resumePath)) problems.push(`no résumé file at ${profile.resumePath}`);
  if (problems.length) throw new Error(problems.join('\n'));
  fs.mkdirSync(outDir, { recursive: true });
  const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  // Always headed, unmodified: the installed Chrome (or Playwright's Chromium), default pipe.
  const browser = await chromium.launch({ headless: false, ...(channel === 'chromium' ? {} : { channel }) });
  const results = [];
  try {
    for (const [i, p] of postings.entries()) {
      log(`\n[${i + 1}/${postings.length}] ${p.mode === 'hand-submit' ? 'HAND-SUBMIT' : 'fill'}: ${p.url}`);
      const rec = await runPosting(browser, p, { profile, dir: path.join(outDir, slug(p.url, i)), rl, log, waitMs });
      results.push(rec);
      log(`  -> ${rec.outcome}; widgets: ${rec.widgetsOnLoad.join(', ') || 'none'}; résumé up on choose: ${rec.uploadOnChoose ?? '?'}; blocked: ${rec.blocked.length}`);
      writeSummary(outDir, results);
    }
  } finally {
    rl?.close();
    await browser.close();
  }
  return results;
}

/** Record whether a hand-submitted application's confirmation email arrived, then re-render. */
export function recordEmail(outDir, n, answer) {
  const file = path.join(outDir, 'results.json');
  const results = JSON.parse(fs.readFileSync(file, 'utf8'));
  const r = results[n - 1];
  if (!r) throw new Error(`no posting #${n} in ${file}`);
  if (!/^(yes|no)$/i.test(answer)) throw new Error('answer yes or no');
  r.confirmationEmail = /^yes$/i.test(answer);
  writeSummary(outDir, results);
  return r;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    postings: { type: 'string' }, profile: { type: 'string' }, out: { type: 'string' }, watching: { type: 'boolean', default: false },
    channel: { type: 'string', default: 'chrome' }, results: { type: 'string' }, email: { type: 'string' },
  } });
  if (values.results) {
    const r = recordEmail(path.resolve(values.results), Number(values.email), positionals[0] || '');
    console.log(`Recorded: ${r.url} confirmation email ${r.confirmationEmail ? 'arrived' : 'did not arrive'}.`);
    return;
  }
  if (!values.postings || !values.profile) throw new Error('usage: --postings <postings.json> --profile <profile.json> [--watching] [--out <dir>] [--channel chrome|chromium]');
  const postings = JSON.parse(fs.readFileSync(values.postings, 'utf8'));
  const profile = JSON.parse(fs.readFileSync(values.profile, 'utf8'));
  if (!Array.isArray(postings) || !postings.length) throw new Error('postings.json must be a non-empty array');
  const outDir = path.resolve(values.out || path.join(repoRoot, 'data', 'spike', new Date().toISOString().slice(0, 10)));
  const results = await run({ postings, profile, outDir, watching: values.watching, channel: values.channel });
  console.log(`\nWrote ${path.join(outDir, 'results.md')} (${results.length} postings).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`apply-spike: ${err.message}`); process.exit(1); });
}
