// The daily page as a request handler: createApp(...) returns (req, res) for http.createServer.
// Local only: bind to 127.0.0.1; Host must be ours (no DNS rebinding); every POST must come from
// our own page (Origin, Sec-Fetch-Site), carry the session cookie and its CSRF token (csrf.js), be
// JSON and be small. No route returns a secret. Reads the store on every request, so the daily run
// needs no restart or signal to show fresh results.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings, saveSettings, settingsFrom, loadProfile as defaultLoadProfile } from '../config.js';
import { runMatching, groupLabel, localDate } from '../matching/run.js';
import { activeLearned, findPatterns, learnedOf, traitsOf, TRAITS, MIN_PASSES } from '../matching/traits.js';
import { summarize } from '../matching/summary.js';
import { ACTIONS } from '../sourcing/store.js';
import { runStatus } from './status.js';
import { renderToday, renderDone, renderFiltered, renderSettings, NOT_FOR_ME_REASONS, daysAgo } from './render.js';
import { renderJob, renderJobs, renderCompanies, coverageQuery, renderCompany, renderWelcome } from './pages.js';
import { renderResumes } from './resumes-page.js';
import { jobBoard, listingSignals, jobTexts, jobByKey, searchJobs, companies, coverage, companyBySlug, insightsInputs } from '../sourcing/reads.js';
import { SKILL_NAMES } from '../matching/summary.js';
import { DatabaseSync } from 'node:sqlite';
import { createCsrf, withToken, redactSecrets } from './csrf.js';
import { annualPay } from './pay.js';
import { renderApplications } from './applications-page.js';
import { resultsByVersion } from './results.js';
import { renderInsights, renderProfile } from './skills-pages.js';
import { renderProfilePreview } from './profile-preview-page.js';
import { profileFromBank } from '../matching/profile-from-bank.js';
import { loadBank } from '../resume/facts.js';
import { activeProfile, bankFolder, profileSources, profileHash } from '../active-profile.js';
import { createRescorer } from './rescore.js';
import { setupState, setupCard } from './setup.js';
import { wantsStore } from '../wants-store.js';
import { applyWants, seedWants } from '../matching/wants.js';
import { renderWants } from './wants-page.js';
import { renderAddSkill, backPath } from './add-skill-page.js';
import { renderGaps } from './gaps-page.js';
import { renderWording } from './wording-page.js';
import { renderMatch } from './match-page.js';
import { gapQuestions, bankTools, backingOf, offerLeftOut } from '../resume/gaps.js';
import { skillsModel } from './skills-model.js';
import { profileStore } from '../profile-store.js';
import { copilotApplied, copilotPending, importCopilot } from '../sourcing/copilot-import.js';
import { isDate } from '../sourcing/applications.js';
import { boardQuery, boardModel, renderJobsBoard, renderTodayFocus, todayQuery, ageCountsOf, listingCheck, checkedWithin, LISTING } from './board.js';
import { REMOVED } from '../sourcing/liveness.js';
import { renderTune, renderTuneResult, renderTuneBrief } from './tune-page.js';
import { docxPreview, renderDocxPreviewPage } from './docx-preview.js';
import { buildDocx } from '../tune/build.js';
import { tuneService } from '../tune/service.js';
import { workshop as resumeWorkshop } from '../resume/workshop.js';
import { proposeFacts } from '../resume/extract.js';
import { draftTracks, suggestTracks } from '../resume/agent.js';
import { postingTerms } from '../resume/posting-terms.js';
import { vocabFor } from '../resume/vocab.js';
import { createLlm } from '../resume/llm.js';
import { renderOriginal, renderVersion } from './versions-page.js';

const ALL_LOCATIONS = ['dfw', 'remote_us', 'texas', 'us_other', 'remote_other', 'non_us', 'unknown'];
const LEVELS = ['senior', 'lead', 'staff', 'principal'];
const REASONS = new Set(NOT_FOR_ME_REASONS.map(([v]) => v));
const MAX_BODY = 20 * 1024;
// Opening a job page re-checks its posting at most this often, and waits this long for the answer.
const JOB_RECHECK_MS = 3600000;
const JOB_CHECK_MS = 8000;
// Self-hosted fonts (server/daily/fonts, OFL): an allow-list, read once, served immutable.
const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');
const FONTS = new Map(['fraunces', 'geist', 'geist-mono'].map((n) => [`/fonts/${n}.woff2`, path.join(FONT_DIR, `${n}.woff2`)]));
const fontCache = new Map();

/** Re-run matching over the store with the current settings and save it as today's run. */
export function rematch({ store, settings, profile, now }) {
  const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90 });
  if (!jobs.length) return { shown: 0, saved: false };
  const run = runMatching(jobs, profile, { now, rejectRules: settings.rejectRules, showAt: settings.matching.showAt, learned: activeLearned(settings) });
  store.saveMatchRun(run.runDate, run.rows, { at: now });
  return { shown: run.counts.shown, saved: true };
}

/**
 * checkJob, when given, checks a posting's apply link (server/sourcing/liveness.js checkPosting) as
 * its job page opens, at most once an hour per job and within JOB_CHECK_MS.
 * @param {{ store: object, dir: string, port: number, now?: () => string, loadProfile?: (settings: object) => object, checkJob?: (job: object) => Promise<{ state: string, reason: string }> }} opts
 */
