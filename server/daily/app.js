// The daily page as a request handler: createApp(...) returns (req, res) for http.createServer.
// Local only: bind to 127.0.0.1; Host must be ours (no DNS rebinding); every POST must come from
// our own page (Origin), be JSON and be small. Reads the store on every request, so the daily run
// needs no restart or signal to show fresh results.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings, saveSettings, settingsFrom, effectiveProfile, SEARCH_LOCATIONS, SEARCH_FAMILIES, loadProfile as defaultLoadProfile } from '../config.js';
import { runMatching, groupLabel, localDate } from '../matching/run.js';
import { summarize } from '../matching/summary.js';
import { ACTIONS } from '../sourcing/store.js';
import { runStatus } from './status.js';
import { renderToday, renderDone, renderFiltered, renderSettings, NOT_FOR_ME_REASONS } from './render.js';
import { renderJob, renderJobs, renderCompanies, renderCompany, renderProfile, renderInsights, renderApplications, renderResumes, renderWelcome, renderHistory } from './pages.js';
import { jobBoard, jobTexts, jobByKey, searchJobs, companies, companyBySlug, insightsInputs, appliedJobs } from '../sourcing/reads.js';
import { SKILL_NAMES } from '../matching/summary.js';
import { DatabaseSync } from 'node:sqlite';
import { annualPay } from './pay.js';
import { boardQuery, boardModel, renderJobsBoard } from './board.js';
import { screeningModel } from './screening.js';
import { matchingContext, candidateBaseline, parseContext, fingerprint } from '../matching/context.js';
import { observationTime } from '../sourcing/representative.js';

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
  const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90, allCopies: true, asOf: now });
  if (!jobs.length) return { shown: 0, saved: false };
  const run = runMatching(jobs, effectiveProfile(settings, profile), { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt });
  const saved = store.saveMatchRun(run.runDate, run.rows, { at: now, context: matchingContext(settings, profile) });
  if (saved.skipped) return { shown: null, saved: false, stale: true };
  return { shown: run.counts.shown, saved: true };
}

/**
 * @param {{ store: object, dir: string, port: number, now?: () => string, loadProfile?: (settings: object) => object }} opts
 */
