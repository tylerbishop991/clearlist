// The daily page as a request handler: createApp(...) returns (req, res) for http.createServer.
// Local only: bind to 127.0.0.1; Host must be ours (no DNS rebinding); every POST must come from
// our own page (Origin), be JSON and be small. Reads the store on every request, so the daily run
// needs no restart or signal to show fresh results.
import crypto from 'node:crypto';
import { loadSettings, saveSettings, loadProfile as defaultLoadProfile } from '../config.js';
import { runMatching, groupLabel } from '../matching/run.js';
import { summarize } from '../matching/summary.js';
import { ACTIONS } from '../sourcing/store.js';
import { runStatus } from './status.js';
import { renderToday, renderFiltered, renderSettings, NOT_FOR_ME_REASONS } from './render.js';

const ALL_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];
const LEVELS = ['senior', 'lead', 'staff', 'principal'];
const REASONS = new Set(NOT_FOR_ME_REASONS.map(([v]) => v));
const MAX_BODY = 20 * 1024;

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
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce || 'none'}'; style-src 'nonce-${nonce || 'none'}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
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
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('bad JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  function todayModel() {
    const results = store.matchResults();
    const keys = results.map((r) => r.dedupe_key);
    const actions = store.latestActions(keys);
    const history = store.postingHistoryMany(keys.filter((_, i) => results[i].status === 'shown'));
    const shown = [];
    const done = [];
    for (const r of results) {
      if (r.status !== 'shown') continue;
      const action = actions.get(r.dedupe_key) || null;
      const row = { ...r, action, reposts: history.get(r.dedupe_key)?.reposts || 0 };
      if (action && action.action !== 'saved') done.push(row);
      else shown.push({ ...row, summary: summarize(r) });
    }
    // Saved jobs stay in the list, after the ones not yet looked at.
    shown.sort((a, b) => (a.action ? 1 : 0) - (b.action ? 1 : 0) || b.score - a.score);
    const hidden = results.length - results.filter((r) => r.status === 'shown').length;
    return { shown, done, counts: results.length ? { total: results.length, hidden } : null };
  }

  function filteredModel() {
    const groups = new Map();
    let total = 0;
    for (const r of store.matchResults()) {
      if (r.status !== 'hidden') continue;
      total += 1;
      const id = r.reason_group || 'other';
      if (!groups.has(id)) groups.set(id, { label: groupLabel(id) || 'Other', rows: [] });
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
    const reason = body.reason ?? null;
    if (action === 'not_for_me' && reason !== null && !REASONS.has(reason)) return json(res, 400, { error: `unknown reason "${reason}"` });
    const note = body.note == null ? null : String(body.note).slice(0, 500);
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
    const r = rematch({ store, settings, profile, now: now() });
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
      const nonce = crypto.randomBytes(16).toString('base64');
      const status = runStatus({ dir, store, now: now() });
      if (url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', renderToday({ status, now: now(), nonce, ...todayModel() }), nonce);
      if (url.pathname === '/filtered') return send(res, 200, 'text/html; charset=utf-8', renderFiltered({ status, nonce, ...filteredModel() }), nonce);
      if (url.pathname === '/settings') {
        const settings = loadSettings({ dir });
        let profileProblem = null;
        try { loadProfile(settings); } catch (err) { profileProblem = err.message; }
        return send(res, 200, 'text/html; charset=utf-8', renderSettings({ status, nonce, rules: settings.rejectRules, showAt: settings.matching.showAt, levels: LEVELS, profileProblem }), nonce);
      }
      if (url.pathname === '/api/status') return json(res, 200, status);
      return send(res, 404, 'text/plain', 'not found');
    } catch (err) {
      return json(res, err.status || 500, { error: err.status ? err.message : 'internal error' });
    }
  };
}