export function createApp({ store, dir, port, now = () => new Date().toISOString(), loadProfile = defaultLoadProfile, checkJob = null, llm = (o) => createLlm(o), propose = proposeFacts, draft = draftTracks, suggest = suggestTracks, rescoreDelayMs = 1500, csrfSecret = null }) {
  const llmFactory = llm;
  const csrf = createCsrf(csrfSecret ? { secret: csrfSecret } : {});
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));

  function send(res, status, type, body, nonce, extra = {}) {
    const headers = {
      ...extra,
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce || 'none'}'; style-src 'nonce-${nonce || 'none'}'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    };
    res.writeHead(status, headers);
    res.end(body);
  }
  const json = (res, status, obj) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));

  function readBody(req, max = MAX_BODY) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        // Past the cap, keep draining without storing so the 413 still reaches the client.
        if (size <= max) chunks.push(c);
      });
      req.on('end', () => {
        if (size > max) return reject(Object.assign(new Error('request too large'), { status: 413 }));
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
    const removed = [];
    let decidedEarlier = 0;
    for (const r of results) {
      if (r.status !== 'shown') continue;
      const action = actions.get(r.dedupe_key) || null;
      const row = { ...r, action, reposts: history.get(r.dedupe_key)?.reposts || 0 };
      // A posting taken down (closed by a board read or found dead by a posting check) leaves the
      // list, saved or not, and is listed under Filtered out with the reason. A decided one (applied,
      // passed) stays where decisions go; its pages show it as closed.
      const gone = Boolean(r.closed_at) || r.check_state === 'dead';
      if (gone && !(action && action.action !== 'saved')) {
        removed.push({ ...row, reasons: [goneReason(r)] });
        continue;
      }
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
    // Saved jobs stay in the list, after the ones not yet looked at. Within each, a job whose apply
    // link was checked live recently comes before one that was not, so the top pick is a verified one.
    const fresh = (r) => (checkedWithin(r, now(), LISTING.todayCheckHours) ? 0 : 1);
    shown.sort((a, b) => (a.action ? 1 : 0) - (b.action ? 1 : 0) || fresh(a) - fresh(b) || b.score - a.score);
    const hidden = results.length - results.filter((r) => r.status === 'shown').length + removed.length;
    const saved = shown.filter((r) => r.action?.action === 'saved').length;
    return { shown, done, removed, decidedEarlier, counts: results.length ? { total: results.length, hidden, decidedEarlier } : null, nav: { today: shown.length - saved, done: done.length + saved, hidden, total: results.length, decided: done.length } };
  }

  // Why a job on today's list was taken off it.
  function goneReason(r) {
    if (r.closed_at && r.closed_reason === 'filtered') return 'Now set aside by your title rules';
    if (r.closed_at && r.closed_reason === 'retired') return "Clearlist can no longer read the employer's job board";
    const when = new Date(r.checked_at && r.check_state === 'dead' ? r.checked_at : r.closed_at || now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (r.check_reason === 'Reported gone by you') return `Reported gone by you (${when})`;
    return `${REMOVED} (found ${when})`;
  }

  function filteredModel() {
    const groups = new Map();
    let total = 0;
    const removed = todayModel().removed;
    if (removed.length) {
      groups.set('removed', { id: 'removed', label: REMOVED, rows: removed });
      total += removed.length;
    }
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
    const postings = [];
    for (const j of raw.jobs) {
      const sm = safeSummary(j);
      const a = annualPay(sm.pay); if (a) pay.push({ mid: a });
      for (const k of new Set(sm.skills)) demand.set(k, (demand.get(k) || 0) + 1);
      postings.push({ key: j.dedupe_key, company: j.company, skills: sm.skills, pay: a || null });
    }
    pay.sort((a, b) => a.mid - b.mid);
    const model = { pay, postings, demand: [...demand.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count) };
    insightsCache = { key, model };
    return { ...model, raw };
  }
  function currentProfile() {
    // The one profile in use (server/active-profile.js): the file, or your résumé and What you want.
    try { return activeProfile({ dir, settings: loadSettings({ dir }), now: new Date(now()), loadFile: loadProfile }); } catch (err) { return { profile: null, source: 'file', fallback: null, problem: err.message }; }
  }
  /** The profile file alone, whatever is in use: what the résumé-built profile is compared against. */
  function fileProfile() {
    try { return { profile: loadProfile(loadSettings({ dir })), problem: null }; } catch (err) { return { profile: null, problem: err.message }; }
  }
  const profileNames = (profile) => new Set(Object.keys(profile?.skills || {}).map((id) => String(SKILL_NAMES[id] || id).toLowerCase()));
  // Your skills against the market (Profile and Insights share it): demand, pay, today's jobs, your level.
  function skillsOf(profile) {
    const m = marketModel();
    let todayKeys = new Set();
    try { todayKeys = new Set(store.matchResults().filter((r) => r.status === 'shown').map((r) => r.dedupe_key)); } catch { /* today is optional here */ }
    return { m, skills: skillsModel({ postings: m.postings, todayKeys, profile }) };
  }
  /** The résumé bank's folder, the same one the Résumés tab uses. */
  function bankWhere() {
    let settings = {};
    try { settings = loadSettings({ dir }); } catch { settings = {}; }
    return bankFolder({ dir, settings });
  }
  // What you want (onboarding spec): its own file in the data folder.
  const wants = wantsStore({ dir });
  /** Your résumé bank and the profile it builds. With What you want saved, it is built from your résumé alone plus what you want (what would be used); before that, what your current profile would carry. */
  function builtFromResume() {
    let bank;
    try { bank = loadBank(bankWhere()); } catch (err) { return { problem: `Your résumé bank could not be read (${String(err.message || err).slice(0, 160)}).` }; }
    const { profile: current } = fileProfile();
    let saved = null, wantsProblem = null;
    try { saved = wants.load(); } catch (err) { wantsProblem = `What you want could not be read (${String(err.message || err).slice(0, 160)}).`; }
    try {
      const at = new Date(now());
      const seedFrom = profileFromBank(bank, { current: current || null, now: at });
      if (!saved) return { built: seedFrom, current: current || null, saved: null, candidate: seedFrom.profile, wantsProblem };
      const own = profileFromBank(bank, { current: null, now: at });
      const candidate = applyWants(own.profile, own.skills, saved);
      // Beside the profile in use: what each skill was there, and what leaves (old never-claims and skills no fact backs).
      const cs = current?.skills && typeof current.skills === 'object' ? current.skills : {};
      const skills = own.skills.map((r) => ({ ...r, level: candidate.skills[r.id]?.level || r.level, levelFrom: r.levelFrom !== 'your words' && saved.skillLevels?.[r.id] ? 'you said' : r.levelFrom, was: cs[r.id] ? { level: cs[r.id].level ?? null, years: cs[r.id].years ?? null } : null }));
      const dropped = [...own.dropped, ...Object.keys(cs).filter((id) => !candidate.skills[id] && !own.dropped.some((d) => d.id === id)).map((id) => ({ id, why: candidate.gaps.includes(id) ? 'on your never-claim list' : 'no confirmed fact says so' }))];
      // What the profile in use says that your résumé alone doesn't: listed, never quietly lost.
      const lost = { gaps: (Array.isArray(current?.gaps) ? current.gaps : []).filter((g) => typeof g === 'string' && !candidate.gaps.includes(g)), degree: current?.hasDegree === true && !candidate.hasDegree };
      return { built: { ...own, skills, dropped }, current: current || null, saved, candidate, lost, wantsProblem };
    } catch (err) { return { problem: `Your résumé facts could not be turned into a profile (${String(err.message || err).slice(0, 160)}).` }; }
  }
  // Profile › Built from your résumé: a preview beside the profile in use. Nothing is saved.
  function profilePreviewModel() {
    const b = builtFromResume();
    if (b.problem) {
      // Still offer the way back to the profile file, so a broken résumé never locks you in.
      const active = currentProfile();
      return { built: null, effect: null, problem: b.problem, want: wantSource(), inUse: active.source, fallback: active.fallback?.reason || null };
    }
    let effect = null;
    if (b.current) { try { effect = compareProfiles(b.current, b.candidate); } catch (err) { effect = { problem: `Could not score your jobs with it: ${String(err.message || err).slice(0, 160)}` }; } }
    // Whether this exact profile can be switched to, and what is in use now.
    let settings = {};
    try { settings = loadSettings({ dir }); } catch { settings = {}; }
    const active = currentProfile();
    let seen = null, blocked = null;
    if (b.saved) { const r = profileSources({ dir, settings, now: new Date(now()), loadFile: loadProfile }).resume(); if (r.profile) seen = profileHash(r.profile); else blocked = r.problem; }
    return { built: b.built, candidate: b.candidate, wants: b.saved, lost: b.lost || null, wantsProblem: b.wantsProblem, effect, problem: null, want: settings.profileSource === 'resume' ? 'resume' : 'file', inUse: active.source, fallback: active.fallback?.reason || null, acceptedAt: settings.profileAcceptedAt || null, seen, blocked };
  }
  function wantsModel() {
    const b = builtFromResume();
    if (b.problem) return { form: null, problem: b.problem };
    const form = b.saved || seedWants(b.built, b.current);
    const notStated = b.built.skills.filter((r) => r.levelFrom !== 'your words');
    return { form, saved: b.saved?.confirmedAt || null, notStated, families: b.built.families, problem: b.wantsProblem };
  }
  async function postWants(req, res) {
    const body = await readBody(req);
    const saved = wants.save(body, { at: now() });
    rescorer.request('what you want');
    return json(res, 200, { ok: true, confirmedAt: saved.confirmedAt });
  }
  // After your résumé or What you want changes, Today follows (only when your résumé's profile is in use).
  const wantSource = () => { try { return loadSettings({ dir }).profileSource === 'resume' ? 'resume' : 'file'; } catch { return 'file'; } };
  const rescorer = createRescorer({ compute: () => ({ ...currentProfile(), want: wantSource() }), rematch: (profile) => rematch({ store, settings: loadSettings({ dir }), profile, now: now() }), delayMs: rescoreDelayMs });
  /** Switch the profile in use. To your résumé's: only the exact profile you were shown (seen = its fingerprint). */
  async function postSource(req, res) {
    const body = await readBody(req);
    const settings = loadSettings({ dir });
    if (body.source === 'resume') {
      const r = profileSources({ dir, settings, now: new Date(now()), loadFile: loadProfile }).resume();
      if (!r.profile) return json(res, 400, { error: `your résumé's profile can't be used yet: ${r.problem}` });
      if (body.seen !== profileHash(r.profile)) return json(res, 409, { error: 'your résumé or What you want changed since this page loaded; reload to see the new comparison' });
      saveSettings({ profileSource: 'resume', profileAcceptedAt: now() }, { dir });
    } else if (body.source === 'file') {
      saveSettings({ profileSource: 'file' }, { dir });
    } else return json(res, 400, { error: 'source is "resume" or "file"' });
    const active = currentProfile();
    if (!active.profile) return json(res, 200, { ok: true, source: active.source, shown: null, warning: `Switched, but jobs were not re-checked: ${active.problem}` });
    try {
      const r = rematch({ store, settings: loadSettings({ dir }), profile: active.profile, now: now() });
      rescorer.remember(active.profile);
      return json(res, 200, { ok: true, source: active.source, fallback: active.fallback?.reason || null, shown: r.saved ? r.shown : null });
    } catch (err) {
      return json(res, 200, { ok: true, source: active.source, shown: null, warning: `Switched, but jobs were not re-checked: ${err.message}` });
    }
  }
  /** Where setup stands, from what exists (server/daily/setup.js). Never throws. */
  function setupModel() {
    let bank = null, bankProblem = null, saved = null, finalVersions = 0;
    try { bank = loadBank(bankWhere()); } catch (err) { bank = null; bankProblem = String(err.message || err).slice(0, 200); }
    try { saved = wants.load(); } catch { saved = null; }
    try { finalVersions = tuner.bases().bases.length; } catch { finalVersions = 0; }
    return setupState({ bank, bankProblem, wants: saved, active: currentProfile(), want: wantSource(), finalVersions });
  }
  function profileModel() {
    const { profile, problem, source, fallback } = currentProfile();
    let want = 'file';
    try { want = loadSettings({ dir }).profileSource === 'resume' ? 'resume' : 'file'; } catch { want = 'file'; }
    let skills = null;
    try { skills = skillsOf(profile).skills; } catch { /* the market view is optional on Profile */ }
    let own = { owned: false, path: null, versions: [] };
    try { const st = profiles.status(); own = { owned: st.owned, path: st.path, versions: st.owned ? profiles.versions() : [] }; } catch { /* settings problems show on Settings */ }
    return { profile, problem, skills, own, want, source, fallback: fallback?.reason || null };
  }
  function insightsModel() {
    const { profile } = currentProfile();
    const { m, skills } = skillsOf(profile);
    const funnel = Object.fromEntries(m.raw.funnel.map((r) => [r.status, r.n]));
    let apps = [];
    try { apps = store.applications.list(); } catch { /* counts only */ }
    const search = { checked: (funnel.shown || 0) + (funnel.hidden || 0), today: funnel.shown || 0, applied: apps.length, heard: apps.filter((a) => a.steps.length || a.outcome === 'offer' || a.outcome === 'rejected').length, offers: apps.filter((a) => a.outcome === 'offer').length };
    return { skills, search, boards: Object.fromEntries(m.raw.boards.map((b) => [b.status, b.n])), lastRun: m.raw.runs[0]?.finished_at || m.raw.runs[0]?.started_at || null, profileProblem: profile ? null : 'No profile found, so every skill shows as not on your profile.' };
  }
  // Résumés: Resume Copilot's database next to the profile file, opened read-only.
  // Resume Copilot's database: settings.copilotDb, or copilot.db next to the profile.
  function copilotFile() {
    try { const settings = loadSettings({ dir }); return settings.copilotDb || (settings.profilePath ? path.join(path.dirname(settings.profilePath), 'copilot.db') : null); } catch { return null; }
  }
  function resumesModel() {
    const file = copilotFile();
    // Resume Copilot is an older tool most people never had: missing is only a problem when settings name it.
    let named = null;
    try { named = loadSettings({ dir }).copilotDb || null; } catch { named = null; }
    if (!file || !fs.existsSync(file)) return { rows: [], counts: null, problem: named ? 'Resume Copilot\'s database was not found where settings.json says (copilotDb).' : null };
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
    return { profileOk: !!profile, profileProblem: problem, jobs, runs, shown, setup: setupModel() };
  }
  // Facts read from each posting itself (so nothing on the page is guessed): summary, degree wording, deadline.
  function postingFacts(rows, texts) {
    for (const r of rows) {
      const j = texts.get(r.job_id) || (r.description != null ? r : null);
      r.summary = r.summary || (j ? safeSummary(j) : null);
      const desc = String(j?.description || '');
      r.equiv = /equivalent/i.test(desc.split('\n').filter((l) => /degree/i.test(l)).join(' '));
      r.deadline = /\b(apply by|closing date|application deadline|deadline to apply)\b/i.test(desc);
    }
  }
  // What the detail pane needs about you and the market: your skills and years, today's rank, pay reference, company roles.
  function paneCtx(shownRows) {
    const { profile } = currentProfile();
    let market = null;
    try { const pay = marketModel().pay; if (pay.length) market = { n: pay.length, median: pay[Math.floor(pay.length / 2)].mid }; } catch { /* reference only */ }
    const ranked = shownRows.slice().sort((x, y) => y.score - x.score);
    const openByCo = new Map(store.db.prepare('SELECT company, COUNT(DISTINCT dedupe_key) AS n FROM sourced_jobs WHERE closed_at IS NULL GROUP BY company').all().map((x) => [x.company, x.n]));
    return { mine: profileNames(profile), years: Number.isFinite(Number(profile?.totalYears)) ? Number(profile.totalYears) : null, rank: new Map(ranked.map((x, k) => [x.dedupe_key, k + 1])), shownN: ranked.length, market, openByCo };
  }
  // The listing check for one job, from its signals (see listingSignals).
  const checkOf = (r, sig) => { const c = listingCheck({ ...r, ...sig }, now(), { freshHours: LISTING.todayCheckHours }); return { ghost: c.check, listingNote: c.note }; };
  // Today's shown jobs shaped like board rows (undecided first, then saved).
  function todayRows(today) {
    const keys = today.shown.map((r) => r.dedupe_key);
    const slugs = new Map(keys.length ? store.db.prepare('SELECT j.dedupe_key k, e.slug FROM sourced_jobs j JOIN employers e ON e.id = j.employer_id WHERE j.dedupe_key IN (SELECT value FROM json_each(?))').all(JSON.stringify(keys)).map((x) => [x.k, x.slug]) : []);
    const signals = listingSignals(store.db, keys, now());
    const rows = today.shown.map((r) => ({ ...r, action: r.action?.action || null, why: [], employer_slug: slugs.get(r.dedupe_key) || null,
      ...checkOf(r, signals.get(r.dedupe_key)) }));
    postingFacts(rows, new Map());
    return rows;
  }
  // A job page re-checks its posting when the last check is over an hour old (a check that cannot
  // finish in time leaves the job as it was). Returns true when a check was recorded.
  // One check per job at a time: a reload or a second tab waits for the one already running. A
  // check that takes too long is recorded as unverified, so the hourly limit applies to it too.
  const inFlight = new Map();
  async function recheckOnOpen(job) {
    if (!checkJob || !job || job.closed_at || !job.url) return false;
    const age = job.checked_at ? Date.parse(now()) - Date.parse(job.checked_at) : Infinity;
    if (age < JOB_RECHECK_MS) return false;
    if (!inFlight.has(job.id)) {
      let timer;
      const run = Promise.race([
        Promise.resolve().then(() => checkJob(job)).catch(() => null),
        new Promise((resolve) => { timer = setTimeout(() => resolve({ state: 'unverified', reason: 'The posting took too long to open' }), JOB_CHECK_MS); }),
      ]).then((verdict) => {
        if (!verdict?.state) return false;
        try { store.recordCheck(job.id, verdict, now()); return true; } catch { return false; }
      }).finally(() => { clearTimeout(timer); inFlight.delete(job.id); });
      inFlight.set(job.id, run);
    }
    return inFlight.get(job.id);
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
    // "I applied" on Today after "Tailor and download": the page names the copy, and it is the résumé sent.
    const tunedId = typeof body.tunedId === 'string' && /^[a-f0-9]{16}$/.test(body.tunedId) ? body.tunedId : null;
    const used = action === 'applied' && tunedId ? tuner.markUsedFor(key, tunedId) : null;
    return json(res, 200, { ok: true, id, ...(used ? { resume: used.label || null, resumeError: used.error || null } : {}) });
  }

  async function postJobGone(req, res) {
    const body = await readBody(req);
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (!key || key.length > 500) return json(res, 400, { error: 'which job? (key)' });
    const gone = body.gone !== false;
    const out = store.reportPostingGone(key, { gone, at: now() });
    if (!out.found) return json(res, 404, { error: 'job not found' });
    return json(res, 200, { ok: true, gone: out.gone, changed: out.changed });
  }

  // Work on an application: add a step, set the follow-up, the outcome or its details (recruiter,
  // referral, résumé sent), or add a note. The store validates each field and answers mistakes with a 400 and its reason.
  const APP_OPS = ['step', 'follow_up', 'note', 'outcome', 'people'];
  const optional = (v) => (v === '' || v === undefined ? null : v);
  async function postApplication(req, res) {
    const body = await readBody(req);
    const { id, op } = body;
    if (!APP_OPS.includes(op)) return json(res, 400, { error: typeof op === 'string' ? `unknown change "${op.slice(0, 40)}"` : 'say what to change (op)' });
    if (!Number.isSafeInteger(id) || id < 1) return json(res, 400, { error: 'which application? (id)' });
    const apps = store.applications;
    const at = now();
    if (op === 'step') {
      const step = apps.addStep(id, { name: body.name, date: optional(body.date), time: optional(body.time), parentId: optional(body.parentId), at });
      return json(res, 200, { ok: true, step: step.id });
    }
    // A missing field is a mistake, not "clear it": clearing is an explicit null or blank.
    if (op === 'follow_up' && !('date' in body)) return json(res, 400, { error: 'a follow-up needs a date (blank clears it)' });
    if (op === 'outcome' && !('outcome' in body)) return json(res, 400, { error: 'say the outcome (blank is waiting)' });
    if (op === 'follow_up' && body.done !== undefined && typeof body.done !== 'boolean') return json(res, 400, { error: 'done is true or false' });
    if (op === 'follow_up') apps.setFollowUp(id, optional(body.date), { text: body.text === undefined ? undefined : optional(body.text), done: body.done === true, at });
    else if (op === 'note') apps.addNote(id, body.text, { at });
    else if (op === 'outcome') apps.setOutcome(id, optional(body.outcome), { at });
    else apps.setPeople(id, { recruiter: body.recruiter, referral: body.referral, resume: body.resume, at });
    return json(res, 200, { ok: true });
  }

  // Bring in what you marked Applied in Resume Copilot (read-only there; idempotent here).
  async function postImport(req, res) {
    await readBody(req);
    const { rows, problem } = copilotApplied(copilotFile());
    if (problem) return json(res, 400, { error: problem });
    return json(res, 200, { ok: true, ...importCopilot(store, rows, { at: now() }) });
  }

  // An application you made somewhere Clearlist never saw: company, role, an optional link and the day.
  async function postNewApplication(req, res) {
    const body = await readBody(req);
    const text = (v, max, what, required) => {
      if (v == null || v === '') { if (required) throw Object.assign(new Error(`say the ${what}`), { status: 400 }); return null; }
      if (typeof v !== 'string') throw Object.assign(new Error(`the ${what} must be text`), { status: 400 });
      const t = v.replace(/\0/g, '').trim();
      if (!t && required) throw Object.assign(new Error(`say the ${what}`), { status: 400 });
      return t ? Array.from(t).slice(0, max).join('') : null;
    };
    const company = text(body.company, 200, 'company', true);
    const title = text(body.title, 300, 'role', true);
    const link = text(body.url, 2000, 'link', false);
    if (link && !/^https?:\/\/[^\s]+$/i.test(link)) return json(res, 400, { error: 'a link starts with http:// or https://' });
    const day = body.appliedOn == null || body.appliedOn === '' ? localDate(now()) : body.appliedOn;
    if (!isDate(day)) return json(res, 400, { error: 'the day you applied is YYYY-MM-DD' });
    if (day > localDate(now())) return json(res, 400, { error: 'the day you applied cannot be in the future' });
    // Noon local on that day, so the date reads the same in every view.
    const appliedAt = new Date(`${day}T12:00:00`).toISOString();
    const key = `manual:${company.toLowerCase()}|${title.toLowerCase()}`;
    const out = store.applications.start({ dedupeKey: key, source: 'manual', title, company, url: link, appliedAt, at: now() });
    return json(res, 200, { ok: true, id: out.id, created: out.created });
  }

  // ---------- Filters that learn from your choices (matching/traits.js) ----------
  // Your latest decision on each job, with the traits its posting has. Cached until you decide again.
  let decisionCache = null;
  function decisionsWithTraits() {
    const sig = store.db.prepare('SELECT COUNT(*) AS n, MAX(id) AS m FROM user_actions').get();
    const key = `${sig.n}|${sig.m}`;
    if (decisionCache?.key === key) return decisionCache.rows;
    const rows = store.db.prepare(`SELECT a.action, j.description, j.title, j.location, j.loc_class, j.is_remote FROM user_actions a
      JOIN sourced_jobs j ON j.id = COALESCE(a.job_id, (SELECT MIN(id) FROM sourced_jobs s WHERE s.dedupe_key = a.dedupe_key))
      WHERE a.id = (SELECT MAX(id) FROM user_actions b WHERE b.dedupe_key = a.dedupe_key) AND a.action IN ('not_for_me', 'applied', 'saved')`).all()
      .map((r) => ({ action: r.action, traits: traitsOf(r) }));
    decisionCache = { key, rows };
    return rows;
  }
  // The suggestion to show on Today (the strongest pattern), and a filter learned in the last 10 minutes (for Undo).
  function learnModel() {
    let settings;
    try { settings = loadSettings({ dir }); } catch { return { pattern: null, recent: null }; }
    let pattern = null;
    try { pattern = findPatterns(decisionsWithTraits(), { settings })[0] || null; } catch { pattern = null; }
    const { filters } = learnedOf(settings);
    const t = Date.parse(now());
    const recentId = Object.keys(filters).find((id) => filters[id].on && filters[id].at && t - Date.parse(filters[id].at) < 10 * 60000);
    let today = null;
    if (pattern) {
      try {
        // Today's jobs still to decide (decided ones have left Today).
        const keys = store.matchResults().filter((r) => r.status === 'shown').map((r) => r.dedupe_key);
        const acted = store.latestActions(keys);
        const open = keys.filter((k) => { const a = acted.get(k); return !a || a.action === 'saved'; });
        const seen = new Set();
        today = store.jobsByDedupeKeys(open).filter((j) => !seen.has(j.dedupe_key) && seen.add(j.dedupe_key) && traitsOf(j).includes(pattern.id)).length;
      } catch { today = null; }
    }
    return { pattern: pattern && { ...pattern, today }, recent: recentId ? { id: recentId, label: TRAITS[recentId].many, mode: filters[recentId].mode } : null };
  }
  async function postLearned(req, res) {
    const body = await readBody(req);
    const { trait, action } = body;
    if (typeof trait !== 'string' || !Object.hasOwn(TRAITS, trait)) return json(res, 400, { error: 'which pattern? (trait)' });
    if (!['lower', 'hide', 'dismiss', 'undismiss', 'off', 'on', 'undo'].includes(action)) return json(res, 400, { error: 'action is lower, hide, dismiss, undismiss, off, on or undo' });
    let settings;
    try { settings = loadSettings({ dir }); } catch (err) { return json(res, 400, { error: err.message.replace(/^.*?settings\.json: /, '') }); }
    const { filters, dismissed } = learnedOf(settings);
    const at = now();
    // "at" marks when a filter was first learned: only a brand-new one offers Undo (which removes it).
    if (action === 'lower' || action === 'hide') filters[trait] = filters[trait] ? { ...filters[trait], mode: action, on: true } : { mode: action, on: true, at };
    else if (action === 'dismiss') { if (!dismissed.includes(trait)) dismissed.push(trait); delete filters[trait]; }
    else if (action === 'undismiss') { const i = dismissed.indexOf(trait); if (i >= 0) dismissed.splice(i, 1); }
    else if (action === 'undo') {
      if (!filters[trait] || !filters[trait].at || Date.parse(at) - Date.parse(filters[trait].at) > 10 * 60000) return json(res, 400, { error: 'only a filter learned in the last few minutes can be undone; switch it off in Settings instead' });
      delete filters[trait];
    } else if (!filters[trait]) return json(res, 400, { error: 'there is no learned filter for that' });
    else filters[trait] = { ...filters[trait], on: action === 'on' };
    const saved = saveSettings({ learnedFilters: { filters, dismissed } }, { dir });
    try {
      const active = currentProfile();
      if (!active.profile) throw new Error(active.problem);
      const r = rematch({ store, settings: saved, profile: active.profile, now: now() });
      rescorer.remember(active.profile);
      return json(res, 200, { ok: true, shown: r.saved ? r.shown : null });
    } catch (err) {
      return json(res, 200, { ok: true, shown: null, warning: `Saved, but jobs were not re-checked: ${err.message}` });
    }
  }
  // Settings: each learned filter with how many jobs it kept off Today in the latest run.
  function learnedForSettings(settings) {
    const { filters, dismissed } = learnedOf(settings);
    const kept = {};
    try {
      for (const r of store.matchResults()) for (const by of new Set(r.rejected_by || [])) if (String(by).startsWith('learned:')) kept[by.slice(8)] = (kept[by.slice(8)] || 0) + 1;
    } catch { /* counts are optional */ }
    return { minPasses: MIN_PASSES, filters: Object.entries(filters).map(([id, f]) => ({ id, label: TRAITS[id].label, mode: f.mode, on: f.on, count: kept[id] || 0 })), dismissed: dismissed.map((id) => ({ id, label: TRAITS[id].label })) };
  }

  // ---------- Your profile, owned and edited in Clearlist (roadmap 4.1 / 4.2) ----------
  const profiles = profileStore({ dir });
  // What a profile would do to your jobs: score every open job with it, as the daily run would.
  function scoreWith(profile, settings, jobs) {
    return runMatching(jobs, profile, { now: now(), rejectRules: settings.rejectRules, showAt: settings.matching.showAt, learned: activeLearned(settings) });
  }
  function effectOf(draft) {
    const edited = profiles.apply(draft); // a mistake in the draft is answered before any scoring
    return compareProfiles(profiles.current(), edited);
  }
  /** What switching from one profile to another would do to your open jobs. */
  function compareProfiles(from, to) {
    const settings = loadSettings({ dir });
    const jobs = store.openJobs({ locClasses: ALL_LOCATIONS, maxAgeDays: 90 });
    const before = scoreWith(from, settings, jobs);
    const after = scoreWith(to, settings, jobs);
    const was = new Map(before.rows.map((r) => [r.dedupeKey, r]));
    const info = new Map(jobs.map((j) => [j.dedupe_key, j]));
    const row = (r) => ({ title: info.get(r.dedupeKey)?.title || '', company: info.get(r.dedupeKey)?.company || '', from: was.get(r.dedupeKey)?.score ?? null, to: r.score });
    const joined = after.rows.filter((r) => r.status === 'shown' && was.get(r.dedupeKey)?.status !== 'shown').map(row).sort((a, b) => b.to - a.to);
    const left = after.rows.filter((r) => r.status !== 'shown' && was.get(r.dedupeKey)?.status === 'shown').map(row).sort((a, b) => a.to - b.to);
    const delta = (r) => r.score - (was.get(r.dedupeKey)?.score ?? r.score);
    const up = after.rows.filter((r) => delta(r) > 0), down = after.rows.filter((r) => delta(r) < 0);
    return { jobs: after.rows.length, shownBefore: before.counts.shown, shownAfter: after.counts.shown, joined: joined.slice(0, 8), joinedN: joined.length, left: left.slice(0, 8), leftN: left.length, up: up.length, down: down.length,
      biggest: up.concat(down).sort((a, b) => Math.abs(delta(b)) - Math.abs(delta(a))).slice(0, 5).map(row) };
  }
  async function postProfile(req, res, action) {
    const body = await readBody(req);
    // Built from your résumé: the file editor is closed, so there is one place to change each thing.
    let src = 'file';
    try { src = loadSettings({ dir }).profileSource; } catch { src = 'file'; }
    if (src === 'resume') return json(res, 409, { error: 'your profile is built from your résumé: change skills in Résumés, and the rest in What you want' });
    if (action === 'adopt') return json(res, 200, { ok: true, ...profiles.adopt({ at: now() }) });
    if (action === 'preview') return json(res, 200, { ok: true, effect: effectOf(body.draft) });
    let saved;
    if (action === 'save') {
      if (body.note != null && typeof body.note !== 'string') return json(res, 400, { error: 'a note must be text' });
      saved = profiles.save(body.draft, { note: body.note || null, at: now() });
    } else {
      saved = profiles.restore(body.version, { at: now() });
    }
    // Saved: rescore today's jobs with it, so Today and the scores follow at once.
    try {
      // Rescore with the profile in use: the saved file, unless your résumé is in use instead.
      const active = currentProfile();
      const r = rematch({ store, settings: loadSettings({ dir }), profile: active.profile || saved.profile, now: now() });
      return json(res, 200, { ok: true, version: saved.version, shown: r.saved ? r.shown : null });
    } catch (err) {
      return json(res, 200, { ok: true, version: saved.version, shown: null, warning: `Saved, but jobs were not re-checked: ${err.message}` });
    }
  }

  // ---------- Tune résumé (hidden page; server/tune) ----------
  // Its files live in <data>/tune, apart from the job store: the daily run never reads or writes them.
  const aiOpts = () => {
    try {
      const a = loadSettings({ dir }).ai || {};
      return {
        ...(a.provider ? { provider: a.provider } : {}),
        ...(a.model ? { model: a.model } : {}),
        ...(a.baseUrl ? { baseUrl: a.baseUrl } : {}),
      };
    } catch { return {}; }
  };
  const tuner = tuneService({ dir, store, now, settings: () => { try { return loadSettings({ dir }); } catch { return {}; } }, llm: (o) => llmFactory({ ...aiOpts(), ...o }) });
  // Building and editing résumés (the Résumés tab): one workshop per bank folder, so an AI step's
  // progress survives between requests. A new bank starts in the data folder (or settings.resumeDir).
  const workshops = new Map();
  /** Open postings with a description: what gaps, wording and match numbers are measured on. */
  function openPostings() {
    try { return store.db.prepare('SELECT COUNT(*) AS n FROM sourced_jobs WHERE closed_at IS NULL AND description IS NOT NULL').get().n; } catch { return null; }
  }
  function shop() {
    const where = bankWhere();
    if (!workshops.has(where)) workshops.set(where, resumeWorkshop({ dir: where, llm: (o) => llmFactory({ ...aiOpts(), ...o }), propose, draft, suggest, terms: (targets, bank) => postingTerms(store.db, targets, vocabFor(bank)),
      postings: () => store.db.prepare('SELECT title, company, description, dedupe_key FROM sourced_jobs WHERE closed_at IS NULL AND description IS NOT NULL AND length(description) > 200').all(), now: () => new Date(now()) }));
    return workshops.get(where);
  }
  async function postResume(req, res, op) {
    // A Word file comes as base64: 2 MB of it is a long résumé.
    const body = await readBody(req, op === 'upload' ? 2 * 1024 * 1024 : op === 'notes' || op === 'sharpen-posting' ? TUNE_BODY : MAX_BODY);
    const w = shop();
    if (op === 'goals') w.setGoals({ roles: body.roles, notes: body.notes });
    else if (op === 'identity') w.setIdentity({ name: body.name, headline: body.headline, contact: body.contact, availability: body.availability });
    else if (op === 'skill') return json(res, 200, { ok: true, ...w.addSkill({ term: body.term, roleId: body.roleId, text: body.text, often: body.often }) });
    else if (op === 'role') w.setRole(typeof body.id === 'string' ? body.id : '', { start: body.start, end: body.end, sections: body.sections });
    else if (op === 'fact') w.setFact(body.id, body.decision);
    else if (op === 'line') w.setLine(body.id, body.decision, { force: body.force === true });
    else if (op === 'reword') return json(res, 200, { ok: true, ...w.reword(body.id, body.text) });
    else if (op === 'page') w.approve(body.track);
    else if (op === 'notes') return json(res, 200, { ok: true, ...w.addNotes(body.text) });
    else if (op === 'suggestion') w.dropSuggestion(body.name);
    else if (op === 'show-skill') return json(res, 200, { ok: true, ...w.showSkill(body.track, body.term) });
    else if (op === 'show-skills') return json(res, 200, { ok: true, ...w.showSkills(body.track, body.terms) });
    else if (op === 'dismiss-gap') w.dismissGap(body.term);
    else if (op === 'answer') return json(res, 200, { ok: true, run: w.answerQuestions(body.answers) });
    else if (op === 'reread-answer') return json(res, 200, { ok: true, run: w.rereadAnswer(typeof body.id === 'string' ? body.id : '') });
    else if (op === 'skip-question') w.skipQuestion(typeof body.id === 'string' ? body.id : '');
    else if (op === 'run') return json(res, 200, { ok: true, run: w.start(body.kind, { name: body.name, targets: body.targets, replace: typeof body.replace === 'string' ? body.replace : null, track: typeof body.track === 'string' ? body.track : null, files: body.kind === 'sharpen' && Array.isArray(body.lineIds) ? body.lineIds : null }) });
    else if (op === 'sharpen-decide') return json(res, 200, { ok: true, ...(await w.sharpen.decide(String(body.track || ''), { proposal: body.proposal, flag: body.flag, decision: body.decision })) });
    else if (op === 'sharpen-answer') return json(res, 200, { ok: true, ...w.sharpen.answer(String(body.track || ''), body.gap, body.text) });
    else if (op === 'sharpen-posting') return json(res, 200, { ok: true, ...w.sharpen.posting(String(body.track || ''), body.text) });
    else if (op === 'upload') return json(res, 200, { ok: true, ...w.upload({ text: body.text, docx: body.docx }) });
    else if (op === 'confirm-all') return json(res, 200, { ok: true, ...w.confirmAll() });
    return json(res, 200, { ok: true });
  }
  const TUNE_BODY = 256 * 1024; // a pasted posting (up to 60,000 characters) as UTF-8 JSON
  // No text with a job: tune its saved posting (Today's picker sends only the job and the base).
  const tuneArgs = (body) => {
    const jobKey = typeof body.job === 'string' && body.job ? body.job : null;
    let text = body.text;
    if (text === undefined && jobKey) {
      text = tuner.job(jobKey)?.description;
      if (!String(text || '').trim()) throw Object.assign(new Error('this posting has no description saved; open the job and paste it there'), { status: 400 });
    }
    return { baseId: typeof body.base === 'string' ? body.base : '', text, jobKey };
  };
  function tuneModel(params) {
    const { bases, problem } = tuner.bases();
    const job = params.get('job') ? tuner.job(params.get('job')) : null;
    const rec = job ? tuner.recommend(job.key) : null;
    const baseId = bases.some((b) => b.id === params.get('base')) ? params.get('base') : rec?.best?.id || bases[0]?.id || null;
    let result = null;
    let error = params.get('job') && !job ? 'That job is not in Clearlist; paste its description instead.'
      : job && !job.description.trim() ? 'This posting has no description saved; paste it below.' : null;
    if (job && baseId && job.description.trim()) {
      try { const r = tuner.run({ baseId, text: job.description }); result = { base: r.base, report: r.report, job }; } catch (err) { error = err.message; }
    }
    let sent = [];
    try { sent = tuner.sent(); } catch { /* the list is optional */ }
    return { bases, problem, job, baseId, text: job?.description || '', result, error, sent };
  }
  // Applications: which base résumé fits each open one (from its saved posting when Clearlist has
  // it, else the title), nearest included, as a.pick. Optional: a résumé problem just shows none.
  function applicationResumes(apps) {
    try {
      const open = apps.filter((a) => a.outcome == null || a.outcome === 'offer').slice(0, 60);
      const desc = store.db.prepare('SELECT description FROM sourced_jobs WHERE id = ?');
      const rows = open.map((a) => ({ dedupe_key: `app:${a.id}`, title: a.title, company: a.company, description: a.sourced_id ? desc.get(a.sourced_id)?.description || '' : '' }));
      // Nothing to match on (no title and no saved posting) would make "the nearest" arbitrary.
      const recs = tuner.recommendMany(rows.filter((r) => String(r.title || '').trim() || r.description.trim()), { nearest: true });
      for (const a of open) a.pick = recs.get(`app:${a.id}`) || null;
    } catch { /* optional */ }
  }
  // The job page's Résumé panel: the best-fitting base, tuned for this posting. Never throws:
  // a résumé problem must not take the job page down.
  function resumePanel(key) {
    try {
      const job = tuner.job(key);
      if (!job) return null;
      const { bases, problem } = tuner.bases();
      const rec = bases.length ? tuner.recommend(key) : null;
      const baseId = rec?.best?.id || bases[0]?.id || null;
      let result = null;
      let error = null;
      if (baseId && job.description.trim()) {
        try { const r = tuner.run({ baseId, text: job.description }); result = { base: r.base, report: r.report, job }; } catch (err) { error = err.message; }
      }
      return { rec, bases, baseId, job, result, error, problem };
    } catch {
      return null;
    }
  }
  async function postTune(req, res, op) {
    const body = await readBody(req, op === 'run' || op === 'save' || op === 'brief' || op === 'tailor' ? TUNE_BODY : MAX_BODY);
    if (op === 'pairing') {
      tuner.setPairing(body.job, body.resume, body.decision);
      return json(res, 200, { ok: true });
    }
    if (op === 'used') return json(res, 200, { ok: true, ...tuner.markUsed(body.id) });
    // Old claims can only be dropped now; adding a skill happens in Résumés › Add a skill.
    if (op === 'claim') { if (body.have !== false) return json(res, 410, { error: 'add it in Résumés as a fact instead' }); const s = tuner.setClaim(body.text, false); return json(res, 200, { ok: true, claimed: s.claimed.length }); }
    const a = tuneArgs(body);
    if (op === 'save') return json(res, 200, { ok: true, ...tuner.save(a) });
    if (op === 'tailor') return json(res, 200, { ok: true, ...(await tuner.tailor({ baseId: a.baseId, jobKey: a.jobKey, text: typeof body.text === 'string' ? body.text : null })) });
    if (op === 'brief') { const b = tuner.run(a); return json(res, 200, { ok: true, html: renderTuneBrief({ base: b.base, report: b.report }) }); }
    if (op === 'preview') {
      const r = tuner.run(a);
      if (!r.report.checks.ok) return json(res, 400, { error: 'Safety check failed: cannot preview.' });
      const prev = docxPreview(r.bytes, { scope: 'dpt' });
      return json(res, 200, { ok: true, html: prev.html, css: prev.css, changes: r.report.applied.length });
    }
    const r = tuner.run(a);
    return json(res, 200, { ok: true, html: renderTuneResult({ base: r.base, report: r.report, job: a.jobKey ? tuner.job(a.jobKey) : null }) });
  }
  // A .docx download: the bytes as an attachment, with an ASCII file name and the UTF-8 one.
  function sendDocx(res, bytes, name) {
    // Recruiters and screeners look for the person's name in the file name: "Sam Sample - Backend QA.docx" (never "tailored" or "tuned").
    name = String(name || 'Resume.docx')
      .replace(/\s+tailored(?=\s+-|\.docx$)/gi, '')
      .replace(/\s+-\s+tuned(?=\.docx$)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    let who = '';
    try { who = String(shop().state().identity?.name || '').replace(/[^\w .'&-]+/g, '').trim(); } catch { who = ''; }
    if (who && !name.toLowerCase().includes(who.toLowerCase())) name = `${who} - ${name}`;
    res.writeHead(200, { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
    res.end(bytes);
  }

  async function postSettings(req, res) {
    const body = await readBody(req);
    const patch = {};
    if (body.rejectRules !== undefined) patch.rejectRules = body.rejectRules;
    if (body.showAt !== undefined) patch.matching = { showAt: body.showAt };
    if (body.ai !== undefined) patch.ai = body.ai;
    let settings;
    try {
      settings = saveSettings(patch, { dir });
    } catch (err) {
      return json(res, 400, { error: err.message.replace(/^.*?settings\.json: /, '') });
    }
    const active = currentProfile();
    const profile = active.profile;
    if (!profile) return json(res, 200, { ok: true, shown: null, warning: `Saved, but jobs were not re-checked: ${active.problem}` });
    let r;
    try {
      r = rematch({ store, settings, profile, now: now() });
      rescorer.remember(profile);
    } catch (err) {
      return json(res, 200, { ok: true, shown: null, warning: `Saved, but re-checking failed: ${err.message}` });
    }
    if (!r.saved) return json(res, 200, { ok: true, shown: null, warning: 'Saved, but there were no open jobs to re-check yet.' });
    return json(res, 200, { ok: true, shown: r.shown });
  }

  handler.rescorer = rescorer;
  // In-process only (never served): headers for a valid session, for tests and local tools.
  handler.csrfHeaders = () => csrf.headers();
  return handler;
  async function handler(req, res) {
    try {
      if (!hosts.has(req.headers.host)) return send(res, 403, 'text/plain', 'forbidden');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'POST') {
        if (!origins.has(req.headers.origin)) return send(res, 403, 'text/plain', 'forbidden');
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin') return send(res, 403, 'text/plain', 'forbidden');
        if (!csrf.verify(req)) return send(res, 403, 'text/plain', 'This page is out of date: reload it and try again.');
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, 'text/plain', 'JSON only');
        if (url.pathname === '/api/action') return await postAction(req, res);
        if (url.pathname === '/api/job/gone') return await postJobGone(req, res);
        if (url.pathname === '/api/settings') return await postSettings(req, res);
        if (url.pathname === '/api/application') return await postApplication(req, res);
        if (url.pathname === '/api/applications/import') return await postImport(req, res);
        if (url.pathname === '/api/applications/new') return await postNewApplication(req, res);
        if (url.pathname === '/api/profile/wants') return await postWants(req, res);
        if (url.pathname === '/api/profile/source') return await postSource(req, res);
        const pm = url.pathname.match(/^[/]api[/]profile[/](adopt|preview|save|restore)$/);
        if (pm) return await postProfile(req, res, pm[1]);
        if (url.pathname === '/api/learned') return await postLearned(req, res);
        const tm = url.pathname.match(/^[/]api[/]tune(?:[/](save|tailor|pairing|used|brief|claim|preview))?$/);
        if (tm) return await postTune(req, res, tm[1] || 'run');
        const rm = url.pathname.match(/^[/]api[/]resume[/](goals|identity|role|skill|fact|line|reword|page|notes|run|upload|confirm-all|suggestion|show-skill|show-skills|dismiss-gap|answer|reread-answer|skip-question|sharpen-decide|sharpen-answer|sharpen-posting)$/);
        if (rm) { const out = await postResume(req, res, rm[1]); rescorer.request('résumé'); return out; }
        return send(res, 404, 'text/plain', 'not found');
      }
      if (req.method !== 'GET') return send(res, 405, 'text/plain', 'method not allowed');
      // Another site may link here (a top-level navigation), but may not load our pages into its own
      // (<img>, <script>, fetch): that would let it run our heavier pages or the posting re-check.
      const site = req.headers['sec-fetch-site'];
      const fromElsewhere = site === 'cross-site' || site === 'same-site';
      if (fromElsewhere && req.headers['sec-fetch-mode'] !== 'navigate') return send(res, 403, 'text/plain', 'forbidden');
      if (FONTS.has(url.pathname)) {
        if (!fontCache.has(url.pathname)) fontCache.set(url.pathname, fs.readFileSync(FONTS.get(url.pathname)));
        res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return res.end(fontCache.get(url.pathname));
      }
      if (url.pathname === '/api/resume/run') { const r = shop().run; return json(res, 200, { ok: true, run: r ? { ...r, message: redactSecrets(r.message) } : null }); }
      const bm = url.pathname.match(/^[/]resumes[/]base[/]([a-z0-9-]{1,80})$/);
      if (bm) {
        const b = tuner.bases().bases.find((x) => x.id === bm[1]);
        if (!b) return send(res, 404, 'text/plain', 'No final résumé with that name.');
        return sendDocx(res, b.bytes, `${b.name}.docx`);
      }
      const fm = url.pathname.match(/^[/]tune[/](file|rebuild)[/]([a-f0-9]{16})$/);
      if (fm) {
        if (fm[1] === 'file') {
          const t = tuner.temp(fm[2]);
          if (!t) return send(res, 404, 'text/plain', 'That tuned copy is gone (copies last 7 days, or until marked used). Tune it again.');
          return sendDocx(res, t.bytes, t.meta.fileName || 'Resume.docx');
        }
        try { const r = tuner.rebuild(fm[2]); return sendDocx(res, r.bytes, r.fileName); } catch (err) { return send(res, err.status || 500, 'text/plain', err.status ? `Can't rebuild: ${err.message}` : 'internal error'); }
      }
      const nonce = crypto.randomBytes(16).toString('base64');
      const status = runStatus({ dir, now: now() });
      // Every page carries the CSRF token for its session; the first page view starts the session.
      const session = csrf.session(req, { issue: !fromElsewhere });
      const html = (body) => send(res, 200, 'text/html; charset=utf-8', withToken(body, csrf.token(session.id)), nonce, session.setCookie ? { 'set-cookie': session.setCookie } : {});
      const t = now();
      // Today and Done need the store. The nav counts on other pages are a nicety: a store problem
      // must not take down Settings, where the problem may need fixing.
      const needsToday = url.pathname === '/' || url.pathname === '/done';
      let today = null;
      if (needsToday) today = todayModel();
      else if (url.pathname !== '/api/status') { try { today = todayModel(); } catch { today = null; } }
      // Applications: the open ones count in the nav; the page lists them all.
      let apps = null;
      try { apps = store.applications ? store.applications.list() : null; } catch { apps = null; }
      const openApps = apps ? apps.filter((a) => a.outcome == null || a.outcome === 'offer').length : null;
      const page = { status, nonce, now: t, nav: today ? { ...today.nav, applied: openApps } : null };
      if (url.pathname === '/') {
        const allRows = todayRows(today);
        const tf = todayQuery(url.searchParams);
        const ageCounts = ageCountsOf(allRows, t);
        let rows = tf.days > 0
          ? allRows.filter((r) => { const a = daysAgo(r.posted_at || r.first_seen_at, t); return a != null && a <= tf.days; })
          : allRows;
        if (tf.sort === 'new') {
          const fresh = (r) => (checkedWithin(r, t, LISTING.todayCheckHours) ? 0 : 1);
          rows = [...rows].sort((a, b) => (Boolean(a.action) ? 1 : 0) - (Boolean(b.action) ? 1 : 0)
            || (daysAgo(a.posted_at || a.first_seen_at, t) ?? 9999) - (daysAgo(b.posted_at || b.first_seen_at, t) ?? 9999)
            || fresh(a) - fresh(b)
            || b.score - a.score);
        }
        // Follow-ups due today or earlier on open applications, overdue first (roadmap 3.3).
        const day = localDate(t);
        const due = (apps || []).filter((a) => (a.outcome == null || a.outcome === 'offer') && a.follow_up_on && a.follow_up_on <= day)
          .sort((x, y) => x.follow_up_on.localeCompare(y.follow_up_on) || x.id - y.id);
        // Which base résumé fits each card (optional: a résumé problem shows no line). Matching reads
        // each whole posting, so only the first 40 cards get one; Today rarely holds more.
        // Each card gets a résumé picker beside Apply: the best fit chosen (the nearest when none fits).
        let bases = [];
        let claims = [];
        try {
          bases = tuner.bases().bases.map(({ id, name }) => ({ id, name }));
          const recs = tuner.recommendMany(rows.slice(0, 40), { nearest: true });
          for (const r of rows) r.pick = recs.get(r.dedupe_key) || null;
        } catch { bases = []; }
        return html(renderTodayFocus({
          ...page,
          rows,
          ctx: { ...paneCtx(allRows), bases, claims, claimable: true },
          counts: today.counts,
          due,
          learn: learnModel(),
          setup: setupCard(setupModel()),
          filter: { ...tf, ageCounts, totalShown: allRows.length },
        }));
      }
      if (url.pathname === '/done') return html(renderDone({ ...page, done: today.done, saved: today.shown.filter((r) => r.action?.action === 'saved'), decidedEarlier: today.decidedEarlier }));
      if (url.pathname === '/filtered') return html(renderFiltered({ ...page, ...filteredModel() }));
      if (url.pathname === '/settings') {
        // A broken settings.json must not take down the page: show the problem and the defaults.
        // Saving is refused until the file is fixed or deleted (it may hold settings we cannot see).
        let settings;
        let profileProblem = null;
        try {
          settings = loadSettings({ dir });
          const active = currentProfile();
          const rs = rescorer.state();
          profileProblem = active.problem || (active.fallback ? `Using your profile file because: ${active.fallback.reason}` : null) || (rs.problem ? `Today was not re-checked after your last change (${rs.problem}); it will be at the next change or the daily run.` : null);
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
        return html(renderSettings({ ...page, rules: settings.rejectRules, showAt: settings.matching.showAt, ai: settings.ai, levels: LEVELS, profileProblem, hiddenBy, learned: learnedForSettings(settings) }));
      }
      if (url.pathname.startsWith('/job/')) {
        const key = decodePath(url.pathname.slice(5));
        let m = key == null ? null : jobByKey(store.db, key);
        if (!m) return send(res, 404, 'text/plain', 'job not found');
        // Only our own pages trigger the outbound re-check: never a link from another site.
        if (!fromElsewhere && await recheckOnOpen(m.job)) m = jobByKey(store.db, key) || m;
        return html(renderJob({ ...page, model: { ...m, summary: safeSummary(m.job) }, resume: resumePanel(key) }));
      }
      if (url.pathname === '/jobs') {
        const query = boardQuery(url.searchParams);
        const { rows: jobRows } = jobBoard(store.db);
        const signals = listingSignals(store.db, jobRows.map((r) => r.dedupe_key), t);
        const model = boardModel(jobRows.map((r) => ({ ...r, ...signals.get(r.dedupe_key) })), query, t);
        // Pay for the rows on screen only (summaries read the whole posting).
        const texts = jobTexts(store.db, model.list.map((r) => r.job_id));
        postingFacts(model.list, texts);
        model.ctx = paneCtx(model.all.filter((r) => r.status === 'shown'));
        // Old "I have this" claims no longer count: a skill you have is a fact you add in Résumés.
        return html(renderJobsBoard({ ...page, query, model }));
      }
      if (url.pathname === '/companies') return html(renderCompanies({ ...page, model: companies(store.db), coverage: coverage(store.db), query: coverageQuery(url.searchParams) }));
      if (url.pathname.startsWith('/company/')) {
        const slug = decodePath(url.pathname.slice(9));
        const m = slug == null ? null : companyBySlug(store.db, slug);
        if (!m) return send(res, 404, 'text/plain', 'company not found');
        return html(renderCompany({ ...page, model: m }));
      }
      if (url.pathname === '/profile') return html(renderProfile({ ...page, model: profileModel() }));
      if (url.pathname === '/profile/from-resume') return html(renderProfilePreview({ ...page, model: profilePreviewModel() }));
      if (url.pathname === '/profile/wants') return html(renderWants({ ...page, model: wantsModel() }));
      if (url.pathname === '/resumes/match') {
        // null = couldn't tell (still reading, or an error): never shown as done.
        let versions = null, gaps = null, wording = null, problem = null, reading = false;
        try {
          const w = shop(); const st = w.state(); const g = w.grade();
          // A background regrade means the grade in hand may predate your last change.
          reading = (!g || w.regrading()) && st.tracks.length > 0;
          const bank = loadBank(bankWhere()); const tools = bankTools(bank); const backing = backingOf(bank);
          versions = st.tracks.map((t) => { const gr = g?.tracks?.[t.id] || null; return { id: t.id, name: t.name, final: Boolean(t.ok && t.approved), grade: gr ? { ...gr, leftOut: offerLeftOut(gr.leftOut, tools, backing) } : null }; });
          gaps = g && !reading ? gapQuestions(g, versions, { dismissed: st.dismissedGaps || [], ...tools }).length : null;
        } catch (err) { problem = err.message; }
        let wordingWaits = false;
        try { const q = tuner.pairingQueue(); wordingWaits = Boolean(q.noVersions); wording = wordingWaits ? null : q.rows.length + (q.more || 0); } catch { wording = null; }
        return html(renderMatch({ ...page, model: { versions, gaps, wording, wordingWaits, problem, reading, postings: openPostings() } }));
      }
      if (url.pathname === '/resumes/wording') {
        let model = { rows: [], postings: 0, problem: null };
        try { model = { ...tuner.pairingQueue(), problem: null }; } catch (err) { model.problem = err.message; }
        return html(renderWording({ ...page, model }));
      }
      if (url.pathname === '/resumes/gaps') {
        let questions = [], roles = [], versions = [], problem = null, dismissedAny = false, asked = [], running = false;
        try {
          const w = shop(); const st = w.state();
          roles = st.roles.filter((r) => r.status === 'confirmed');
          versions = st.tracks.map((t) => ({ id: t.id, name: t.name }));
          const g = w.grade();
          if (!g && versions.length) problem = 'Still reading your job postings: reload in a few seconds. If this stays, your job list has no postings for these versions yet.';
          questions = gapQuestions(g, versions, { dismissed: st.dismissedGaps || [], ...bankTools(loadBank(bankWhere())) });
          dismissedAny = (st.dismissedGaps || []).length > 0;
          asked = st.interview || [];
          running = st.run?.state === 'running';
        } catch (err) { problem = err.message; }
        return html(renderGaps({ ...page, model: { questions, roles, problem, dismissedAny, asked, running } }));
      }
      if (url.pathname === '/resumes/add-skill') {
        let roles = [], problem = null;
        try { roles = shop().state().roles.filter((r) => r.status === 'confirmed'); } catch (err) { problem = err.message; }
        const term = String(url.searchParams.get('term') || '').slice(0, 80);
        return html(renderAddSkill({ ...page, model: { term, back: backPath(url.searchParams.get('back')), roles, problem, claim: String(url.searchParams.get('claim') || '').slice(0, 500) || null } }));
      }
      if (url.pathname === '/insights') return html(renderInsights({ ...page, model: insightsModel() }));
      if (url.pathname === '/applications') {
        if (!apps) apps = store.applications.list(); // a store problem shows as an error here, not as "no applications"
        const copilot = copilotApplied(copilotFile());
        applicationResumes(apps);
        let versions = [];
        try { versions = tuner.versions(); } catch { versions = []; }
        let results = null;
        try { results = resultsByVersion(apps, versions); } catch { results = null; }
        return html(renderApplications({ ...page, model: { apps, versions, results, copilot: { pending: copilot.problem ? 0 : copilotPending(store, copilot.rows).length } } }));
      }
      // The step-by-step builder was replaced by versions beside your original.
      if (url.pathname === '/resumes/build') { res.writeHead(302, { location: '/resumes' }); return res.end(); }
      if (url.pathname === '/resumes/original') {
        let state = null, original = null, problem = null;
        try { const w = shop(); state = w.state(); original = w.original(); } catch (err) { problem = err.message; }
        return html(renderOriginal({ ...page, model: { state, original, problem } }));
      }
      const pm = url.pathname.match(/^[/]resumes[/]preview[/]([a-z0-9-]{1,80})$/);
      if (pm) {
        const lib = tuner.library();
        const tr = lib.tracks.find((x) => x.id === pm[1] && x.model);
        if (!tr) return send(res, 404, 'text/plain', 'No résumé version with that name.');
        const tracks = lib.tracks.filter((x) => x.model).map((x) => ({ id: x.id, name: x.name }));
        return html(renderDocxPreviewPage({
          ...page,
          model: {
            title: tr.name,
            subtitle: 'Native 8.5" × 11" US Letter .docx layout preview — exact font sizes, margins, tabs, and line spacing.',
            backHref: '/resumes',
            backLabel: 'Résumés',
            downloadHref: tr.ok ? `/resumes/base/${encodeURIComponent(tr.id)}` : null,
            editHref: `/resumes/version/${encodeURIComponent(tr.id)}`,
            tracks,
            currentId: tr.id,
            bytes: buildDocx(tr.model),
            badge: tr.ok ? 'Final' : 'In review',
          },
        }));
      }
      const tpm = url.pathname.match(/^[/]tune[/]preview[/]([a-f0-9]{16})$/);
      if (tpm) {
        const temp = tuner.temp(tpm[1]);
        if (temp) {
          return html(renderDocxPreviewPage({
            ...page,
            model: {
              title: String(temp.meta.fileName || 'Résumé copy').replace(/\s+tailored(?=\s+-|\.docx$)/gi, '').replace(/\s+-\s+tuned(?=\.docx$)/gi, ''),
              subtitle: 'Tuned 8.5" × 11" US Letter .docx copy.',
              backHref: '/resumes',
              backLabel: 'Résumés',
              downloadHref: `/tune/file/${tpm[1]}`,
              editHref: null,
              bytes: temp.bytes,
              badge: 'Tuned copy',
            },
          }));
        }
        try {
          const r = tuner.rebuild(tpm[1]);
          return html(renderDocxPreviewPage({
            ...page,
            model: {
              title: r.fileName || 'Sent résumé copy',
              subtitle: 'Rebuilt word-for-word from the copy you sent.',
              backHref: '/resumes',
              backLabel: 'Résumés',
              downloadHref: `/tune/rebuild/${tpm[1]}`,
              editHref: null,
              bytes: r.bytes,
              badge: 'Sent copy',
            },
          }));
        } catch (err) {
          return send(res, err.status || 404, 'text/plain', err.status ? `Can't preview: ${err.message}` : 'That tuned copy is gone.');
        }
      }
      const vm = url.pathname.match(/^[/]resumes[/]version[/]([a-z0-9-]{1,80})$/);
      if (vm) {
        let cmp;
        try { cmp = shop().compare(vm[1]); } catch (err) { if (err.status === 404) return send(res, 404, 'text/plain', 'No version with that name.'); throw err; }
        let grade = null, reviews = {}; try { grade = shop().grade(); } catch { grade = null; }
        try { reviews = shop().reviews(); } catch { reviews = {}; }
        let roles = []; try { roles = (shop().state().roles || []).filter((r) => r.status === 'confirmed'); } catch { roles = []; }
        return html(renderVersion({ ...page, model: { cmp, run: shop().run, grade, review: reviews[cmp.track.id] || null, sharpen: (() => { try { return shop().sharpen.view(cmp.track.id); } catch { return null; } })(), roles } }));
      }
      if (url.pathname === '/resumes') {
        // Each part is optional: a résumé-bank or Resume Copilot problem shows on its own part.
        let library = { tracks: [], claimed: [], problem: null };
        try { library = tuner.library(); } catch (err) { library.problem = err.message; }
        let sent = [];
        try { sent = tuner.sent(); } catch { sent = []; }
        let original = null, toConfirm = 0, readAny = false, suggested = [], canSuggest = false, run = null, identity = null, progress = {};
        try { const w = shop(); original = w.original(); const st = w.state(); identity = st.identity; readAny = st.facts.length + st.roles.length > 0; suggested = st.suggested || []; canSuggest = st.facts.filter((f) => f.status === 'confirmed').length > 1;
          const byId = new Map(st.lines.map((l) => [l.id, l]));
          for (const t of st.tracks) progress[t.id] = { words: t.words, total: t.lineIds.length, todo: t.lineIds.filter((id) => { const l = byId.get(id); return !l || l.status !== 'approved' || l.stale; }).length }; toConfirm = st.facts.filter((f) => f.status === 'proposed').length + st.roles.filter((r) => (r.status || 'proposed') === 'proposed').length; run = w.run ? { ...w.run } : null; } catch { /* shown as no original */ }
        let grade = null, reviews = {}; try { grade = shop().grade(); } catch { grade = null; }
        try { reviews = shop().reviews(); } catch { reviews = {}; }
        let results = null;
        try { results = resultsByVersion(store.applications.list(), library.tracks.map((t) => ({ id: t.id, name: t.name, track: t.track }))); } catch { results = null; }
        return html(renderResumes({ ...page, model: { library, sent, copilot: resumesModel(), original, toConfirm, readAny, suggested, canSuggest, run, identity, progress, grade, reviews, results } }));
      }
      if (url.pathname === '/tune') return html(renderTune({ ...page, model: tuneModel(url.searchParams) }));
      if (url.pathname === '/welcome') return html(renderWelcome({ ...page, model: welcomeModel() }));
      if (url.pathname === '/api/status') return json(res, 200, status);
      return send(res, 404, 'text/plain', 'not found');
    } catch (err) {
      return json(res, err.status || 500, { error: err.status ? err.message : 'internal error' });
    }
  };
}
