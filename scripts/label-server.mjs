// Blind labelling page: shows a fixed sample of postings one at a time, without the engine's score,
// and saves "apply / maybe / no" marks to data/labels/labels.json. The sample is frozen in
// data/labels/sample.json on first run, so restarting continues the same set.
//   node scripts/label-server.mjs --profile <profile.json> [--db data/sourcing.db] [--size 60] [--port 4317]
// Local only: listens on 127.0.0.1 and refuses requests from other sites.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { matchJob } from '../server/matching/engine.js';
import { pickSample, LABELS } from '../server/matching/eval.js';
import { summarize } from '../server/matching/summary.js';
import { classifyRole } from '../server/sourcing/classify.js';
import { dataPath, loadSettings } from '../server/config.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    profile: { type: 'string' },
    db: { type: 'string', default: dataPath('sourcing.db') },
    size: { type: 'string', default: '60' },
    seed: { type: 'string', default: '1' },
    port: { type: 'string', default: '4317' },
    dir: { type: 'string', default: dataPath('labels') },
  },
});
if (!values.profile) {
  console.error('usage: node scripts/label-server.mjs --profile <profile.json> [--db <sourcing.db>] [--size 60] [--port 4317]');
  process.exit(2);
}

const profile = JSON.parse(fs.readFileSync(values.profile, 'utf8'));
const sampleFile = path.join(values.dir, 'sample.json');
const labelsFile = path.join(values.dir, 'labels.json');
fs.mkdirSync(values.dir, { recursive: true });
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback);

// Candidates: jobs you could take (location and age), whatever the engine thinks of them.
const store = openStore(values.db);
// Titles today's classifier rejects (stored before a rule change) would only be easy "no"s.
const jobs = store.openJobs({ locClasses: profile.eligibleLocations, maxAgeDays: profile.maxAgeDays ?? 45 })
  .filter((j) => classifyRole(j.title).family);
store.close();
const byKey = new Map(jobs.map((j) => [j.dedupe_key, j]));

let sample = readJson(sampleFile, null);
if (!sample) {
  const now = new Date().toISOString();
  const scored = jobs.map((j) => ({ key: j.dedupe_key, ...matchJob(j, profile, { now, rejectRules: loadSettings().rejectRules }) }));
  sample = { createdAt: now, seed: Number(values.seed), keys: pickSample(scored, { size: Number(values.size), seed: Number(values.seed) }) };
  fs.writeFileSync(sampleFile, JSON.stringify(sample, null, 2));
}
const missing = sample.keys.filter((k) => !byKey.has(k)).length;

const origin = `http://127.0.0.1:${values.port}`;
const allowedHosts = new Set([`127.0.0.1:${values.port}`, `localhost:${values.port}`]);

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  // DNS rebinding and cross-site requests: only our own host, and writes only from our own page.
  if (!allowedHosts.has(req.headers.host)) return send(res, 403, 'text/plain', 'forbidden');
  if (req.method === 'POST' && req.headers.origin && !allowedHosts.has(req.headers.origin.replace(/^http:\/\//, ''))) {
    return send(res, 403, 'text/plain', 'forbidden');
  }
  if (req.method === 'GET' && req.url === '/') return send(res, 200, 'text/html; charset=utf-8', PAGE);
  if (req.method === 'GET' && req.url === '/api/sample') {
    const labels = readJson(labelsFile, {});
    const items = sample.keys.filter((k) => byKey.has(k)).map((k) => {
      const j = byKey.get(k);
      return { key: k, title: j.title, company: j.company, location: j.location, postedAt: j.posted_at || j.first_seen_at,
        url: j.url, description: j.description || '', summary: summarize(j), label: labels[k]?.label ?? null, note: labels[k]?.note ?? '' };
    });
    return send(res, 200, 'application/json', JSON.stringify({ items }));
  }
  if (req.method === 'POST' && req.url === '/api/label') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
    req.on('end', () => {
      let input;
      try { input = JSON.parse(body); } catch { return send(res, 400, 'text/plain', 'bad json'); }
      const job = byKey.get(input.key);
      if (!job || !sample.keys.includes(input.key) || !LABELS.includes(input.label)) return send(res, 400, 'text/plain', 'bad label');
      const labels = readJson(labelsFile, {});
      labels[input.key] = { label: input.label, note: String(input.note || '').slice(0, 500), title: job.title, company: job.company, at: new Date().toISOString() };
      fs.writeFileSync(labelsFile, JSON.stringify(labels, null, 2));
      send(res, 200, 'application/json', JSON.stringify({ ok: true, done: Object.keys(labels).filter((k) => sample.keys.includes(k)).length }));
    });
    return;
  }
  send(res, 404, 'text/plain', 'not found');
});

