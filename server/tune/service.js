// What the hidden Tune résumé page needs: the base résumés, a tuned copy for a job, approvals,
// "Mark as used" (a small record + the application's Résumé sent line) and "Rebuild copy".
import fs from 'node:fs';
import path from 'node:path';
import { loadBank } from '../resume/facts.js';
import { trackPage, matchJob } from '../resume/tracks.js';
import { buildDocx } from './build.js';
import { tune, baseText, pairingsFor, previewPair } from './tuner.js';
import { tailorForJob, TAILOR_MODEL } from './tailor.js';
import { tuneFiles, sha256 } from './store.js';
import { SetupError } from '../resume/claude.js';

export const TEXT_MAX = 60000; // a long posting is ~15 KB
const LABEL_MAX = 120; // the Résumé sent field's limit (server/sourcing/applications.js)
// Short names for the résumé agent's tracks, as they read in Résumé sent; others use the track name.
const SHORT = { 'backend-qa-integration-t': 'Backend QA', 'application-support': 'App Support', 'environment-release-supp': 'Junior SRE' };
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

/** The one line for an application's Résumé sent field: base, its hash, and the wording used. */
export function resumeSentLabel(baseName, sha, swaps) {
  const head = `${baseName} [${sha.slice(0, 6)}]`;
  if (!swaps.length) return `${head} (unchanged)`;
  const items = swaps.map((s) => `${s.job} (${s.resume ?? 'added'})`); // added: a skill you said you have
  for (let n = items.length; n >= 0; n -= 1) {
    const line = `${head} + ${swaps.length} wording: ${items.slice(0, n).join(', ')}${n < items.length ? `${n ? ', ' : ''}…` : ''}`;
    if (line.length <= LABEL_MAX) return line;
  }
  return Array.from(`${head} + ${swaps.length} wording`).slice(0, LABEL_MAX).join('');
}

/**
 * Where the résumé agent keeps its bank: settings.resumeDir, CLEARLIST_RESUME_DIR, the data folder
 * itself, or a clearlist-resume folder beside it (the agent's usual home). The first with a bank wins.
 */
import { bankDir } from '../active-profile.js';
export { bankDir };

const list = (xs) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : xs.join(', '));
/**
 * Why the matcher picked this résumé, in plain lines from its own numbers: the title against the
 * track's target roles, the required tools it has, the ones it has but doesn't show, and the next
 * closest résumé. The matcher's cautions (its reasons) come first.
 */
export function explain(best, next, name = (id) => id) {
  if (!best) return [];
  // A title that is not a clean match is already one of the matcher's cautions; only a match is added.
  const out = best.titleHit === 1 ? ['The job title is one of this résumé\'s target roles'] : [];
  const must = best.held + best.dontHave.length;
  if (must) out.push(`You have ${best.held} of the ${must} tools the posting requires${best.dontHave.length ? `; missing ${list(best.dontHave)}` : ''}`);
  if (best.notOnPage?.length) out.push(`This résumé doesn't show ${list(best.notOnPage)}, though you have it: say so in a cover note`);
  if (next) out.push(`Next closest: ${name(next.trackId)}`);
  return out;
}

