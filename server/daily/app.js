// The daily page as a request handler: createApp(...) returns (req, res) for http.createServer.
// Local only: bind to 127.0.0.1; Host must be ours (no DNS rebinding); every POST must come from
// our own page (Origin), be JSON and be small. Reads the store on every request, so the daily run
// needs no restart or signal to show fresh results.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings, saveSettings, settingsFrom, loadProfile as defaultLoadProfile } from '../config.js';
import { runMatching, groupLabel, localDate } from '../matching/run.js';
import { summarize } from '../matching/summary.js';
import { ACTIONS } from '../sourcing/store.js';
import { runStatus } from './status.js';
import { renderToday, renderDone, renderFiltered, renderSettings, NOT_FOR_ME_REASONS } from './render.js';

const ALL_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];
const LEVELS = ['senior', 'lead', 'staff', 'principal'];
const REASONS = new Set(NOT_FOR_ME_REASONS.map(([v]) => v));
const MAX_BODY = 20 * 1024;
// Self-hosted fonts (server/daily/fonts, OFL): an allow-list, read once, served immutable.
const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
const FONTS = new Map(['fraunces', 'geist', 'geist-mono'].map((n) => [`/fonts/${n}.woff2`, path.join(FONT_DIR, `${n}.woff2`)]));
const fontCache = new Map();

/** Re-run matching over the store with the current settings and save it as today's run. */
export function rematch({ store, settings, profile, now }) {
  const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90 });
  if (!jobs.length) return { shown: 0, saved: false };
  const run = runMatching(jobs, profile, { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt });
  store.saveMatchRun(run.runDate, run.rows, { at: now });
  return { shown: run.counts.shown, saved: true };
}

/**
 * @param {{ store: object, dir: string, port: number, now?: () => string, loadProfile?: (settings: object) => object }} opts
 */