server.listen(Number(values.port), '127.0.0.1', () => {
  console.log(`Labelling ${sample.keys.length - missing} postings${missing ? ` (${missing} have since closed)` : ''}.`);
  console.log(`Open ${origin} in your browser. Press Ctrl+C here when you are done.`);
});

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clearlist labelling</title>
<style>
  :root { --bg:#f7f7f5; --card:#fff; --ink:#1c1c1a; --muted:#6b6b66; --line:#e2e1dc; --apply:#1f7a4d; --maybe:#a86a00; --no:#a8322d; }
  @media (prefers-color-scheme: dark) { :root { --bg:#151514; --card:#1f1f1d; --ink:#ecebe6; --muted:#9a9993; --line:#33322f; --apply:#4cc489; --maybe:#e0a83a; --no:#e5675f; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 820px; margin: 0 auto; padding: 24px 16px 140px; }
  header { display:flex; justify-content:space-between; align-items:baseline; gap:12px; margin-bottom:16px; }
  header h1 { font-size:15px; font-weight:600; margin:0; color:var(--muted); letter-spacing:.02em; }
  .progress { font-variant-numeric: tabular-nums; color:var(--muted); font-size:14px; }
  .bar { height:4px; background:var(--line); border-radius:2px; overflow:hidden; margin-bottom:24px; }
  .bar > div { height:100%; background:var(--ink); transition: width .2s; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:24px; }
  h2 { font-size:22px; line-height:1.3; margin:0 0 6px; }
  .meta { color:var(--muted); font-size:14px; margin-bottom:16px; }
  .meta a { color:inherit; }
  .facts { display:flex; flex-wrap:wrap; gap:6px; margin:0 0 16px; padding:0; list-style:none; }
  .facts li { font-size:13px; border:1px solid var(--line); border-radius:999px; padding:3px 10px; }
  .facts li.flag { border-color: var(--maybe); color: var(--maybe); }
  .tldr h3 { font-size:13px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); margin:16px 0 6px; }
  .tldr ul { margin:0; padding-left:20px; } .tldr li { margin:2px 0; }
  .tldr p { margin:0; }
  details { border-top:1px solid var(--line); margin-top:20px; padding-top:12px; }
  summary { cursor:pointer; color:var(--muted); font-size:14px; }
  .desc { white-space: pre-wrap; font-size:15px; max-height: 55vh; overflow:auto; padding-top:12px; }
  .actions { position:fixed; left:0; right:0; bottom:0; background:var(--card); border-top:1px solid var(--line); padding:12px 16px; }
  .actions .inner { max-width:820px; margin:0 auto; display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  button { font:inherit; border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:8px; padding:10px 16px; cursor:pointer; }
  button.label { font-weight:600; min-width:120px; }
  button.label[data-l=apply] { color:var(--apply); } button.label[data-l=maybe] { color:var(--maybe); } button.label[data-l=no] { color:var(--no); }
  button.label.on { color:var(--card); } button.label.on[data-l=apply] { background:var(--apply); } button.label.on[data-l=maybe] { background:var(--maybe); } button.label.on[data-l=no] { background:var(--no); }
  input { font:inherit; flex:1 1 200px; min-width:0; border:1px solid var(--line); background:var(--bg); color:var(--ink); border-radius:8px; padding:9px 12px; }
  kbd { font-size:12px; color:var(--muted); margin-left:6px; }
  .nav { margin-left:auto; display:flex; gap:8px; }
  .done { text-align:center; padding:48px 16px; }
</style></head>
<body><main>
  <header><h1>Would you apply to this job?</h1><span class="progress" id="progress"></span></header>
  <div class="bar"><div id="bar"></div></div>
  <div id="view" class="card">Loading…</div>
</main>
<div class="actions"><div class="inner">
  <button class="label" data-l="apply">Would apply<kbd>1</kbd></button>
  <button class="label" data-l="maybe">Maybe<kbd>2</kbd></button>
  <button class="label" data-l="no">No<kbd>3</kbd></button>
  <input id="note" placeholder="Why? (optional)" maxlength="500">
  <span class="nav"><button id="prev">Back<kbd>←</kbd></button><button id="next">Skip<kbd>→</kbd></button></span>
</div></div>
<script>
let items = [], i = 0;
const $ = (id) => document.getElementById(id);
function el(tag, text, attrs) { const e = document.createElement(tag); if (text != null) e.textContent = text; Object.assign(e, attrs || {}); return e; }
function list(title, lines) {
  const box = el('div'); if (!lines.length) return box;
  const ul = el('ul'); lines.forEach((l) => ul.append(el('li', l)));
  box.append(el('h3', title), ul); return box;
}
function tldr(s) {
  const box = el('div', null, { className: 'tldr' });
  const facts = el('ul', null, { className: 'facts' });
  const add = (text, cls) => facts.append(el('li', text, cls ? { className: cls } : {}));
  if (s.setup) add(s.setup);
  add(s.pay ? 'Pay: ' + s.pay : 'Pay not listed');
  if (s.years) add(s.years + '+ years');
  if (s.degree) add('Degree ' + s.degree);
  s.flags.forEach((f) => add(f, 'flag'));
  box.append(facts);
  if (s.skills.length) box.append(el('h3', 'Skills asked for'), el('p', s.skills.join(', ')));
  box.append(list('Must have', s.mustHave), list('Nice to have', s.niceToHave));
  if (!s.mustHave.length && !s.skills.length) box.append(el('p', 'No clear requirements found. Open the full posting below.'));
  return box;
}
function render() {
  const done = items.filter((x) => x.label).length;
  $('progress').textContent = done + ' of ' + items.length + ' marked';
  $('bar').style.width = (items.length ? 100 * done / items.length : 0) + '%';
  const view = $('view'); view.replaceChildren();
  if (!items.length) { view.textContent = 'No postings in the sample.'; return; }
  if (i >= items.length) {
    const d = el('div', null, { className: 'done' });
    d.append(el('h2', done === items.length ? 'All done. Thank you.' : done + ' of ' + items.length + ' marked'), el('p', 'You can close this tab. Back goes to earlier postings.'));
    view.append(d); document.querySelectorAll('button.label').forEach((b) => b.classList.remove('on')); return;
  }
  const it = items[i];
  const meta = el('div', null, { className: 'meta' });
  meta.append((i + 1) + ' / ' + items.length + ' · ' + [it.company, it.location, it.postedAt ? 'posted ' + it.postedAt.slice(0, 10) : ''].filter(Boolean).join(' · ') + ' · ');
  meta.append(el('a', 'original posting', { href: it.url, target: '_blank', rel: 'noopener noreferrer' }));
  view.append(el('h2', it.title), meta, tldr(it.summary));
  const more = el('details'); more.append(el('summary', 'Full posting'), el('div', it.description || '(no description)', { className: 'desc' }));
  view.append(more);
  document.querySelectorAll('button.label').forEach((b) => b.classList.toggle('on', b.dataset.l === it.label));
  $('note').value = it.note || '';
}
async function mark(label) {
  const it = items[i]; if (!it) return;
  const res = await fetch('/api/label', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: it.key, label, note: $('note').value }) });
  if (!res.ok) { alert('Could not save: ' + await res.text()); return; }
  it.label = label; it.note = $('note').value; i++; render(); window.scrollTo(0, 0);
}
document.querySelectorAll('button.label').forEach((b) => b.onclick = () => mark(b.dataset.l));
$('prev').onclick = () => { if (i > 0) { i--; render(); } };
$('next').onclick = () => { if (i < items.length) { i++; render(); } };
document.addEventListener('keydown', (e) => {
  if (e.target === $('note')) return;
  if (e.key === '1') mark('apply'); else if (e.key === '2') mark('maybe'); else if (e.key === '3') mark('no');
  else if (e.key === 'ArrowLeft') $('prev').click(); else if (e.key === 'ArrowRight') $('next').click();
});
fetch('/api/sample').then((r) => r.json()).then((d) => { items = d.items; i = items.findIndex((x) => !x.label); if (i < 0) i = items.length; render(); });
</script></body></html>`;