export function tuneService({ dir, store, now = () => new Date().toISOString(), settings = () => ({}), env = process.env, llm = null }) {
  const files = tuneFiles(dir, now);

  // The bank and its final pages, cached on bank.json's size and mtime plus the day (trackPage
  // takes the date). Every job page and Today load reads them, and each base builds a .docx.
  let cache = null;
  function loaded() {
    let where;
    try { where = bankDir({ dir, settings: settings(), env }); } catch { where = null; }
    if (!where) return { bank: null, bases: [], problem: 'No résumé yet. Start in Résumés: upload yours, and confirm what Clearlist reads from it.' };
    let key;
    try {
      const st = fs.statSync(path.join(where, 'resume', 'bank.json'));
      key = `${path.resolve(where)}|${st.size}|${st.mtimeMs}|${String(now()).slice(0, 10)}`;
    } catch (err) { return { bank: null, bases: [], problem: err.message }; }
    if (cache?.key === key) return cache.value;
    let bank;
    try { bank = loadBank(where); } catch (err) { return { bank: null, bases: [], problem: err.message, broken: true }; }
    const out = [];
    for (const t of bank.tracks || []) {
      let page;
      try { page = trackPage(bank, t.id, { now: new Date(now()) }); } catch { continue; }
      if (!page.ok) continue; // only pages you approved as a whole, unchanged since
      const bytes = buildDocx(page.model);
      out.push({ id: t.id, name: SHORT[t.id] || t.name, track: t.name, bytes, sha: sha256(bytes) });
    }
    const value = { bank, bases: out, problem: out.length ? null : 'The résumé bank has no final pages yet (approve a track\'s lines, then the page).' };
    cache = { key, value };
    return value;
  }

  /** Final résumé-agent pages as .docx bases: [{ id, name, track, bytes, sha }], or a problem. */
  function bases() {
    const { bases: out, problem } = loaded();
    return { bases: out, problem };
  }

  /**
   * Which base résumé fits a job, from the résumé agent's track matcher: only final pages are
   * ranked. Returns { verdict, why, best: { id, name }, ranking } or null; never throws.
   */
  function recommendFor(row, l = loaded()) {
    if (!row || !l.bank || !l.bases.length) return null;
    try {
      const ready = new Set(l.bases.map((b) => b.id));
      const m = matchJob(l.bank, { title: row.title || '', company: row.company || '', text: row.description || '' }, { now: new Date(now()), ready });
      const name = (id) => l.bases.find((b) => b.id === id)?.name || id;
      const ranking = m.ranking.map((r) => ({ id: r.trackId, name: name(r.trackId), score: r.score, dontHave: r.dontHave }));
      const best = m.best ? { id: m.best.trackId, name: name(m.best.trackId) } : null;
      // The matcher's cautions first (as sentences), then its numbers; "you lack N of M" is the
      // same count as the tools line, so it is left to that line.
      const ex = explain(m.best, m.ranking[1], name);
      const cautions = (m.reasons || []).filter((r) => !(/^you lack /.test(r) && ex.some((e) => e.includes('tools the posting requires'))))
        .map((r) => r.charAt(0).toUpperCase() + r.slice(1));
      return { verdict: m.verdict, why: [...cautions, ...ex], best, ranking };
    } catch {
      return null;
    }
  }
  /** recommendFor a stored job by its key. */
  const recommend = (key) => recommendFor(job(key));
  /**
   * One bank load for many rows ({ dedupe_key, title, company, description }): a Map of key to
   * { id, name, verdict, fits }. By default only jobs the matcher says fit, so a Today card never
   * names a résumé for a job none of them suits; { nearest: true } also keeps the nearest for the rest.
   */
  function recommendMany(rows, { nearest = false } = {}) {
    const l = loaded();
    const out = new Map();
    if (!l.bank || !l.bases.length) return out;
    for (const r of rows) {
      const rec = recommendFor(r, l);
      const fits = /^apply/.test(rec?.verdict || '');
      if (rec?.best && (fits || nearest)) out.set(r.dedupe_key, { id: rec.best.id, name: rec.best.name, verdict: rec.verdict, fits, why: rec.why.slice(0, 5) });
    }
    return out;
  }
  const baseById = (id) => {
    const { bases: all, problem } = bases();
    const b = all.find((x) => x.id === id);
    if (!b) throw bad(problem || 'pick one of your base résumés');
    return b;
  };

  /** The job behind a key: its text and the open application, or null. */
  function job(key) {
    if (typeof key !== 'string' || !key || key.length > 500) return null;
    const row = store.db.prepare(`SELECT id, dedupe_key, title, company, description FROM sourced_jobs WHERE dedupe_key = ? ORDER BY (closed_at IS NULL) DESC, id LIMIT 1`).get(key);
    if (!row) return null;
    let app = null;
    try { app = store.applications.openFor(key); } catch { app = null; }
    return { key: row.dedupe_key, id: row.id, title: row.title, company: row.company, description: row.description || '', application: app ? { id: app.id, resume: app.resume || null } : null };
  }

  const textOf = (text) => {
    if (typeof text !== 'string' || !text.trim()) throw bad('paste the job description');
    if (text.length > TEXT_MAX) throw bad(`the job description is over ${TEXT_MAX} characters`);
    return text.replace(/\0/g, '');
  };

  /** Tune a base for a job description with today's approvals. Nothing is written. */
  function run({ baseId, text }) {
    const base = baseById(baseId);
    const jdText = textOf(text);
    const out = tune({ base: base.bytes, jdText, approvals: { ...files.approvals(), claimed: [] } });
    return { base, jdText, ...out };
  }

  /** Keep a tuned copy for download (temp, 7 days); returns its id and file name. */
  function save({ baseId, text, jobKey = null }) {
    const r = run({ baseId, text });
    if (!r.report.checks.ok) throw bad(`the copy failed its safety check: ${[...r.report.checks.problems, ...r.report.checks.unexpectedWords.map((w) => `unexpected word "${w}"`)].join('; ')}`, 409);
    const j = jobKey ? job(jobKey) : null;
    const swaps = r.report.applied.map((a) => ({ job: a.jobSays, resume: a.youSay }));
    const name = fileName(r.base.name, j?.company);
    const id = files.saveTemp(r.bytes, r.base.bytes, { baseId: r.base.id, baseName: r.base.name, sha: r.base.sha, copySha: sha256(r.bytes), jobKey: j?.key || null, company: j?.company || null, swaps, jdText: r.jdText, fileName: name });
    return { id, swaps, fileName: name };
  }
  /**
   * Tailor for this job: Haiku re-ranks the chosen final page for the job's saved posting, choosing only
   * among lines you approved (tailor.js); then the usual approved swaps apply and the copy is checked and
   * kept for download like any tuned copy. If its plan breaks a rule, the page stays in its own order.
   */
  const tailoring = new Set();
  // The one way to make a copy for a job: tailored when the tailoring agent answers, otherwise your
  // page as approved (with matching wording), and `fallback` says why. Both pass the same checks.
  // `text`, when given, is the posting as you pasted it on the page (a saved one cut short); else the saved one.
  async function tailor({ baseId, jobKey, text = null }) {
    if (!llm) return tailorOnce({ baseId, jobKey, text, fallback: 'tailoring is not set up here' });
    const key = `${baseId}|${jobKey}`;
    if (tailoring.size >= 2 || tailoring.has(key)) throw bad('already tailoring; wait for it to finish', 429);
    tailoring.add(key);
    try { return await tailorOnce({ baseId, jobKey, text }); } finally { tailoring.delete(key); }
  }
  async function tailorOnce({ baseId, jobKey, text = null, fallback = null }) {
    const l = loaded();
    if (!l.bank) throw bad(l.problem || 'no résumé bank');
    const base = baseById(baseId);
    const saved = job(jobKey);
    if (!saved) throw bad('that job is not in your list', 404);
    const j = typeof text === 'string' && text.trim() ? { ...saved, description: text } : saved;
    if (!String(j.description || '').trim()) throw bad('this posting has no description saved; open the job and paste it there');
    let client = null, plan = null;
    if (!fallback) {
      try {
        client = llm({ model: TAILOR_MODEL, capUsd: 0.5 });
        let refused = false, why = null;
        ({ plan, refused, why } = await tailorForJob({ bank: l.bank, trackId: base.id, job: j, llm: client, now: new Date(now()) }));
        if (refused) fallback = `the tailoring agent's order broke a page rule twice (${why}), so your approved order is kept`;
      } catch (err) {
        // Not signed in or not installed is something to fix, not a reason to send an untailored copy.
        if (err instanceof SetupError) throw bad(String(err.message), 503);
        plan = null; fallback = `the tailoring agent didn't answer (${String(err.message || err).slice(0, 200)})`;
      }
    }
    const bytes = plan ? buildDocx(plan.model) : base.bytes;
    const jdText = textOf(j.description);
    const out = tune({ base: bytes, jdText, approvals: { ...files.approvals(), claimed: [] } });
    if (!out.report.checks.ok) throw bad(`the copy failed its safety check: ${[...out.report.checks.problems, ...out.report.checks.unexpectedWords.map((w) => `unexpected word "${w}"`)].join('; ')}`, 409);
    const swaps = out.report.applied.map((a) => ({ job: a.jobSays, resume: a.youSay }));
    // The tailored page is this copy's base: the Résumé sent record names it as tailored internally, while the downloaded .docx file name stays clean.
    const baseName = plan ? `${base.name} tailored` : base.name;
    const name = fileName(base.name, j.company);
    const id = files.saveTemp(out.bytes, bytes, { baseId: plan ? `${base.id}-tailored` : base.id, baseName, sha: sha256(bytes), copySha: sha256(out.bytes), jobKey: j.key, company: j.company || null, swaps, jdText, fileName: name, tailored: Boolean(plan), tailoredFrom: plan ? base.sha : null });
    return { id, fileName: name, swaps, tailored: Boolean(plan), changes: plan ? plan.changes : [], moved: plan?.moved || 0, swapped: plan?.swapped || [], fallback, usage: client?.spent || 0, billing: client?.billing || null };
  }
  const fileName = (baseName, company) => {
    const cleanBase = String(baseName || 'Resume').replace(/\s+tailored$/i, '').trim() || 'Resume';
    const raw = company ? `${cleanBase} - ${company}` : cleanBase;
    return raw.replace(/[^\w .()&-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) + '.docx';
  };

  /**
   * Mark a downloaded copy as the one you sent: keep a small record (job, base name + sha256, the
   * swaps used, the job text), fill the application's Résumé sent line, and delete the copy.
   */
  function markUsed(id) {
    const t = files.temp(id);
    if (!t) throw bad('that tuned copy is gone (copies last 7 days); tune and download it again', 404);
    const { meta } = t;
    if (sha256(t.base) !== meta.sha || sha256(t.bytes) !== meta.copySha) throw bad('that tuned copy was changed on disk; tune and download it again', 409);
    const baseFile = files.keepBase(meta.baseId, t.base);
    const label = resumeSentLabel(meta.baseName, meta.sha, meta.swaps);
    const j = meta.jobKey ? job(meta.jobKey) : null;
    // The record first: a Résumé sent line must always have a record behind it, or it can't be rebuilt.
    const rec = files.addRecord({ id: files.newId(), at: now(), jobKey: meta.jobKey, jobId: j?.id ?? null, title: j?.title ?? null, company: j?.company ?? meta.company ?? null,
      applicationId: j?.application?.id ?? null, base: meta.baseName, baseId: meta.baseId, baseFile, baseSha256: meta.sha, copySha256: meta.copySha, swaps: meta.swaps, label, jobText: meta.jdText });
    files.removeTemp(id);
    let filled = false;
    if (j?.application) { store.applications.setPeople(j.application.id, { resume: label, at: now() }); filled = true; }
    return { record: rec.id, label, filled };
  }

  /**
   * "I applied" on Today right after "Tailor and download": that copy (named by the page that downloaded
   * it, and only if it was made for this job) becomes the one you sent (see markUsed). Never
   * throws: { error } when it can't, so the decision still stands and the page can say why.
   */
  function markUsedFor(jobKey, id) {
    try {
      const t = files.temp(id);
      if (!t) return { error: 'that tuned copy is gone (copies last 7 days); fill Résumé sent on Applications' };
      if (t.meta.jobKey !== jobKey) return { error: 'that tuned copy was made for another job' };
      return markUsed(id);
    } catch (err) { return { error: err.message }; }
  }

  /** The exact copy a record describes, rebuilt from the kept base + job text + recorded swaps, and verified. */
  function rebuild(recordId) {
    const rec = typeof recordId === 'string' && /^[a-f0-9]{16}$/.test(recordId) ? files.record(recordId) : null;
    if (!rec) throw bad('no such record', 404);
    const bytes = files.base(rec.baseFile);
    if (!bytes) throw bad('the saved base résumé for this record is missing', 409);
    if (sha256(bytes) !== rec.baseSha256) throw bad('the saved base résumé changed on disk; this copy cannot be rebuilt exactly', 409);
    const out = tune({ base: bytes, jdText: rec.jobText, pairs: rec.swaps.filter((s) => s.resume != null), added: rec.swaps.filter((s) => s.resume == null).map((s) => s.job) });
    const got = out.report.applied.map((a) => `${a.jobSays}|${a.youSay}`).sort();
    const want = rec.swaps.map((s) => `${s.job}|${s.resume}`).sort();
    if (got.join('\n') !== want.join('\n')) throw bad(`the rebuilt copy differs from what was sent (${got.join(', ') || 'no swaps'} vs ${want.join(', ') || 'no swaps'})`, 409);
    if (rec.copySha256 && sha256(out.bytes) !== rec.copySha256) throw bad('the rebuilt copy is not byte-for-byte the one that was sent', 409);
    return { bytes: out.bytes, fileName: fileName(rec.base, rec.company), record: rec };
  }

  /** Records, newest first, without the job text. */
  const sent = () => files.records().reverse().map(({ jobText, ...r }) => r);

  const setClaim = (text, have) => files.setClaim(text, have);
  /**
   * The Résumés tab: every track as it reads (final pages and drafts, a draft marked with why it
   * isn't final), whether it can be tuned and downloaded, plus the skills you said you have.
   */
  function library() {
    const l = loaded();
    let claimed = [];
    try { claimed = files.approvals().claimed.filter((c) => c && typeof c.text === 'string' && c.text.trim()); } catch { claimed = []; }
    if (!l.bank) return { tracks: [], claimed, problem: l.problem };
    const tracks = (l.bank.tracks || []).filter((t) => t && t.id).map((t) => {
      const name = SHORT[t.id] || t.name || t.id;
      t = { ...t, targets: Array.isArray(t.targets) ? t.targets.filter((x) => typeof x === 'string') : [] };
      const base = l.bases.find((b) => b.id === t.id);
      try {
        const p = trackPage(l.bank, t.id, { preview: true, now: new Date(now()) });
        return { id: t.id, name, track: t.name, targets: t.targets || [], ok: Boolean(base), problems: p.ok ? [] : [...p.problems, ...(p.pageApproved ? [] : ['the page is not approved as a whole yet'])], model: p.model, sha: base?.sha || null };
      } catch (err) { return { id: t.id, name, track: t.name, targets: t.targets || [], ok: false, problems: [err.message], model: null, sha: null }; }
    });
    return { tracks, claimed, problem: null };
  }
  /** Every version's names, final or not, from the cached load (no page previews): [{ id, name, track, ok }]. Never throws. */
  function versions() {
    try {
      const l = loaded();
      if (!l.bank) return [];
      const ready = new Set((l.bases || []).map((b) => b.id));
      return (l.bank.tracks || []).filter((t) => t && t.id).map((t) => ({ id: String(t.id), name: String(SHORT[t.id] || t.name || t.id), track: t.name ? String(t.name) : '', ok: ready.has(t.id) }));
    } catch { return []; }
  }

  /**
   * Posting wording beside yours that real postings would use with your final versions and that you
   * haven't decided yet, most used first: decide them once, and tailoring uses them on every job.
   * Reads the newest open postings with a description; nothing is changed.
   */
  // The queue reads hundreds of postings: kept until a version, a decision or the job list changes.
  let queueMemo = null;
  function pairingQueue({ limit = 10, postings = 300 } = {}) {
    const l = loaded();
    // A bank that can't be read is an error, not "nothing to decide"; no final version yet is its own state.
    if (l.broken) throw new SetupError(l.problem);
    const all = l.bases;
    if (!all.length) return { rows: [], postings: 0, noVersions: true };
    const approvals = files.approvals();
    // A re-read posting or a job reopened in the same sync moves last_seen_at or the id sum.
    const latest = store.db.prepare('SELECT COUNT(*) AS n, MAX(id) AS top, SUM(id) AS ids, MAX(last_seen_at) AS seen FROM sourced_jobs WHERE closed_at IS NULL').get();
    const memoKey = JSON.stringify([all.map((b) => b.sha), sha256(Buffer.from(JSON.stringify([approvals.approved, approvals.declined]))), latest.n, latest.top, latest.ids, latest.seen, limit, postings]);
    if (queueMemo?.key === memoKey) return queueMemo.value;
    const value = computeQueue(all, approvals, { limit, postings });
    queueMemo = { key: memoKey, value };
    return value;
  }
  function computeQueue(all, approvals, { limit, postings }) {
    const jobs = store.db.prepare(`SELECT description FROM sourced_jobs WHERE closed_at IS NULL AND description IS NOT NULL AND length(description) > 200 ORDER BY COALESCE(posted_at, first_seen_at) DESC LIMIT ?`).all(postings);
    const texts = all.map((b) => { try { return { name: b.name, bytes: b.bytes, text: baseText(b.bytes) }; } catch { return null; } }).filter(Boolean);
    const byKey = new Map();
    const previews = new Map(); // base|pair -> what tune() would write there, or null
    let read = 0;
    for (const j of jobs) {
      let jd; try { jd = textOf(j.description); } catch { continue; }
      read += 1;
      const seen = new Set(); // once per posting, however many versions use the pair
      for (const b of texts) {
        for (const p of pairingsFor(b.text, jd, approvals)) {
          if (p.status !== 'pending') continue;
          const k = `${p.jobSays.toLowerCase()}|${p.youSay.toLowerCase()}`;
          const pk = `${b.name}|${k}`;
          if (!previews.has(pk)) { let after = null; try { after = previewPair(b.bytes, p.jobSays, p.youSay); } catch { after = null; } previews.set(pk, after); }
          if (!previews.get(pk)) continue; // tune() could not place it on this version: not worth deciding here
          const row = byKey.get(k) || { jobSays: p.jobSays, youSay: p.youSay, kind: p.kind, postings: 0, versions: new Set(), preview: previews.get(pk) };
          row.versions.add(b.name);
          if (!seen.has(k)) { seen.add(k); row.postings += 1; }
          byKey.set(k, row);
        }
      }
    }
    const rows = [...byKey.values()].map((r) => ({ ...r, versions: [...r.versions] })).sort((a, b) => b.postings - a.postings || a.jobSays.localeCompare(b.jobSays));
    return { rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit), postings: read };
  }

  return { pairingQueue, setClaim, library, versions, bases, recommend, recommendMany, job, run, save, tailor, markUsed, markUsedFor, rebuild, sent, temp: files.temp, setPairing: files.setPairing, approvals: files.approvals, cleanup: files.cleanup };
}