export function createApp({ store, dir, port, now = () => new Date().toISOString(), loadProfile = defaultLoadProfile }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));

  function send(res, status, type, body, nonce) {
    const headers = {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce || 'none'}'; style-src 'nonce-${nonce || 'none'}'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    };
    res.writeHead(status, headers);
    res.end(body);
  }
  const json = (res, status, obj) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        // Past the cap, keep draining without storing so the 413 still reaches the client.
        if (size <= MAX_BODY) chunks.push(c);
      });
      req.on('end', () => {
        if (size > MAX_BODY) return reject(Object.assign(new Error('request too large'), { status: 413 }));
        let value;
        try { value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return reject(Object.assign(new Error('bad JSON'), { status: 400 })); }
        if (!value || typeof value !== 'object' || Array.isArray(value)) return reject(Object.assign(new Error('expected a JSON object'), { status: 400 }));
        resolve(value);
      });
      req.on('error', reject);
    });
  }

  function todayModel() {
    const results = store.matchResults();
    const keys = results.map((r) => r.dedupe_key);
    const actions = store.latestActions(keys);
    const history = store.postingHistoryMany(keys.filter((_, i) => results[i].status === 'shown'));
    const today = localDate(now());
    const shown = [];
    const done = [];
    let decidedEarlier = 0;
    for (const r of results) {
      if (r.status !== 'shown') continue;
      const action = actions.get(r.dedupe_key) || null;
      const row = { ...r, action, reposts: history.get(r.dedupe_key)?.reposts || 0 };
      if (action && action.action !== 'saved') {
        // Done lists today's decisions; older ones stay out of the way (and out of the list).
        if (localDate(action.at) === today) done.push(row);
        else decidedEarlier += 1;
      } else {
        // One odd posting must not take the whole page down.
        let summary;
        try { summary = summarize(r); } catch { summary = { setup: null, pay: null, years: null, degree: null, skills: [], mustHave: [], niceToHave: [], flags: [] }; }
        shown.push({ ...row, summary });
      }
    }
    // Saved jobs stay in the list, after the ones not yet looked at.
    shown.sort((a, b) => (a.action ? 1 : 0) - (b.action ? 1 : 0) || b.score - a.score);
    const hidden = results.length - results.filter((r) => r.status === 'shown').length;
    const saved = shown.filter((r) => r.action?.action === 'saved').length;
    return { shown, done, decidedEarlier, counts: results.length ? { total: results.length, hidden, decidedEarlier } : null, nav: { today: shown.length - saved, done: done.length + saved, hidden, total: results.length, decided: done.length } };
  }

  function filteredModel() {
    const groups = new Map();
    let total = 0;
    for (const r of store.matchResults()) {
      if (r.status !== 'hidden') continue;
      total += 1;
      const id = r.reason_group || 'other';
      if (!groups.has(id)) groups.set(id, { id, label: groupLabel(id) || 'Other', rows: [] });
      groups.get(id).rows.push(r);
    }
    return { total, groups: [...groups.values()].sort((a, b) => b.rows.length - a.rows.length) };
  }

  async function postAction(req, res) {
    const body = await readBody(req);
    const { key, action } = body;
    if (!ACTIONS.includes(action)) return json(res, 400, { error: `unknown action "${action}"` });
    const row = store.matchResults().find((r) => r.dedupe_key === key);
    if (!row) return json(res, 400, { error: 'that job is not in today\'s results' });
    // Decisions are for jobs on the Today list, where they can be seen and undone.
    if (row.status !== 'shown' && action !== 'cleared') return json(res, 400, { error: 'that job is filtered out today' });
    const reason = body.reason ?? null;
    if (action === 'not_for_me' && reason !== null && !REASONS.has(reason)) return json(res, 400, { error: `unknown reason "${reason}"` });
    if (body.note != null && typeof body.note !== 'string') return json(res, 400, { error: 'note must be text' });
    const note = body.note == null || body.note === '' ? null : body.note.slice(0, 500);
    const id = store.recordAction({ dedupeKey: key, jobId: row.job_id, action, reason: action === 'not_for_me' ? reason : null, note, engineVersion: row.engine_version, score: row.score, at: now() });
    return json(res, 200, { ok: true, id });
  }

  async function postSettings(req, res) {
    const body = await readBody(req);
    const patch = {};
    if (body.rejectRules !== undefined) patch.rejectRules = body.rejectRules;
    if (body.showAt !== undefined) patch.matching = { showAt: body.showAt };
    let settings;
    try {
      settings = saveSettings(patch, { dir });
    } catch (err) {
      return json(res, 400, { error: err.message.replace(/^.*?settings\.json: /, '') });
    }
    let profile;
    try {
      profile = loadProfile(settings);
    } catch (err) {
      return json(res, 200, { ok: true, shown: null, warning: `Saved, but jobs were not re-checked: ${err.message}` });
    }
    let r;
    try {
      r = rematch({ store, settings, profile, now: now() });
    } catch (err) {
      return json(res, 200, { ok: true, shown: null, warning: `Saved, but re-checking failed: ${err.message}` });
    }
    if (!r.saved) return json(res, 200, { ok: true, shown: null, warning: 'Saved, but there were no open jobs to re-check yet.' });
    return json(res, 200, { ok: true, shown: r.shown });
  }

  return async function handler(req, res) {
    try {
      if (!hosts.has(req.headers.host)) return send(res, 403, 'text/plain', 'forbidden');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'POST') {
        if (!origins.has(req.headers.origin)) return send(res, 403, 'text/plain', 'forbidden');
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, 'text/plain', 'JSON only');
        if (url.pathname === '/api/action') return await postAction(req, res);
        if (url.pathname === '/api/settings') return await postSettings(req, res);
        return send(res, 404, 'text/plain', 'not found');
      }
      if (req.method !== 'GET') return send(res, 405, 'text/plain', 'method not allowed');
      if (FONTS.has(url.pathname)) {
        if (!fontCache.has(url.pathname)) fontCache.set(url.pathname, fs.readFileSync(FONTS.get(url.pathname)));
        res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return res.end(fontCache.get(url.pathname));
      }
      const nonce = crypto.randomBytes(16).toString('base64');
      const status = runStatus({ dir, now: now() });
      const html = (body) => send(res, 200, 'text/html; charset=utf-8', body, nonce);
      const t = now();
      // Today and Done need the store. The nav counts on other pages are a nicety: a store problem
      // must not take down Settings, where the problem may need fixing.
      const needsToday = url.pathname === '/' || url.pathname === '/done';
      let today = null;
      if (needsToday) today = todayModel();
      else if (url.pathname === '/filtered' || url.pathname === '/settings') { try { today = todayModel(); } catch { today = null; } }
      const page = { status, nonce, now: t, nav: today?.nav ?? null };
      if (url.pathname === '/') return html(renderToday({ ...page, ...today }));
      if (url.pathname === '/done') return html(renderDone({ ...page, done: today.done, saved: today.shown.filter((r) => r.action?.action === 'saved'), decidedEarlier: today.decidedEarlier }));
      if (url.pathname === '/filtered') return html(renderFiltered({ ...page, ...filteredModel() }));
      if (url.pathname === '/settings') {
        // A broken settings.json must not take down the page: show the problem and the defaults.
        // Saving is refused until the file is fixed or deleted (it may hold settings we cannot see).
        let settings;
        let profileProblem = null;
        try {
          settings = loadSettings({ dir });
          try { loadProfile(settings); } catch (err) { profileProblem = err.message; }
        } catch (err) {
          settings = settingsFrom({}, {});
          profileProblem = `settings.json could not be read, so defaults are shown and saving is refused until it is fixed or deleted: ${err.message}`;
        }
        // Every hidden job a rule rejected counts for that rule, even when it is filed under another
        // group (location, say) or another rule also rejected it.
        const hiddenBy = {};
        try {
          for (const r of store.matchResults()) {
            if (r.status !== 'hidden') continue;
            for (const id of new Set(r.rejected_by || [])) hiddenBy[id] = (hiddenBy[id] || 0) + 1;
          }
        } catch { /* counts are optional */ }
        return html(renderSettings({ ...page, rules: settings.rejectRules, showAt: settings.matching.showAt, levels: LEVELS, profileProblem, hiddenBy }));
      }
      if (url.pathname === '/api/status') return json(res, 200, status);
      return send(res, 404, 'text/plain', 'not found');
    } catch (err) {
      return json(res, err.status || 500, { error: err.status ? err.message : 'internal error' });
    }
  };
}
