// The résumé agent behind a screen (the Résumés tab's Build and Edit pages). The same steps as
// scripts/resume-agent.mjs, the same rules: facts are confirmed against your notes, every line is
// approved by you, a changed wording is a new line, and a page is final only when you approve it
// as a whole. The two AI steps (reading notes into facts, drafting lines) run in the background
// under the bank lock with a cost cap, and report what they spent.
import { headerOf } from './header.js';
import { gapKey, gapQuestions, bankTools } from './gaps.js';
import { askQuestions } from './interview.js';
import fs from 'node:fs';
import path from 'node:path';
import { loadBank, saveBank, setStatus, quoteProblems, metadataProblems, conflicts, shapeProblems, excludedTools, squash, usable } from './facts.js';
import { addLine, setLineStatus, approvalProblem, checkLine } from './lines.js';
import { trackPage, approvePage } from './tracks.js';
import { pageWords, PAGE_WORDS } from './agent.js';
import { estimateLines, PAGE_LINES } from '../tune/build.js';
import { STEPS } from '../daily/run-status.js';
import { gradeVersions, gradeVersionsAsync } from './grade.js';
import { reviewTrack, saveReview, loadReviews, reviewKey } from './review.js';
import { unzip, partsOf } from '../tune/docx.js';
import { lemma, vocabFor, verbLevel } from './vocab.js';
import { findTools, namedTools } from './checks.js';
import { aiMode } from './llm.js';
import { sharpenShop } from './sharpen-shop.js';