export function createApp({ store, dir, port, now = () => new Date().toISOString(), loadProfile = defaultLoadProfile }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  let screeningAttempt = null;
  const attemptFile = path.join(dir, 'matching-status.json');
  try { screeningAttempt = JSON.parse(fs.readFileSync(attemptFile, 'utf8')); } catch { /* no previous attempt */ }
  function saveAttempt(state) {
    screeningAttempt = state;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (state) {
        fs.writeFileSync(`${attemptFile}.tmp`, JSON.stringify(state));
        fs.renameSync(`${attemptFile}.tmp`, attemptFile);
      } else if (fs.existsSync(attemptFile)) fs.unlinkSync(attemptFile);
    } catch { /* the current process still reports failure; context digests survive a restart */ }
  }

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
    const current = currentProfile();
    const keys = results.map((r) => r.dedupe_key);
    const actions = store.latestActions(keys);
    const history = store.postingHistoryMany(keys.filter((_, i) => results[i].status === 'shown'));
    const today = localDate(now());
    const shown = [];
    const done = [];
    let decidedEarlier = 0;
    for (const r of results) {
      protectCurrentProof(r, current.context);
      if (r.status !== 'shown') continue;
      const action = actions.get(r.dedupe_key) || null;
      if ((!r.closed_at && r.source_fit_ready !== 0) === false && !action) continue;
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

  const EMPTY_SUMMARY = { setup: null, pay: null, years: null, degree: null, skills: [], mustHave: [], niceToHave: [], flags: [] };
  const safeSummary = (job) => { try { return summarize(job); } catch { return EMPTY_SUMMARY; } };

  // Market facts over open postings, computed once per day's run (summaries are regex-heavy).
  let insightsCache = null;
  function marketModel() {
    const raw = insightsInputs(store.db);
    let sig = 0;
    for (const j of raw.jobs) sig = (sig * 31 + j.id * 7 + String(j.description || '').length) % 2147483647;
    const key = `${raw.runDate}|${raw.jobs.length}|${sig}`;
    if (insightsCache?.key === key) return { ...insightsCache.model, raw };
    const pay = [];
    const demand = new Map();
    for (const j of raw.jobs) {
      const sm = safeSummary(j);
      const a = annualPay(sm.pay); if (a) pay.push({ mid: a });
      for (const k of new Set(sm.skills)) demand.set(k, (demand.get(k) || 0) + 1);
    }
    pay.sort((a, b) => a.mid - b.mid);
    const model = { pay, demand: [...demand.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count) };
    insightsCache = { key, model };
    return { ...model, raw };
  }
  function currentProfile() {
    try {
      const settings = loadSettings({ dir });
      const raw = loadProfile(settings);
      return { profile: effectiveProfile(settings, raw), context: matchingContext(settings, raw), settings, problem: null };
    } catch (err) { return { profile: null, context: null, problem: err.message }; }
  }
  function protectCurrentProof(row, context) {
    const stored = parseContext(row.run_context);
    if (!context || !stored || stored.profileHash !== context.profileHash) {
      row.fitNeedsRecheck = true;
      row.shown_because = [];
      row.credited_skills = null;
      row.watch_out = ['Profile evidence needs re-checking.'];
    }
    return row;
  }
  function capabilities(job, match, decision) {
    const owned = Boolean(decision && decision.action !== 'cleared');
    const eligible = (match?.status === 'shown' && match.run_date === store.latestRunDate()) || owned;
    const available = (!job.closed_at && job.source_fit_ready !== 0) || owned;
    return { canSave: eligible && available, canPass: eligible && available,
      canApply: eligible && available, canUndo: Boolean(decision) };
  }
  function currentScreening(scoredAt, at, savedContext = null) {
    let settings = null;
    let profile = null;
    try {
      settings = loadSettings({ dir });
      try { profile = effectiveProfile(settings, loadProfile(settings)); } catch { /* show unavailable location settings */ }
    } catch { /* current settings are unavailable, not silently defaulted */ }
    const changedAt = [];
    for (const file of [path.join(dir, 'settings.json'), settings?.profilePath]) {
      if (!file) continue;
      try { changedAt.push(fs.statSync(file).mtimeMs); } catch { /* missing profile is already represented */ }
    }
    const currentContext = settings && profile ? matchingContext(settings, profile) : null;
    const context = parseContext(savedContext);
    const model = screeningModel({ settings, profile, scoredAt, now: at, changedAt: context ? [] : changedAt, attempt: screeningAttempt });
    if (!model.matchState && scoredAt && (!context || !currentContext || context.revision !== currentContext.revision)) {
      model.matchState = 'pending';
      model.message = !context ? 'These results have no saved filter snapshot. Re-check to apply your current filters.'
        : !currentContext || context.profileHash !== currentContext.profileHash ? 'Profile evidence changed. Re-check these results before using their fit evidence.'
          : 'Current filters differ from the filters used for these results. Re-check to apply them.';
    }
    const controls = currentContext?.settings;
    const asPatch = (value) => value ? { search: { eligibleLocations: value.eligibleLocations, targetFamilies: value.targetFamilies, dealBreakers: value.dealBreakers }, rejectRules: value.rejectRules, showAt: value.showAt } : null;
    return { ...model, current: asPatch(controls), scoredSettings: asPatch(context?.settings),
      baseline: currentContext ? candidateBaseline(store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90, allCopies: true, asOf: at }), currentContext) : null,
      catalog: { locations: SEARCH_LOCATIONS.map((id) => ({ id, label: ({ dfw: 'DFW', remote_us: 'Remote (US)', texas: 'Texas', us_other: 'Elsewhere in the US', remote_other: 'Remote outside US', non_us: 'Outside US', unknown: 'Location unknown' })[id] })),
        families: SEARCH_FAMILIES.map((id) => ({ id, label: ({ app_support: 'Application / production support', qa_test: 'QA / integration testing', sre_devops: 'SRE / DevOps', tech_support: 'Technical support', it_ops: 'IT operations' })[id] })) } };
  }
  const profileNames = (profile) => new Set(Object.keys(profile?.skills || {}).map((id) => String(SKILL_NAMES[id] || id).toLowerCase()));
  function profileModel() {
    const { profile, problem } = currentProfile();
    let gaps = [];
    try { const have = profileNames(profile); gaps = marketModel().demand.filter((d) => !have.has(d.name.toLowerCase())).slice(0, 10); } catch { /* gaps are optional */ }
    return { profile, problem, gaps, names: SKILL_NAMES };
  }
  function insightsModel() {
    const m = marketModel();
    const { profile } = currentProfile();
    const have = profileNames(profile);
    const skills = m.demand.slice(0, 16).map((d) => ({ ...d, have: have.has(d.name.toLowerCase()) }));
    const funnel = [...m.raw.funnel.map((r) => ({ k: r.status, n: r.n })), ...m.raw.actions.map((r) => ({ k: r.action, n: r.n }))];
    return { pay: m.pay, skills, gaps: m.demand.filter((d) => !have.has(d.name.toLowerCase())).slice(0, 8), funnel, boards: m.raw.boards, runs: m.raw.runs, jobs: m.raw.jobs.length, target: Number(profile?.payTarget) || null };
  }
  // Résumés: Resume Copilot's database next to the profile file, opened read-only.
  function resumesModel() {
    const { profile, problem } = currentProfile();
    let file = null;
    try { const settings = loadSettings({ dir }); file = settings.copilotDb || (settings.profilePath ? path.join(path.dirname(settings.profilePath), 'copilot.db') : null); } catch { /* settings problem shown on Settings */ }
    if (!file || !fs.existsSync(file)) return { rows: [], counts: null, problem: profile ? 'Resume Copilot\'s database was not found next to your profile.' : problem };
    let db = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const rows = db.prepare('SELECT id, created_at, company, title, url, ats_score, status FROM jobs ORDER BY created_at DESC LIMIT 200').all();
      const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all().map((r) => [r.status, r.n]));
      return { rows, counts, problem: null };
    } catch (err) {
      return { rows: [], counts: null, problem: `Resume Copilot's database could not be read (${String(err.message || err).slice(0, 120)}).` };
    } finally { try { db?.close(); } catch { /* already closed */ } }
  }
  function welcomeModel() {
    const { profile, problem } = currentProfile();
    const jobs = store.db.prepare('SELECT COUNT(*) AS n FROM sourced_jobs').get().n;
    const runs = store.db.prepare('SELECT COUNT(*) AS n FROM sourcing_runs').get().n;
    const shown = store.matchResults().filter((r) => r.status === 'shown').length;
    return { profileOk: !!profile, profileProblem: problem, jobs, runs, shown };
  }
  function historyModel(params) {
    const offset = Math.max(0, Math.min(100000, Math.floor(Number(params.get('offset'))) || 0));
    const where = 'a.id = (SELECT MAX(b.id) FROM user_actions b WHERE b.dedupe_key = a.dedupe_key) AND EXISTS (SELECT 1 FROM sourced_jobs j WHERE j.dedupe_key = a.dedupe_key)';
    const total = store.db.prepare(`SELECT COUNT(*) AS n FROM user_actions a WHERE ${where}`).get().n;
    const records = store.db.prepare(`SELECT a.* FROM user_actions a WHERE ${where} ORDER BY a.id DESC LIMIT 50 OFFSET ?`).all(offset);
    const decisions = records.map((decision) => {
      const group = jobByKey(store.db, decision.dedupe_key, { now: now() });
      return { job: group.job, decision, fitNeedsRecheck: group.fitNeedsRecheck, actionCapabilities: capabilities(group.job, group.matches[0], decision) };
    });
    return { decisions, total, offset, nextOffset: offset + 50 < total ? offset + 50 : null, previousOffset: offset > 0 ? Math.max(0, offset - 50) : null };
  }
  const decodePath = (s) => { try { return decodeURIComponent(s); } catch { return null; } };
  const LOC_KEYS = new Set(['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown']);
  function jobsQuery(params) {
    const q = Object.fromEntries(params);
    return {
      q: String(q.q || '').slice(0, 200), loc: LOC_KEYS.has(q.loc) ? q.loc : '', shown: ['shown', 'hidden'].includes(q.shown) ? q.shown : '',
      min: [55, 65, 80].includes(Number(q.min)) ? Number(q.min) : 0, status: ['open', 'closed', 'all'].includes(q.status) ? q.status : 'open',
      offset: Math.max(0, Math.min(100000, Math.floor(Number(q.offset)) || 0)),
    };
  }

  async function postAction(req, res) {
    const body = await readBody(req);
    const { key } = body;
    let { action } = body;
    if (!ACTIONS.includes(action) && action !== 'undo') return json(res, 400, { error: `unknown action "${action}"` });
    if (typeof key !== 'string' || !key || key.length > 256) return json(res, 400, { error: 'A valid job key is required.' });
    let reason = body.reason ?? null;
    if (action === 'not_for_me' && reason !== null && !REASONS.has(reason)) return json(res, 400, { error: `unknown reason "${reason}"` });
    if (body.note != null && typeof body.note !== 'string') return json(res, 400, { error: 'note must be text' });
    let note = body.note == null || body.note === '' ? null : body.note.slice(0, 500);
    if (body.requestId !== undefined && (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.requestId))) return json(res, 400, { error: 'Invalid request ID.' });
    if (body.expectedActionId !== undefined && body.expectedActionId !== null && (!Number.isSafeInteger(body.expectedActionId) || body.expectedActionId < 1)) return json(res, 400, { error: 'Invalid prior decision ID.' });
    if (body.sourceRevision !== undefined && (!Number.isSafeInteger(body.sourceRevision) || body.sourceRevision < 1)) return json(res, 400, { error: 'Invalid source revision.' });
    const requestFingerprint = fingerprint({ key, action, reason, note, jobId: body.jobId ?? null, sourceRevision: body.sourceRevision ?? null, historical: body.historical === true, expectedActionId: body.expectedActionId ?? null });
    const reply = (id) => {
      const current = store.actionHistory(key).at(-1);
      return json(res, 200, { ok: true, id, decision: current ? { id: current.id, action: current.action, reason: current.reason, note: current.note } : null });
    };
    const receipt = body.requestId ? store.actionRequest(body.requestId) : null;
    if (receipt) {
      if (receipt.fingerprint !== requestFingerprint) return json(res, 409, { error: 'This request ID was already used for a different decision.' });
      return reply(receipt.action_id);
    }
    const model = jobByKey(store.db, key, { now: now() });
    if (!model) return json(res, 400, { error: 'that job is not in today\'s results or stored history' });
    const history = model.actions;
    const previous = history.at(-1);
    const owned = history.some((entry) => entry.action !== 'cleared') || Boolean(store.applications.openFor(key));
    if (action === 'cleared' && !previous) return json(res, 409, { error: 'There is no decision to clear.' });
    if (model.job.source_fit_ready === 0 && !owned && action !== 'undo') return json(res, 409, { error: 'Posting details changed. Re-check this listing before deciding.' });
    const activeMatch = model.matches[0]?.status === 'shown' && model.matches[0]?.run_date === store.latestRunDate();
    if (action !== 'cleared' && action !== 'undo' && !activeMatch && !owned) return json(res, 400, { error: 'that job is filtered out today or absent from current results' });
    if (body.jobId !== undefined && (!Number.isSafeInteger(body.jobId) || body.jobId !== model.job.id)) return json(res, 409, { error: 'The displayed listing changed. Reload before deciding.' });
    if (body.sourceRevision !== undefined && body.sourceRevision !== model.job.content_revision) return json(res, 409, { error: 'The posting changed since you opened it. Reload before deciding.' });
    if (model.job.closed_at && action !== 'cleared' && action !== 'undo' && !(owned && (action !== 'applied' || body.historical === true))) return json(res, 409, { error: 'This source is no longer available. You can manage an existing decision or record an earlier application.' });
    let appliedAt = null;
    if (action === 'undo') {
      if (!previous || body.expectedActionId === undefined) return json(res, 409, { error: 'Reload the latest decision before undoing it.' });
      const prior = history.at(-2);
      action = prior?.action ?? 'cleared'; reason = prior?.reason ?? null; note = prior?.note ?? null;
      if (action === 'applied') appliedAt = prior.at;
    }
    const match = model.matches[0];
    if (match) protectCurrentProof(match, currentProfile().context);
    const id = store.recordAction({ dedupeKey: key, jobId: model.job.id, action, reason: action === 'not_for_me' ? reason : null, note,
      engineVersion: match?.engine_version ?? null, score: model.fitNeedsRecheck || match?.fitNeedsRecheck ? null : match?.score ?? null, at: now(),
      requestId: body.requestId, requestFingerprint, expectedActionId: body.expectedActionId, appliedAt,
      expectedSourceRevision: body.sourceRevision, requireOpen: !owned || (body.action === 'applied' && body.historical !== true) });
    return reply(id);
  }

  async function postSettings(req, res) {
    const body = await readBody(req);
    const patch = settingsPatch(body);
    if (body.baseline !== undefined) {
      let current;
      try { current = loadSettings({ dir }); } catch { return json(res, 400, { error: 'Current settings could not be read.' }); }
      let profile;
      try { profile = loadProfile(current); } catch { return json(res, 409, { error: 'Profile changed or is unavailable. Preview the filters again.' }); }
      const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90, allCopies: true, asOf: now() });
      if (body.baseline !== candidateBaseline(jobs, matchingContext(current, profile))) return json(res, 409, { error: 'The jobs or settings changed. Preview the filters again.' });
    }
    let settings;
    try {
      settings = saveSettings(patch, { dir });
    } catch (err) {
      return json(res, 400, { error: err.message.replace(/^.*?settings\.json: /, '') });
    }
    saveAttempt({ state: 'pending', at: now() });
    let profile;
    try {
      profile = loadProfile(settings);
    } catch (err) {
      screeningAttempt.state = 'failed';
      saveAttempt(screeningAttempt);
      return json(res, 200, { ok: true, shown: null, matchState: 'failed', warning: 'Filters saved, but the profile could not be loaded. Earlier results are still shown.' });
    }
    let r;
    try {
      r = rematch({ store, settings, profile, now: now() });
    } catch (err) {
      screeningAttempt.state = 'failed';
      saveAttempt(screeningAttempt);
      return json(res, 200, { ok: true, shown: null, matchState: 'failed', warning: 'Filters saved, but re-checking failed. Earlier results are still shown.' });
    }
    if (!r.saved) {
      saveAttempt({ state: 'failed', at: now(), reason: r.stale ? 'newer_result' : 'no_candidates' });
      return json(res, 200, { ok: true, shown: null, matchState: 'failed', warning: r.stale
        ? 'Filters saved. A newer re-check finished first, so its results were retained.' : 'Saved, but there were no open jobs to re-check yet.' });
    }
    saveAttempt(null);
    return json(res, 200, { ok: true, shown: r.shown, matchState: 'current' });
  }

  function settingsPatch(body) {
    const patch = {};
    if (body.rejectRules !== undefined) patch.rejectRules = body.rejectRules;
    if (body.showAt !== undefined) patch.matching = { showAt: body.showAt };
    if (body.search !== undefined) patch.search = body.search;
    return patch;
  }

  function proposedSettings(current, patch) {
    const next = { ...current, ...patch };
    for (const key of ['matching', 'search']) if (patch[key] && typeof patch[key] === 'object' && !Array.isArray(patch[key])) next[key] = { ...current[key], ...patch[key] };
    if (patch.rejectRules && typeof patch.rejectRules === 'object' && !Array.isArray(patch.rejectRules)) {
      next.rejectRules = { ...current.rejectRules };
      for (const [key, value] of Object.entries(patch.rejectRules)) next.rejectRules[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...current.rejectRules?.[key], ...value } : value;
    }
    return settingsFrom(next, {});
  }

  async function postSettingsPreview(req, res) {
    const body = await readBody(req);
    let current, proposed;
    try { current = loadSettings({ dir }); proposed = proposedSettings(current, settingsPatch(body)); }
    catch (err) { return json(res, 400, { error: err.message.replace(/^.*?settings\.json: /, '') }); }
    let profile;
    try { profile = loadProfile(current); } catch { return json(res, 503, { error: 'Profile unavailable. Check your profile before previewing filters.' }); }
    const at = now();
    const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90, allCopies: true, asOf: at });
    const context = matchingContext(current, profile);
    const run = (settings) => runMatching(jobs, effectiveProfile(settings, profile), { now: at, rejectRules: settings.rejectRules, showAt: settings.matching.showAt });
    const before = run(current), after = run(proposed);
    const beforeShown = new Set(before.rows.filter((row) => row.status === 'shown').map((row) => row.dedupeKey));
    const afterShown = new Set(after.rows.filter((row) => row.status === 'shown').map((row) => row.dedupeKey));
    const describe = (keys, result) => result.rows.filter((row) => keys.has(row.dedupeKey)).slice(0, 8).map((row) => {
      const job = jobs.find((candidate) => candidate.id === row.jobId);
      return { key: row.dedupeKey, title: job.title, company: job.company };
    });
    const counts = (result) => {
      const shown = new Set(result.rows.filter((row) => row.status === 'shown').map((row) => row.jobId));
      return { ...result.counts, recent: jobs.filter((job) => {
        const seen = observationTime(job.last_seen_at);
        const age = seen === null ? null : Date.parse(at) - seen;
        return shown.has(job.id) && age !== null && age >= 0 && age <= 48 * 3600000;
      }).length };
    };
    return json(res, 200, { ok: true, counts: { current: counts(before), preview: counts(after) },
      added: describe(new Set([...afterShown].filter((key) => !beforeShown.has(key))), after),
      removed: describe(new Set([...beforeShown].filter((key) => !afterShown.has(key))), before),
      baseline: candidateBaseline(jobs, context), candidateCount: jobs.length, at });
  }

  return async function handler(req, res) {
    try {
      if (!hosts.has(req.headers.host)) return send(res, 403, 'text/plain', 'forbidden');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'POST') {
        if (!origins.has(req.headers.origin)) return send(res, 403, 'text/plain', 'forbidden');
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, 'text/plain', 'JSON only');
        if (url.pathname === '/api/action') return await postAction(req, res);
        if (url.pathname === '/api/settings/preview') return await postSettingsPreview(req, res);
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
      else if (url.pathname !== '/api/status') { try { today = todayModel(); } catch { today = null; } }
      let applied = null;
      try { applied = store.db ? appliedJobs(store.db) : null; } catch { applied = null; }
      const page = { status, nonce, now: t, nav: today ? { ...today.nav, applied: applied ? applied.length : null } : null };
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
      if (url.pathname.startsWith('/job/')) {
        const key = decodePath(url.pathname.slice(5));
        const m = key == null ? null : jobByKey(store.db, key, { now: t });
        if (!m) return send(res, 404, 'text/plain', 'job not found');
        const { profile, context } = currentProfile();
        if (m.matches[0]) { protectCurrentProof(m.matches[0], context); m.fitNeedsRecheck ||= Boolean(m.matches[0].fitNeedsRecheck); }
        const screening = currentScreening(m.matches[0]?.created_at, t, m.matches[0]?.run_context);
        const decision = m.actions.at(-1) ?? null;
        return html(renderJob({ ...page, screening, model: { ...m, summary: safeSummary(m.job), profile, decision,
          returnQuery: boardQuery(url.searchParams), fromHistory: url.searchParams.get('from') === 'history',
          historyOffset: Math.max(0, Math.min(100000, Math.floor(Number(url.searchParams.get('offset'))) || 0)),
          actionCapabilities: capabilities(m.job, m.matches[0], decision) } }));
      }
      if (url.pathname === '/jobs') {
        const query = boardQuery(url.searchParams);
        const board = jobBoard(store.db, null, { now: t });
        const { profile, context } = currentProfile();
        board.rows.forEach((row) => { protectCurrentProof(row, context); row.actionCapabilities = capabilities(row, row, row.decision); });
        const model = { ...boardModel(board.rows, query, t), runDate: board.runDate };
        const screening = currentScreening(board.scoredAt, t, board.runContext);
        // Pay for the rows on screen only (summaries read the whole posting).
        const texts = jobTexts(store.db, model.list.map((r) => r.job_id));
        for (const r of model.list) { const j = texts.get(r.job_id); r.summary = j ? safeSummary(j) : null; r.description = j?.description; r.is_remote = j?.is_remote; }
        return html(renderJobsBoard({ ...page, query, model, screening, profile }));
      }
      if (url.pathname === '/companies') return html(renderCompanies({ ...page, model: companies(store.db) }));
      if (url.pathname.startsWith('/company/')) {
        const slug = decodePath(url.pathname.slice(9));
        const m = slug == null ? null : companyBySlug(store.db, slug);
        if (!m) return send(res, 404, 'text/plain', 'company not found');
        return html(renderCompany({ ...page, model: m }));
      }
      if (url.pathname === '/profile') return html(renderProfile({ ...page, model: profileModel() }));
      if (url.pathname === '/insights') return html(renderInsights({ ...page, model: insightsModel() }));
      if (url.pathname === '/applications') return html(renderApplications({ ...page, model: { applied: applied || [] } }));
      if (url.pathname === '/history') return html(renderHistory({ ...page, model: historyModel(url.searchParams) }));
      if (url.pathname === '/resumes') return html(renderResumes({ ...page, model: resumesModel() }));
      if (url.pathname === '/welcome') return html(renderWelcome({ ...page, model: welcomeModel() }));
      if (url.pathname === '/api/status') return json(res, 200, status);
      return send(res, 404, 'text/plain', 'not found');
    } catch (err) {
      return json(res, err.status || 500, { error: err.status ? err.message : 'internal error' });
    }
  };
}