const HEADING = /^\s*(summary|profile|professional summary|about me|objective|skills|technical skills|core skills|key skills|skills (?:&|and) tools|technical proficiencies|tools|experience|work experience|professional experience|relevant experience|work history|career history|employment|employment history|education|education (?:&|and) certifications|certifications|licenses (?:&|and) certifications|training|projects|volunteer experience)\s*:?\s*$/i;
const SECTION_OF = (h) => (/skill|tools|proficienc/i.test(h) ? 'skills' : /experience|employment|history/i.test(h) ? 'experience' : /summary|profile|about|objective/i.test(h) ? 'summary' : /education|certif|licen|training/i.test(h) ? 'education' : /project/i.test(h) ? 'projects' : 'other');
const normText = (s) => String(s).toLowerCase().replace(/^[-*\u2022\s]+/, '').replace(/[^a-z0-9#+%]+/g, ' ').trim();
/** Your original résumé as lines, each tagged with the section it sits under ('other' before the first heading). */
export function originalLines(text) {
  let sec = 'other';
  return String(text).split(/\r?\n/).map((t) => t.trim()).filter(Boolean).map((t, n) => {
    if (HEADING.test(t)) { sec = SECTION_OF(t.replace(/:\s*$/, '').trim()); return { n, text: t, heading: true, section: sec }; }
    return { n, text: t, heading: false, section: sec };
  });
}

/**
 * The visible text of a Word file, one line per paragraph, tables and text boxes included (a cell's
 * paragraphs are lines too): tabs become spaces, line breaks new lines, and hidden runs are left out,
 * so nothing you can't see on the page can become part of your "original".
 */
export function docxText(documentXml) {
  const out = [];
  for (const p of String(documentXml).match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || []) {
    let line = '';
    for (const r of p.match(/<w:r[\s>][\s\S]*?<\/w:r>/g) || []) {
      if (/<w:vanish\s*\/>|<w:vanish\s+w:val="(?:1|true|on)"/.test(r)) continue;
      for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\s*\/>/g)) {
        if (m[2] === 'tab') line += ' ';
        else if (m[2]) line += '\n';
        else line += m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

// Words that carry no claim, so a line can use them without your original saying them.
const FILLER = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'for', 'to', 'with', 'by', 'at', 'as', 'or', 'from', 'into', 'across', 'via', 'using', 'while', 'their', 'its', 'my', 'our', 'is', 'was', 'were', 'be', 'that', 'this', 'each', 'every', 'per', 'who', 'which', 'them', 'it', 'through', 'tools', 'skills', 'technologies']);
// The same word in another form (cut / cutting, tracked / tracks) is not a new word; numbers must match exactly.
const stem = (p) => (/\d/.test(p) ? p : lemma(p));
/** A line's words, each marked when it (any length, numbers too) is not among the allowed words. */
function markAgainst(text, allowed) {
  const ok = new Set([...allowed].map(stem));
  return String(text).split(/(\s+)/).filter((w) => w !== '').map((w) => {
    const k = normText(w);
    return { w, added: Boolean(k) && k.split(' ').some((p) => p && !FILLER.has(p) && !ok.has(stem(p))) };
  });
}

/** A note line as a person wrote it, without its markdown: bold marks, bullets, numbering, headings. */
export const cleanNote = (s) => String(s).replace(/\*\*|__/g, '').replace(/^\s*(?:#+\s+|[-*\u2022]\s+|\d+[.)]\s+)/, '').replace(/\s+/g, ' ').trim();

const keyWords = (s) => new Set(normText(s).split(' ').filter((p) => p && !FILLER.has(p)).map(stem));
/** How much two lines share, 0 to 1: shared key words over the longer line's. */
function overlap(a, b) {
  const x = keyWords(a), y = keyWords(b);
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.max(1, x.size, y.size);
}

/** Word-level changes from an earlier line to a new one: [{ w, op: 'same' | 'add' | 'del' }]. */
export function diffWords(before, after) {
  const A = String(before).split(/\s+/).filter(Boolean), B = String(after).split(/\s+/).filter(Boolean);
  const k = (w) => normText(w) || w;
  const L = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = k(A[i]) === k(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    if (k(A[i]) === k(B[j])) { out.push({ w: B[j], op: 'same' }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ w: A[i++], op: 'del' });
    else out.push({ w: B[j++], op: 'add' });
  }
  while (i < A.length) out.push({ w: A[i++], op: 'del' });
  while (j < B.length) out.push({ w: B[j++], op: 'add' });
  return out;
}

const R = (dir, ...p) => path.join(dir, 'resume', ...p);
export const sourcesFile = (dir) => R(dir, 'sources.json');
export const lockFile = (dir) => R(dir, 'bank.lock');
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

/** True if a process with this pid is running. */
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const LOCK_MAX_MS = 2 * 60 * 60 * 1000; // no paid run takes two hours

/** Refuse a change while a paid run holds the bank; a lock left by a run that died is cleared. */
export function assertUnlocked(dir, note = () => {}) {
  if (!fs.existsSync(lockFile(dir))) return;
  let lock = {};
  try { lock = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8') || '{}'); } catch { lock = {}; }
  const age = Date.now() - fs.statSync(lockFile(dir)).mtimeMs;
  const held = lock.pid ? alive(lock.pid) && age < LOCK_MAX_MS : age < 10000; // an empty lock is a run just starting
  if (held) throw bad(`an AI run (process ${lock.pid || '?'}, started ${Math.round(age / 1000)} s ago) is updating the résumé bank; wait for it to finish, or if it isn't running, delete ${lockFile(dir)}`, 409);
  fs.rmSync(lockFile(dir), { force: true });
  note('cleared a lock left by a run that stopped early');
}
export async function withLock(dir, fn, note) {
  assertUnlocked(dir, note);
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
  try { return await fn(); } finally { fs.rmSync(lockFile(dir), { force: true }); }
}

/**
 * What the checks say about a line now. A line still waiting for your decision is checked again, so a
 * fixed false alarm stops showing on lines written before the fix (approving checks again anyway); an
 * approved line keeps what you accepted. If the check itself fails, what was stored is shown.
 */
function checksOf(bank, l, now) {
  const stored = { errors: l.checks?.errors || [], flags: l.checks?.flags || [] };
  if (l.status !== 'proposed') return stored;
  try { const c = checkLine(bank, l, now); return { errors: c.errors || [], flags: c.flags || [] }; } catch { return stored; }
}

/** The notes files facts are quoted from. None yet is []; a damaged list is refused, never silently replaced. */
export function knownSources(dir) {
  let raw;
  try { raw = fs.readFileSync(sourcesFile(dir), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  let list;
  try { list = JSON.parse(raw); } catch { list = null; }
  if (!Array.isArray(list) || list.some((f) => typeof f !== 'string')) throw bad(`${sourcesFile(dir)} is not a list of notes files; fix or restore it before going on`, 409);
  return list;
}
/** The notes files as { name: text }; a missing one is skipped (its facts can't be confirmed until it's back). */
export function readSources(files) {
  const out = {};
  for (const f of files) { try { out[path.basename(f)] = fs.readFileSync(f, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; } }
  return out;
}

/** A line's words split into plain and added (not in the facts it cites), so additions stand out. */
export function markedWords(bank, line) {
  const facts = new Map(bank.facts.map((f) => [f.id, f]));
  const key = (w) => w.toLowerCase().replace(/[^a-z0-9#+%]/g, '');
  if (!(line.factIds || []).length) return line.text.split(/(\s+)/).filter((w) => w !== '').map((w) => ({ w, added: false })); // nothing cited to compare with
  const known = new Set((line.factIds || []).flatMap((id) => `${facts.get(id)?.claim || ''} ${facts.get(id)?.source?.quote || ''}`.split(/\s+/).map(key)));
  return line.text.split(/(\s+)/).filter((w) => w !== '').map((w) => { const k = key(w); return { w, added: Boolean(k) && !known.has(k) && k.length >= 4 }; });
}

const NOTES_MAX = 60000;
const lineIdsOf = (t) => [t.headlineId, ...(t.summaryIds || []), ...(t.bulletIds || []), ...(t.skillsIds || [])].filter(Boolean);

/**
 * @param {{ dir: string, llm?: () => object, propose?: Function, draft?: Function, now?: () => Date }} o
 *   dir: the folder holding resume/bank.json. llm/propose/draft are injected so tests need no API.
 */
export function workshop({ dir, llm, propose, draft, suggest = null, terms = null, postings = null, interview = askQuestions, now = () => new Date() }) {
  let graded = null; // { key, at, value }
  let run = null; // the AI step in progress or last finished: { kind, state, message, spent, at }

  function state() {
    const bank = loadBank(dir);
    const sources = readSources(knownSources(dir));
    const quoteBad = new Map(quoteProblems(bank, sources).map((p) => [p.id, p.problem]));
    const roles = new Map(bank.roles.map((r) => [r.id, r]));
    const usedBy = new Map();
    for (const t of bank.tracks || []) for (const id of lineIdsOf(t)) usedBy.set(id, [...(usedBy.get(id) || []), t.id]);
    const facts = bank.facts.map((f) => {
      const meta = metadataProblems(f);
      const role = roles.get(f.roleId);
      return { id: f.id, status: f.status, kind: f.kind, claim: f.claim, quote: f.source?.quote || '', file: f.source?.file || '',
        where: role ? `${role.title}, ${role.employer}` : '', problems: [quoteBad.get(f.id), ...meta.problems].filter(Boolean) };
    });
    const lines = (bank.lines || []).map((l) => ({ id: l.id, kind: l.kind, status: l.status, origin: l.origin, roleId: l.roleId,
      where: roles.get(l.roleId) ? `${roles.get(l.roleId).title}, ${roles.get(l.roleId).employer}` : l.roleId === 'projects' ? 'Projects' : '',
      words: markedWords(bank, l), stale: l.status === 'approved' ? approvalProblem(bank, l, now()) : null,
      ...checksOf(bank, l, now()), tracks: usedBy.get(l.id) || [],
      quotes: (l.factIds || []).map((id) => bank.facts.find((f) => f.id === id)).filter(Boolean).map((f) => ({ id: f.id, quote: f.source?.quote || f.claim })) }));
    const tracks = (bank.tracks || []).map((t) => {
      let p = null;
      try { p = trackPage(bank, t.id, { preview: true, now: now() }); } catch (err) { return { id: t.id, name: t.name, targets: t.targets || [], ok: false, todo: [err.message], lineIds: lineIdsOf(t), approved: false }; }
      return { id: t.id, name: t.name, why: t.why || '', targets: t.targets || [], ok: p.ok, approved: p.pageApproved, todo: p.problems, lineIds: lineIdsOf(t), model: p.model, words: pageWords(bank, t.id, now()) };
    });
    return { identity: bank.identity, goals: bank.goals || { targetRoles: [], notes: '' }, roles: bank.roles, facts, lines, tracks,
      conflicts: conflicts(bank).map((c) => c.problem), notes: knownSources(dir).map((f) => path.basename(f)), run, shape: shapeProblems(bank), dismissedGaps: Array.isArray(bank.dismissedGaps) ? bank.dismissedGaps : [], interview: Array.isArray(bank.interview?.questions) ? bank.interview.questions : [], suggested: Array.isArray(bank.suggested?.list) ? bank.suggested.list.filter((x) => typeof x?.name === 'string' && Array.isArray(x.targets)) : [] };
  }

  // Sharpen (server/resume/sharpen-shop.js): the run slot and notes saving are this workshop's.
  const sharp = sharpenShop({ dir, llm, now, slot: { get run() { return run; }, set run(v) { run = v; } }, lock: (fn) => withLock(dir, fn), addNotes: (t, p) => addNotes(t, p) });

  /** Load, change, save: refused while a paid run holds the bank. */
  function change(fn) {
    assertUnlocked(dir);
    const bank = loadBank(dir);
    const out = fn(bank);
    saveBank(dir, bank);
    return out;
  }

  const setGoals = ({ roles, notes }) => change((bank) => {
    const list = (Array.isArray(roles) ? roles : []).map((r) => String(r).trim()).filter(Boolean).slice(0, 12);
    if (!list.length) throw bad('name at least one role you are aiming for');
    if (list.some((r) => r.length > 120)) throw bad('a role name is at most 120 characters');
    bank.goals = { ...(bank.goals || {}), targetRoles: list, notes: typeof notes === 'string' ? notes.slice(0, 2000) : bank.goals?.notes || '' };
  });

  /** Your name, the default header line and your contact lines, as they go at the top of every page. */
  const setIdentity = ({ name, headline, contact, availability }) => change((bank) => {
    const one = (v, what, max) => { if (typeof v !== 'string' || v.length > max) throw bad(`${what} must be text up to ${max} characters`); return v.replace(/\s+/g, ' ').trim(); };
    const lines = (Array.isArray(contact) ? contact : []).map((c) => one(String(c), 'a contact line', 120)).filter(Boolean).slice(0, 6);
    bank.identity = { ...bank.identity, name: one(name ?? '', 'your name', 80), headlineDefault: headline === undefined ? bank.identity.headlineDefault || '' : one(headline, 'the header line', 160), contact: lines };
    if (availability !== undefined) bank.identity.availability = one(availability, 'the work authorization line', 120);
    if (!bank.identity.name) throw bad('your name goes at the top of every page');
  });

  const OFTEN = ['daily', 'weekly', 'occasionally', 'a few times'];
  /**
   * A skill you say you have used, in your own words, straight from a gap on the version page. Your words
   * are saved as a notes file and become a confirmed fact quoting them, tagged with that one tool, at the
   * lowest verb strength (you did or used it). A rewrite can then use it; nothing is added to a page by this.
   */
  const addSkill = ({ term, roleId, text, often } = {}) => {
    // Everything is checked before anything is written, so a refusal leaves no notes file behind.
    const bank0 = loadBank(dir);
    const vocab = vocabFor(bank0);
    const words = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (words.split(' ').length < 4 || words.length > 300) throw bad('say in a short sentence what you did with it (at least four words)');
    const asked = [...new Set(findTools(String(term || ''), vocab).map((t) => t.canon))];
    if (!asked.length) throw bad('which skill?');
    // "Jenkins or GitHub Actions": whichever one your sentence names, as you used it (not in a "never used" clause).
    const said = new Set(namedTools({ claim: words }, vocab));
    const canon = asked.find((c) => said.has(c));
    if (!canon) throw bad(`name ${asked.join(' or ')} in your sentence, as you would on a résumé`);
    if (!OFTEN.includes(often)) throw bad(`how often: ${OFTEN.join(', ')}`);
    const role = (bank0.roles || []).find((r) => r.id === roleId && r.status === 'confirmed');
    if (!role) throw bad('where did you use it? Pick one of your confirmed jobs or schools');
    const excluded = excludedTools(bank0);
    const touched = [canon, ...(vocab.broader[canon] || []), ...findTools(words, vocab).map((t) => t.canon)];
    const hit = touched.find((t) => excluded.has(t));
    if (hit) throw bad(`your notes say you don't claim ${hit}. Change that on What we read first if it's no longer true.`);
    const strong = words.split(/\s+/).map((w) => w.replace(/[^A-Za-z-]/g, '')).find((w) => verbLevel(w) === 3);
    if (strong) throw bad(`say what you did hands-on: "${strong}" claims leading or owning the work, which belongs in your notes on What we read`);
    const claim = `${words.replace(/[.]+$/, '')} (${often}).`;
    const same = (bank0.facts || []).find((x) => x.status !== 'rejected' && x.roleId === role.id && (squash(x.claim) === squash(claim) || (x.kind !== 'exclusion' && (x.tools || []).includes(canon) && /^skill-/.test(x.source?.file || ''))));
    if (same) return { id: same.id, tool: canon, existed: true };
    const draft = { id: 'F0', status: 'proposed', kind: role.kind === 'education' ? 'education' : 'work', roleId: role.id, claim, verbCeiling: 2, numbers: [], tools: [canon], forbid: [], variants: [], source: { file: 'skill-check.txt', quote: claim } };
    const meta = metadataProblems(draft, vocab);
    const qp = quoteProblems({ facts: [draft] }, { 'skill-check.txt': claim })[0]?.problem || meta.problems[0];
    if (qp) throw bad(`that sentence can't be saved as a fact: ${String(qp).replace(/^F0:?\s*/, '')}`);
    const ceiling = Math.min(2, meta.ceiling || 1); // never stronger than your own verbs, never "led"
    // Write your words, then the fact; if the fact can't be saved, take the words back out.
    const before = fs.existsSync(sourcesFile(dir)) ? fs.readFileSync(sourcesFile(dir)) : null;
    const { file } = addNotes(claim, 'skill');
    try {
      return change((bank) => {
        const n = Math.max(0, ...(bank.facts || []).map((x) => Number(String(x.id).replace(/^F/, '')) || 0)) + 1;
        const fact = { ...draft, id: `F${n}`, verbCeiling: ceiling, source: { file, quote: claim } };
        bank.facts = [...(bank.facts || []), fact];
        setStatus(bank, fact.id, 'confirmed', readSources(knownSources(dir)));
        return { id: fact.id, tool: canon, existed: false };
      });
    } catch (err) {
      try { fs.rmSync(R(dir, 'notes', file), { force: true }); if (before) fs.writeFileSync(sourcesFile(dir), before); } catch { /* best effort */ }
      throw err;
    }
  };

  /**
   * A job's dates (month and year) and the dated sections under it, as you enter them: the AI never sets
   * these. Sections keep their ids (lines point at them); a new one gets an id from its label.
   */
  const setRole = (roleId, { start, end, sections } = {}) => change((bank) => {
    const role = (bank.roles || []).find((r) => r.id === roleId);
    if (!role) throw bad('which job?', 404);
    const ym = (v, what, { required = false } = {}) => {
      if (v === null || v === undefined || v === '') { if (required) throw bad(`${what} needs a month and year`); return null; }
      if (typeof v !== 'string' || !/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(v)) throw bad(`${what} must be a month and year (YYYY-MM)`);
      return v;
    };
    // Not sent = keep. A blank end means "present" only for a job that had no end; a year-only end needs its month.
    const s0 = start === undefined ? role.start : ym(start, 'the start', { required: role.kind !== 'education' });
    if (end === null && /^\d{4}$/.test(role.end || '')) throw bad(`add the month to the end date (${role.end})`);
    const e0 = end === undefined ? role.end : ym(end, 'the end');
    if (s0 && e0 && e0 < s0) throw bad('the end is before the start');
    role.start = s0; role.end = e0;
    if (sections !== undefined) {
      if (!Array.isArray(sections) || sections.length > 6) throw bad('up to 6 sections');
      const used = new Set((bank.lines || []).filter((l) => l.roleId === roleId && l.sectionId).map((l) => l.sectionId));
      const out = [];
      for (const s of sections) {
        const label = typeof s?.label === 'string' ? s.label.replace(/\s+/g, ' ').trim() : '';
        if (!label) { if (s?.id && used.has(s.id)) throw bad(`the section "${(role.sections || []).find((x) => x.id === s.id)?.label || s.id}" has lines: give it a label`); continue; }
        if (label.length > 80) throw bad('a section label is at most 80 characters');
        if (s.id && out.some((x) => x.id === s.id)) throw bad('a section is listed twice');
        const old = s.id ? (role.sections || []).find((x) => x.id === s.id) : null;
        let id = old ? old.id : label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'section';
        for (let i = 2; !old && [...(role.sections || []), ...out].some((x) => x.id === id); i++) id = `${id.replace(/-\d+$/, '')}-${i}`;
        const ss = ym(s.start, `${label}: the start`), se = ym(s.end, `${label}: the end`);
        if (ss && se && se < ss) throw bad(`${label}: the end is before the start`);
        if (se && !ss) throw bad(`${label}: give a start with the end`);
        if (ss && ((s0 && /^\d{4}-\d{2}$/.test(s0) && ss < s0) || (e0 && /^\d{4}-\d{2}$/.test(e0) && (ss > e0 || (se && se > e0))))) throw bad(`${label}: its dates must sit inside the job's`);
        out.push({ id, label, ...(ss ? { start: ss, end: se } : {}) });
      }
      const had = new Set((role.sections || []).map((x) => x.id));
      for (const id of used) if (had.has(id) && !out.some((x) => x.id === id)) throw bad('a section with lines under it can\'t be removed here');
      role.sections = out;
    }
  });

  const setFact = (id, decision) => change((bank) => {
    if (!['confirmed', 'rejected'].includes(decision)) throw bad('decision is confirmed or rejected');
    if (typeof id !== 'string' || !/^(F\d+|role:[\w-]+)$/.test(id)) throw bad('which fact?');
    setStatus(bank, id, decision, decision === 'confirmed' ? readSources(knownSources(dir)) : null);
  });

  const setLine = (id, decision, { force = false } = {}) => change((bank) => {
    // 'proposed' is Undo: the line goes back to waiting for your decision.
    if (!['approved', 'rejected', 'proposed'].includes(decision)) throw bad('decision is approved, rejected or proposed');
    if (typeof id !== 'string' || !/^L\d+$/.test(id)) throw bad('which line?');
    setLineStatus(bank, id, decision, { force: force === true, now: now() });
  });

  /**
   * "Here's what we read" → Confirm everything that checks out: each proposed job, then each proposed
   * fact whose quote is word for word in your files. Anything that fails its check stays for you.
   */
  const confirmAll = () => change((bank) => {
    const sources = readSources(knownSources(dir));
    let facts = 0;
    const left = [];
    // Jobs carry no quote to check (employer, title and dates go on the page as they are), so each one is yours to confirm on its own.
    const roles = 0;
    for (const f of bank.facts) {
      if (f.status !== 'proposed') continue;
      try { setStatus(bank, f.id, 'confirmed', sources); facts++; } catch (err) { left.push(`${f.id}: ${err.message}`); }
    }
    return { roles, facts, left };
  });

  /** Your wording for a line: a new line in the same place, citing the same facts, put in its place on every track. */
  const reword = (id, text) => change((bank) => {
    const old = (bank.lines || []).find((l) => l.id === id);
    if (!old) throw bad(`no line ${id}`);
    if (typeof text !== 'string' || !text.trim() || text.length > 400) throw bad('your wording must be text up to 400 characters');
    const clean = text.replace(/\s+/g, ' ').trim(); // one line on the page, never a heading or a break
    if (clean === old.text) throw bad('that is the same wording');
    const out = addLine(bank, { kind: old.kind, text: clean, factIds: old.factIds, roleId: old.roleId, sectionId: old.sectionId, requires: old.requires || [], origin: 'you', from: old.id }, now());
    if (out.line.status === 'rejected') throw bad(`you rejected that wording before (${out.line.id})`);
    if (out.line.id === id) throw bad('only case or punctuation changed, and a wording is matched without those: write it differently, or approve the line as it is');
    for (const t of bank.tracks || []) {
      if (t.headlineId === id) t.headlineId = out.line.id;
      // Your wording takes the old line's place; if it is already on that page, it isn't added twice.
      for (const k of ['summaryIds', 'bulletIds', 'skillsIds']) if (t[k]) t[k] = [...new Set(t[k].map((x) => (x === id ? out.line.id : x)))];
    }
    return { id: out.line.id, added: out.added };
  });
  /**
   * Show skills you have on one version's Skills line (no AI run): each must be named by your
   * confirmed facts (or be a broader name for a tool they name), never an exclusion. All go on in one
   * new line, added to that version only, which you approve like any other.
   */
  const showSkills = (trackId, terms) => change((bank) => {
    const t = (bank.tracks || []).find((x) => x.id === String(trackId));
    if (!t) throw bad('no such version', 404);
    const list = (Array.isArray(terms) ? terms : [terms]).map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '')).filter(Boolean);
    if (!list.length || list.length > 20 || list.some((x) => x.length > 120)) throw bad('which skill?');
    const vocab = vocabFor(bank);
    const key = (s) => String(s).toLowerCase();
    // What your confirmed facts back: the tools they name, and the broader names those stand for (AWS EKS backs Kubernetes).
    const backed = new Map();
    for (const f of usable(bank).values()) {
      if (f.kind === 'exclusion') continue;
      for (const tool of f.tools || []) for (const name of [tool, ...(vocab.broader?.[tool] || [])]) if (!backed.has(key(name))) backed.set(key(name), name);
    }
    const excluded = new Set([...excludedTools(bank)].map(key));
    const byId = new Map((bank.lines || []).map((l) => [l.id, l]));
    const ids = t.skillsIds || [];
    const shown = new Set(ids.flatMap((id) => findTools(byId.get(id)?.text || '', vocab).map((x) => key(x.canon))));
    // A chip may be an either-or ("Oracle SQL or MySQL"): the first part your facts back is the one shown, by its own name.
    const words = [];
    for (const raw of list) {
      const whole = findTools(raw, vocab).length === 1 ? findTools(raw, vocab)[0].canon : null;
      const parts = whole ? [whole] : raw.split(/\s*(?:,|\bor\b|\/)\s*/i).filter(Boolean);
      const word = parts.map((p) => findTools(p, vocab)[0]?.canon || p).find((c) => backed.has(key(c)) && !excluded.has(key(c)));
      if (!word) { if (list.length === 1) throw bad(`none of your confirmed facts names ${raw}: add it as a fact first`); continue; }
      if (shown.has(key(word)) || words.some((w) => key(w) === key(word))) { if (list.length === 1) throw bad(`${word} is already on this version's Skills line`); continue; }
      words.push(word);
    }
    if (!words.length) throw bad('those are already on this version, or none of your confirmed facts names them');
    // The tools line: the skills line that names the most tools (never a Languages or Methods line).
    let target = null, most = 0;
    for (const id of ids) { const l = byId.get(id); const n = l ? findTools(l.text, vocab).length : 0; if (n > most) { most = n; target = l; } }
    const out = target
      ? addLine(bank, { kind: 'skills', text: `${target.text.replace(/[.\s]+$/, '')}, ${words.join(', ')}`, factIds: target.factIds || [], requires: target.requires || [], origin: 'you', from: target.id }, now())
      : addLine(bank, { kind: 'skills', text: `Tools: ${words.join(', ')}`, origin: 'you' }, now());
    if (out.line.status === 'rejected') throw bad(`you rejected that wording before (${out.line.id})`);
    // A line that would fail its own checks is not swapped in: your approved line stays.
    if (out.line.checks?.errors?.length) throw bad(`adding ${words.join(', ')} would break the Skills line: ${out.line.checks.errors.join('; ')}`);
    t.skillsIds = target ? ids.map((x) => (x === target.id ? out.line.id : x)) : [...ids, out.line.id];
    return { id: out.line.id, tool: words[0], tools: words };
  });
  const showSkill = (trackId, term) => showSkills(trackId, [term]);

  /** Your answers to the interviewer's questions, each saved word for word as its own notes file; the reader then proposes facts from those files only. */
  function answerQuestions(answers, { cap = 0.75 } = {}) {
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    const list = (Array.isArray(answers) ? answers : []).map((a) => ({ id: String(a?.id || ''), text: typeof a?.text === 'string' ? a.text.trim() : '' })).filter((a) => a.text);
    if (!list.length) throw bad('write an answer first');
    const bank0 = loadBank(dir);
    const open = new Map((bank0.interview?.questions || []).filter((q) => q.status === 'open').map((q) => [q.id, q]));
    for (const a of list) {
      if (!open.has(a.id)) throw bad('that question was already answered or skipped');
      if (a.text.split(/\s+/).length < 4) throw bad('say a little more: at least a few words on what you did');
      if (a.text.length > 1500) throw bad('keep each answer under 1,500 characters');
    }
    // Saved first (nothing is lost if the read fails), then marked answered in one save.
    const saved = list.map((a) => ({ ...a, file: addNotes(a.text, 'interview').file }));
    change((bank) => {
      for (const a of saved) { const q = bank.interview.questions.find((x) => x.id === a.id); q.status = 'answered'; q.answerFile = a.file; q.answeredAt = now().toISOString(); }
    });
    try {
      return readAnswers(saved.map((a) => ({ ...open.get(a.id), answerFile: a.file })), bank0, cap);
    } catch (err) {
      // The read could not start: the question stays open (your words are kept in their notes file).
      change((bank) => { for (const a of saved) { const q = bank.interview.questions.find((x) => x.id === a.id); q.status = 'open'; q.answerFile = null; delete q.answeredAt; } });
      throw err;
    }
  }

  /** The reader on answer files only, told which question each one answers (context it can never quote). */
  function readAnswers(questions, bank, cap) {
    const roles = new Map(bank.roles.map((r) => [r.id, r]));
    const context = questions.map((q) => { const r = roles.get(q.roleId); return `${q.answerFile} answers this question about ${r ? `${r.title}, ${r.employer} (role id ${r.id})` : 'one of their jobs'}: ${q.ask}`; }).join('\n');
    return start('propose', { cap, files: questions.map((q) => q.answerFile), context });
  }

  /** Read an answered question's answer again (the last read failed or found nothing you kept). */
  function rereadAnswer(id, { cap = 0.75 } = {}) {
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    const bank = loadBank(dir);
    const q = (bank.interview?.questions || []).find((x) => x.id === id && x.status === 'answered' && x.answerFile);
    if (!q) throw bad('that question has no saved answer');
    return readAnswers([q], bank, cap);
  }

  /** Skip a question, open or answered: like "Not really", its skill is not asked about again. */
  function skipQuestion(id) {
    const q = (loadBank(dir).interview?.questions || []).find((x) => x.id === id && (x.status === 'open' || x.status === 'answered'));
    if (!q) throw bad('that question was already answered or skipped');
    change((bank) => {
      bank.interview.questions.find((x) => x.id === id).status = 'skipped';
      bank.dismissedGaps = [...new Set([...(Array.isArray(bank.dismissedGaps) ? bank.dismissedGaps : []), gapKey(q.term)])];
    });
  }

  /** "Not really" on a gap question: never asked again. Not an exclusion, so it costs nothing in matching. */
  const dismissGap = (term) => change((bank) => {
    const t = typeof term === 'string' ? term.replace(/\s+/g, ' ').trim() : '';
    if (!t || t.length > 300) throw bad('which skill?');
    bank.dismissedGaps = [...new Set([...(Array.isArray(bank.dismissedGaps) ? bank.dismissedGaps : []), gapKey(t)])];
  });

  const approve = (trackId) => change((bank) => {
    if (!String(bank.identity?.name || '').trim()) throw bad('add your name first: it goes at the top of the page');
    approvePage(bank, String(trackId), now());
  });

  /** Pasted notes become a notes file the facts quote from (kept with the bank, never sent anywhere else). */
  function addNotes(text, prefix = 'notes') {
    if (typeof text !== 'string' || !text.trim()) throw bad('paste some notes first');
    if (text.length > NOTES_MAX) throw bad(`notes are at most ${NOTES_MAX} characters at a time`);
    assertUnlocked(dir);
    const known = knownSources(dir); // refuses a damaged sources.json rather than replacing it
    const stamp = now().toISOString().replace(/[:.]/g, '-');
    fs.mkdirSync(R(dir, 'notes'), { recursive: true });
    let file;
    for (let n = 1; ; n++) {
      // A new name every time: quotes are matched by file name, so a file is never overwritten.
      file = R(dir, 'notes', `${prefix}-${stamp}${n > 1 ? `-${n}` : ''}.txt`);
      try { fs.writeFileSync(file, text.replace(/\r\n/g, '\n'), { flag: 'wx' }); break; } catch (err) { if (err.code !== 'EEXIST' || n > 50) throw err; }
    }
    const files = [...known.filter((f) => path.basename(f).toLowerCase() !== path.basename(file).toLowerCase()), file];
    const tmp = `${sourcesFile(dir)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(files, null, 2));
    fs.renameSync(tmp, sourcesFile(dir));
    return { file: path.basename(file) };
  }

  /**
   * Your original résumé, pasted or uploaded as Word: kept as a notes file (so facts quote it word for
   * word) and marked as the original every version is compared with. A new upload replaces the mark.
   */
  function upload({ text, docx }) {
    let body = text;
    if (typeof docx === 'string' && docx) {
      let entries;
      try { entries = unzip(Buffer.from(docx, 'base64')); } catch { throw bad('that file is not a Word document (.docx)'); }
      const parts = partsOf(entries);
      if (!parts['word/document.xml']) throw bad('that file is not a Word document (.docx)');
      body = docxText(parts['word/document.xml']);
    }
    if (typeof body !== 'string' || !body.trim()) throw bad('paste your résumé, or choose a Word file');
    if (body.length > NOTES_MAX) throw bad(`a résumé is at most ${NOTES_MAX} characters`);
    const before = loadBank(dir).original?.file || null;
    const { file } = addNotes(body, 'original');
    let filled = false;
    change((bank) => {
      bank.original = { file, at: now().toISOString(), replaced: before };
      // Your name and contact lines, read here on your computer, only when you haven't set them yet.
      const head = headerOf(body);
      if (!String(bank.identity?.name || '').trim() && head.name) { bank.identity = { ...(bank.identity || {}), name: head.name, contact: bank.identity?.contact?.length ? bank.identity.contact : head.contact }; filled = true; }
    });
    // A replaced original stops being a source: facts quoted only from it can't be confirmed again
    // until "Read it" finds them in the new one, and drafts never mix the two.
    if (before) {
      const list = knownSources(dir).filter((f) => path.basename(f) !== before);
      const tmp = `${sourcesFile(dir)}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
      fs.renameSync(tmp, sourcesFile(dir));
    }
    return { file, lines: originalLines(body).length, filled };
  }

  /** Your original as lines, or null before an upload. */
  function original() {
    const bank = loadBank(dir);
    if (!bank.original?.file) return null;
    const f = knownSources(dir).find((x) => path.basename(x) === bank.original.file);
    let text = '';
    try { text = fs.readFileSync(f || R(dir, 'notes', bank.original.file), 'utf8'); } catch { return { file: bank.original.file, files: [bank.original.file], at: bank.original.at, missing: true, lines: [] }; }
    return { file: bank.original.file, files: [bank.original.file], at: bank.original.at, missing: false, lines: originalLines(text) };
  }

  /**
   * What a version is compared with: your uploaded original, or before you upload one, the notes
   * your facts were read from (every line of a version came from them), one after another.
   */
  function reference() {
    const up = original();
    if (up) return up;
    const files = knownSources(dir).filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
    if (!files.length) return null;
    const lines = [];
    for (const p of files) {
      const md = fs.readFileSync(p, 'utf8').split(/\r?\n/).map((t) => t.replace(/^#+\s*/, '').trim()).join('\n');
      for (const o of originalLines(md)) lines.push({ ...o, n: lines.length });
    }
    return { file: files.map((p) => path.basename(p)).join(', '), files: files.map((p) => path.basename(p)), notes: true, missing: false, lines };
  }

  /**
   * One version beside your original: each line of the version, in page order, with the original
   * line(s) it comes from and how it differs: same, reworded (new words marked), or a new claim (no
   * original line behind it). Plus the original lines this version leaves out.
   */
  function compare(trackId) {
    const bank = loadBank(dir);
    const t = (bank.tracks || []).find((x) => x.id === trackId);
    if (!t) throw bad('no such version', 404);
    const orig = reference();
    const olines = orig?.lines || [];
    const facts = new Map(bank.facts.map((f) => [f.id, f]));
    const roles = new Map(bank.roles.map((r) => [r.id, r]));
    const find = (quote) => {
      const q = normText(quote);
      if (q.length < 8) return [];
      return olines.filter((o) => !o.heading && (normText(o.text).includes(q) || (normText(o.text).length >= 12 && q.includes(normText(o.text))))).map((o) => o.n);
    };
    const used = new Set();
    const rows = lineIdsOf(t).map((id) => (bank.lines || []).find((l) => l.id === id)).filter(Boolean).map((l) => {
      const cited = (l.factIds || []).map((fid) => facts.get(fid)).filter(Boolean);
      // A fact quoted from some other notes file has nothing in your original behind it.
      const elsewhere = Boolean(orig) && cited.some((f) => f.kind !== 'exclusion' && !orig.files.includes(f.source?.file));
      let from = [...new Set(cited.flatMap((f) => (orig && orig.files.includes(f.source?.file) ? find(f.source?.quote || '') : [])))];
      const exact = olines.filter((o) => !o.heading && normText(o.text) === normText(l.text)).map((o) => o.n);
      if (exact.length) from = [...new Set([...exact, ...from])];
      for (const n of from) used.add(n);
      // Words are checked against the original lines this one comes from, every word of any length
      // (numbers and short tool names too). A header or skills line comes from no one line, so its words
      // are checked against your whole original, and any number in it is marked for you to check.
      let words, label;
      if (exact.length) { words = markAgainst(l.text, new Set(normText(l.text).split(' '))); label = 'same'; }
      else if (from.length) {
        words = markAgainst(l.text, new Set(from.flatMap((n) => normText(olines.find((o) => o.n === n)?.text || '').split(' '))));
        label = elsewhere ? 'new' : words.some((x) => x.added) ? 'adds' : 'reworded';
      } else if (!cited.length && olines.length) {
        const all = new Set(olines.filter((o) => !o.heading).flatMap((o) => normText(o.text).split(' ')).filter((p) => !/\d/.test(p)));
        words = markAgainst(l.text, all);
        label = words.some((x) => x.added) ? 'adds' : 'reworded';
      } else { words = markAgainst(l.text, new Set()); label = 'new'; }
      return { id: l.id, kind: l.kind, status: l.status, stale: l.status === 'approved' ? approvalProblem(bank, l, now()) : null,
        where: roles.get(l.roleId) ? `${roles.get(l.roleId).title}, ${roles.get(l.roleId).employer}` : l.roleId === 'projects' ? 'Projects' : '',
        words, ...checksOf(bank, l, now()), label, facts: cited.length,
        from: from.map((n) => cleanNote(olines.find((o) => o.n === n)?.text || '')).filter(Boolean), text: l.text };
    });
    // After a rewrite: pair each new line with the replaced line it most resembles (same kind), so the
    // page can show what changed word by word, which lines are new, and which were dropped.
    let removed = [];
    const prevLines = t.previous ? lineIdsOf(t.previous).map((id) => (bank.lines || []).find((l) => l.id === id)).filter(Boolean) : null;
    if (prevLines) {
      const free = new Set(prevLines.map((p) => p.id));
      // A line the rewrite kept (same id) is claimed first, so a look-alike can't take it.
      const kept = new Set(rows.filter((r) => free.has(r.id)).map((r) => r.id));
      for (const id of kept) free.delete(id);
      for (const r of rows) {
        let best = kept.has(r.id) ? prevLines.find((p) => p.id === r.id) : null, score = best ? 1 : 0;
        if (!best) for (const p of prevLines) { if (!free.has(p.id) || p.kind !== r.kind) continue; const s = overlap(p.text, r.text); if (s > score) { score = s; best = p; } }
        if (best && score >= 0.3) {
          free.delete(best.id);
          r.before = best.text;
          r.change = normText(best.text) === normText(r.text) ? 'unchanged' : 'rewritten';
          r.diff = diffWords(best.text, r.text);
        } else r.change = 'new';
      }
      removed = prevLines.filter((p) => free.has(p.id)).map((p) => ({ kind: p.kind, text: p.text }));
    }
    // Left out: lines under a heading (not your name and contact above the first one), skills and education aside.
    const firstHeading = olines.find((o) => o.heading)?.n ?? Infinity;
    const left = olines.filter((o) => !o.heading && !used.has(o.n) && (o.n > firstHeading || firstHeading === Infinity) && o.section !== 'skills' && o.section !== 'education');
    let page = null;
    try { page = trackPage(bank, trackId, { preview: true, now: now() }); } catch { page = null; }
    return { track: { id: t.id, name: t.name, targets: t.targets || [], ok: Boolean(page?.ok), todo: page?.problems || [], approved: Boolean(page?.pageApproved), model: page?.model || null, words: pageWords(bank, t.id, now()), page: PAGE_WORDS, lines: page?.model ? estimateLines(page.model) : null, pageLines: PAGE_LINES },
      // Notes hold much more than a résumé, so "left out" is listed only against an uploaded original.
      original: orig, rows, rewritten: Boolean(prevLines), removed, left: orig?.notes ? [] : left.map((o) => ({ section: o.section, text: o.text })) };
  }

  /** Start an AI step in the background; the page polls state().run. One at a time, under the lock. */
  function start(kind, { cap = 2.5, name = '', targets = [], replace = null, track = null, files = null, context = '' } = {}) {
    if (kind === 'review') return startReview(track, cap);
    if (kind === 'sharpen') return sharp.start(track, { lineIds: Array.isArray(files) ? files : null }, Math.min(cap, 0.5));
    if (kind === 'interview') return startInterview(Math.min(cap, 0.5));
    if (!['propose', 'draft', 'version', 'suggest'].includes(kind)) throw bad('which step?');
    // A targeted read (your answers): only notes files this bank already lists, by name.
    let only0 = null;
    if (files) {
      const known = new Map(knownSources(dir).map((f) => [path.basename(f), f]));
      only0 = (Array.isArray(files) ? files : []).map((f) => known.get(String(f)));
      if (kind !== 'propose' || !only0.length || only0.some((f) => !f)) throw bad('which notes?');
    }
    if (kind === 'suggest' && !suggest) throw bad('suggestions are not set up here');
    let only = null;
    if (kind === 'version' && replace) {
      // Rewrite an existing version (for example one that came out short): same name, same titles.
      const t = (loadBank(dir).tracks || []).find((x) => x.id === replace);
      if (!t) throw bad('no such version');
      name = t.name; targets = t.targets || [];
    }
    if (kind === 'version') {
      const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
      const ts = (Array.isArray(targets) ? targets : []).map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 6);
      if (!n || n.length > 60) throw bad('name the version (up to 60 characters), for example App Support');
      if (!ts.length || ts.some((x) => x.length > 80)) throw bad('name at least one job title it is aimed at');
      only = { name: n, targets: ts, ...(replace ? { replace: String(replace) } : {}) };
    }
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    assertUnlocked(dir);
    // What real postings for these titles ask for (read-only from the job store), from five or more postings; never blocks a draft.
    if (only && terms) { try { const pt = terms(only.targets, loadBank(dir)); if (pt?.postings >= 5) only.postingTerms = pt; } catch { /* the writer works without them */ } }
    const bank0 = loadBank(dir);
    const p = shapeProblems(bank0);
    if (p.length) throw bad(`fix the bank first (nothing was sent): ${p[0]}`);
    if (kind === 'propose' && !knownSources(dir).length) throw bad('add your notes first');
    if (kind === 'draft' && !(bank0.goals?.targetRoles || []).length) throw bad('say which roles you are aiming for first');
    if (only && !only.replace && (bank0.tracks || []).some((x) => x.name.toLowerCase() === only.name.toLowerCase())) throw bad(`you already have a version named ${only.name}`);
    const steps = STEPS[kind] || STEPS.version;
    run = { kind, name: only?.name || null, replace: only?.replace || null, step: steps[0], state: 'running', message: kind === 'suggest' ? 'Choosing which versions fit you…' : kind === 'propose' ? (only0 ? 'Reading your answers…' : 'Reading your résumé and notes…') : only ? `${only.replace ? 'Rewriting' : 'Writing'} the ${only.name} version…` : 'Drafting résumés…', spent: 0, at: now().toISOString(), track: null };
    const mine = run;
    (async () => {
      let client = null;
      try {
        await withLock(dir, async () => {
          const bank = loadBank(dir);
          client = llm({ capUsd: cap });
          mine.step = steps[1];
          if (kind === 'suggest') {
            const out = await suggest({ bank, llm: client, now: now() });
            const b2 = loadBank(dir);
            b2.suggested = { at: now().toISOString(), list: out.suggestions };
            saveBank(dir, b2);
            mine.message = out.suggestions.length ? `${out.suggestions.length} version(s) suggested: pick the ones to write.` : 'No versions to suggest from your facts right now.';
          } else if (kind === 'propose') {
            // Your answers alone (a small read), or every notes file.
            const out = await propose(only0 ? { sources: readSources(only0), llm: client, previous: bank, context, maxTokens: 8000 } : { sources: readSources(knownSources(dir)), llm: client, previous: bank });
            saveBank(dir, out.bank);
            const unknown = (out.unknownTools || []).slice(0, 5);
            mine.message = `${out.added} new fact(s) to review${out.conflicts?.length ? `; ${out.conflicts.length} for you to decide` : ''}.${unknown.length ? ` Tools Clearlist doesn't know yet, so not counted: ${unknown.join(', ')}.` : ''}`;
          } else {
            const out = await draft({ bank, llm: client, only, onStep: (s) => { mine.message = only ? `Writing the ${only.name} version…` : `Drafting: ${s}`; } });
            mine.step = steps[2];
            // A written version takes its suggestion off the list, in the same save.
            if (only?.name && out.tracks.length && Array.isArray(out.bank.suggested?.list)) out.bank.suggested.list = out.bank.suggested.list.filter((x) => String(x?.name || '').toLowerCase() !== only.name.toLowerCase());
            saveBank(dir, out.bank);
            // How the result prints: the line estimate the version page shows.
            if (out.tracks[0]) { try { const pg = trackPage(out.bank, out.tracks[0], { preview: true, now: now() }); mine.fit = { lines: estimateLines(pg.model), pageLines: PAGE_LINES }; } catch { /* no fit line */ } }
            mine.track = out.tracks[0] || null;
            const n = out.added === 1 ? '1 new line' : `${out.added} new lines`;
            mine.message = only ? (out.tracks.length ? `${only.name} is ready: ${n} to review.` : `No ${only.name} version came back: ${out.notes.join('; ') || 'nothing usable'}.`) : `${out.tracks.length} résumé(s) drafted, ${out.added} new line(s) to review.`;
          }
        });
        mine.state = 'done';
      } catch (err) {
        mine.state = 'failed';
        mine.message = String(err.message || err).slice(0, 400);
      } finally {
        mine.finishedAt = now().toISOString(); mine.spent = client?.spent || 0; mine.billing = client ? (client.billing || 'api') : aiMode(); }
    })();
    return { ...run };
  }

  /** The reviewer grades one version's writing against the career-center rubric; it reads the bank and changes nothing in it. */
  /** The interviewer asks a few open-ended questions about your gaps; nothing in the bank changes but the question list. */
  function startInterview(cap) {
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    assertUnlocked(dir);
    const bank0 = loadBank(dir);
    const g = grade();
    if (!g) throw bad('still reading your job postings: try again in a few seconds');
    const versions = (bank0.tracks || []).map((t) => ({ id: t.id, name: t.name }));
    const current = gapQuestions(g, versions, { dismissed: Array.isArray(bank0.dismissedGaps) ? bank0.dismissedGaps : [], ...bankTools(bank0) });
    const shown = new Set(current.map((x) => gapKey(x.term)));
    const qs = bank0.interview?.questions || [];
    // An open question whose skill left the list (covered, or out-ranked) has no card: it expires.
    const stale = qs.filter((q) => q.status === 'open' && !shown.has(gapKey(q.term))).map((q) => q.id);
    if (stale.length) change((bank) => { for (const q of bank.interview.questions) if (stale.includes(q.id)) q.status = 'expired'; });
    if (qs.some((q) => q.status === 'open' && shown.has(gapKey(q.term)))) throw bad('answer or skip the open questions first');
    // A skill with an answered question waits for you to confirm its facts; it isn't asked again.
    const answered = new Set(qs.filter((q) => q.status === 'answered').map((q) => gapKey(q.term)));
    const gaps = current.filter((x) => !answered.has(gapKey(x.term)));
    if (!gaps.length) throw bad('nothing new to ask: answer, confirm or skip the questions you have first');
    const steps = STEPS.interview;
    run = { kind: 'interview', name: null, replace: null, track: null, step: steps[0], state: 'running', message: 'Thinking of questions…', spent: 0, at: now().toISOString() };
    const mine = run;
    (async () => {
      let client = null;
      try {
        await withLock(dir, async () => {
          client = llm({ capUsd: cap });
          mine.step = steps[1];
          const out = await interview({ bank: loadBank(dir), gaps, llm: client, now: now() });
          mine.step = steps[2];
          const b2 = loadBank(dir);
          b2.interview = { at: now().toISOString(), questions: [...(b2.interview?.questions || []), ...out.questions] };
          saveBank(dir, b2);
          mine.message = out.questions.length ? `${out.questions.length} question(s) for you below.` : 'No question passed the checks this time; nothing was charged beyond the one try.';
        });
        mine.state = 'done';
      } catch (err) {
        mine.state = 'failed';
        mine.message = String(err.message || err).slice(0, 400);
      } finally {
        mine.finishedAt = now().toISOString(); mine.spent = client?.spent || 0; mine.billing = client ? (client.billing || 'api') : aiMode();
      }
    })();
    return { ...run };
  }

  function startReview(trackId, cap) {
    const bank0 = loadBank(dir);
    const t = (bank0.tracks || []).find((x) => x.id === trackId);
    if (!t) throw bad('which version?', 404);
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    const steps = STEPS.review;
    run = { kind: 'review', name: t.name, replace: null, track: t.id, step: steps[0], state: 'running', message: `Grading ${t.name}…`, spent: 0, at: now().toISOString() };
    const mine = run;
    (async () => {
      let client = null;
      try {
        client = llm({ capUsd: cap });
        mine.step = steps[1];
        const r = await reviewTrack({ bank: loadBank(dir), trackId: t.id, llm: client, now: now() });
        mine.step = steps[2];
        const missing = r.criteria.filter((c) => c.score == null).length;
        if (missing) throw new Error(`the reviewer left ${missing} of ${r.criteria.length} criteria ungraded; nothing was saved. Try again.`);
        saveReview(dir, t.id, r);
        mine.message = `${t.name} graded: ${r.total} of ${r.max} on the career-center rubric.`;
        mine.state = 'done';
      } catch (err) {
        mine.state = 'failed';
        mine.message = String(err.message || err).slice(0, 400);
      } finally {
        mine.finishedAt = now().toISOString();
        mine.spent = client?.spent || 0; mine.billing = client ? (client.billing || 'api') : aiMode();
      }
    })();
    return { ...run };
  }

  /** The latest grade per version, marked stale when the page has changed since it was graded. */
  function reviews() {
    const bank = loadBank(dir);
    const out = {};
    for (const [id, r] of Object.entries(loadReviews(dir))) {
      const t = (bank.tracks || []).find((x) => x.id === id);
      if (!t) continue;
      let stale = true;
      try { stale = reviewKey(bank, t, now()) !== r.pageHash; } catch { stale = true; }
      out[id] = { ...r, stale };
    }
    return out;
  }

  /**
   * How each version does against real open postings (see grade.js). Never blocks a request: it returns the
   * last grade (or null the first time) and, when the bank changed or 10 minutes passed, regrades in the
   * background a few postings at a time.
   */
  let grading = null;
  function grade() {
    if (!postings) return null;
    let stamp = '';
    try { stamp = String(fs.statSync(R(dir, 'bank.json')).mtimeMs); } catch { return graded?.value || null; }
    const fresh = graded && graded.key === stamp && Date.now() - graded.at < 10 * 60 * 1000;
    if (!fresh && !grading) {
      let bank, rows;
      try { bank = loadBank(dir); rows = postings(); } catch { return graded?.value || null; }
      // A short job list grades in a blink: do it now, so the page is the same on every load.
      if (rows.length <= 150) {
        let value = null;
        try { value = gradeVersions(bank, rows, { now: now() }); } catch { value = graded?.value || null; }
        graded = { key: stamp, at: Date.now(), value };
        return value;
      }
      grading = gradeVersionsAsync(bank, rows, { now: now() })
        .then((value) => { graded = { key: stamp, at: Date.now(), value }; })
        .catch(() => { graded = { key: stamp, at: Date.now(), value: graded?.value || null }; })
        .finally(() => { grading = null; });
    }
    return graded?.value || null;
  }
  /** For tests and the first page load: wait for a grade in progress. */
  const gradeSettled = () => grading || Promise.resolve();
  /** Whether a grade is being worked out in the background (the one grade() returned may be old). */
  const regrading = () => Boolean(grading);

  /** Drop one suggested version (you don't want it, or it has been written). */
  function dropSuggestion(name) {
    if (typeof name !== 'string' || !name.trim()) throw bad('which suggestion?');
    change((bank) => { if (bank.suggested?.list) bank.suggested.list = bank.suggested.list.filter((x) => String(x?.name || '').toLowerCase() !== name.trim().toLowerCase()); });
  }

  return { sharpen: sharp, answerQuestions, rereadAnswer, skipQuestion, dismissGap, showSkill, showSkills, dropSuggestion, grade, gradeSettled, regrading, reviews, state, setIdentity, setRole, addSkill, setGoals, setFact, setLine, confirmAll, reword, approve, addNotes, upload, original, compare, start, get run() { return run; } };
}
