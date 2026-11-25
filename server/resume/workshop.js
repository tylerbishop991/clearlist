// The résumé agent behind a screen (the Résumés tab's Build and Edit pages). The same steps as
// scripts/resume-agent.mjs, the same rules: facts are confirmed against your notes, every line is
// approved by you, a changed wording is a new line, and a page is final only when you approve it
// as a whole. The two AI steps (reading notes into facts, drafting lines) run in the background
// under the bank lock with a cost cap, and report what they spent.
import fs from 'node:fs';
import path from 'node:path';
import { loadBank, saveBank, setStatus, quoteProblems, metadataProblems, conflicts, shapeProblems } from './facts.js';
import { addLine, setLineStatus, approvalProblem } from './lines.js';
import { trackPage, approvePage } from './tracks.js';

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
  if (held) throw bad(`a paid run (process ${lock.pid || '?'}, started ${Math.round(age / 1000)} s ago) is updating the résumé bank; wait for it to finish, or if it isn't running, delete ${lockFile(dir)}`, 409);
  fs.rmSync(lockFile(dir), { force: true });
  note('cleared a lock left by a run that stopped early');
}
export async function withLock(dir, fn, note) {
  assertUnlocked(dir, note);
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
  try { return await fn(); } finally { fs.rmSync(lockFile(dir), { force: true }); }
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
export function workshop({ dir, llm, propose, draft, now = () => new Date() }) {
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
      errors: l.checks?.errors || [], flags: l.checks?.flags || [], tracks: usedBy.get(l.id) || [],
      quotes: (l.factIds || []).map((id) => bank.facts.find((f) => f.id === id)).filter(Boolean).map((f) => ({ id: f.id, quote: f.source?.quote || f.claim })) }));
    const tracks = (bank.tracks || []).map((t) => {
      let p = null;
      try { p = trackPage(bank, t.id, { preview: true, now: now() }); } catch (err) { return { id: t.id, name: t.name, targets: t.targets || [], ok: false, todo: [err.message], lineIds: lineIdsOf(t), approved: false }; }
      return { id: t.id, name: t.name, why: t.why || '', targets: t.targets || [], ok: p.ok, approved: p.pageApproved, todo: p.problems, lineIds: lineIdsOf(t), model: p.model };
    });
    return { identity: bank.identity, goals: bank.goals || { targetRoles: [], notes: '' }, roles: bank.roles, facts, lines, tracks,
      conflicts: conflicts(bank).map((c) => c.problem), notes: knownSources(dir).map((f) => path.basename(f)), run, shape: shapeProblems(bank) };
  }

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
  const setIdentity = ({ name, headline, contact }) => change((bank) => {
    const one = (v, what, max) => { if (typeof v !== 'string' || v.length > max) throw bad(`${what} must be text up to ${max} characters`); return v.replace(/\s+/g, ' ').trim(); };
    const lines = (Array.isArray(contact) ? contact : []).map((c) => one(String(c), 'a contact line', 120)).filter(Boolean).slice(0, 6);
    bank.identity = { ...bank.identity, name: one(name ?? '', 'your name', 80), headlineDefault: one(headline ?? '', 'the header line', 160), contact: lines };
    if (!bank.identity.name) throw bad('your name goes at the top of every page');
  });

  const setFact = (id, decision) => change((bank) => {
    if (!['confirmed', 'rejected'].includes(decision)) throw bad('decision is confirmed or rejected');
    if (typeof id !== 'string' || !/^(F\d+|role:[\w-]+)$/.test(id)) throw bad('which fact?');
    setStatus(bank, id, decision, decision === 'confirmed' ? readSources(knownSources(dir)) : null);
  });

  const setLine = (id, decision, { force = false } = {}) => change((bank) => {
    if (!['approved', 'rejected'].includes(decision)) throw bad('decision is approved or rejected');
    if (typeof id !== 'string' || !/^L\d+$/.test(id)) throw bad('which line?');
    setLineStatus(bank, id, decision, { force: force === true, now: now() });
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

  const approve = (trackId) => change((bank) => { approvePage(bank, String(trackId), now()); });

  /** Pasted notes become a notes file the facts quote from (kept with the bank, never sent anywhere else). */
  function addNotes(text) {
    if (typeof text !== 'string' || !text.trim()) throw bad('paste some notes first');
    if (text.length > NOTES_MAX) throw bad(`notes are at most ${NOTES_MAX} characters at a time`);
    assertUnlocked(dir);
    const known = knownSources(dir); // refuses a damaged sources.json rather than replacing it
    const stamp = now().toISOString().replace(/[:.]/g, '-');
    fs.mkdirSync(R(dir, 'notes'), { recursive: true });
    let file;
    for (let n = 1; ; n++) {
      // A new name every time: quotes are matched by file name, so a file is never overwritten.
      file = R(dir, 'notes', `notes-${stamp}${n > 1 ? `-${n}` : ''}.txt`);
      try { fs.writeFileSync(file, text.replace(/\r\n/g, '\n'), { flag: 'wx' }); break; } catch (err) { if (err.code !== 'EEXIST' || n > 50) throw err; }
    }
    const files = [...known.filter((f) => path.basename(f).toLowerCase() !== path.basename(file).toLowerCase()), file];
    const tmp = `${sourcesFile(dir)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(files, null, 2));
    fs.renameSync(tmp, sourcesFile(dir));
    return { file: path.basename(file) };
  }

  /** Start an AI step in the background; the page polls state().run. One at a time, under the lock. */
  function start(kind, { cap = 2.5 } = {}) {
    if (!['propose', 'draft'].includes(kind)) throw bad('which step?');
    if (run?.state === 'running') throw bad('an AI step is already running', 409);
    assertUnlocked(dir);
    const bank0 = loadBank(dir);
    const p = shapeProblems(bank0);
    if (p.length) throw bad(`fix the bank first (nothing was sent): ${p[0]}`);
    if (kind === 'propose' && !knownSources(dir).length) throw bad('add your notes first');
    if (kind === 'draft' && !(bank0.goals?.targetRoles || []).length) throw bad('say which roles you are aiming for first');
    run = { kind, state: 'running', message: kind === 'propose' ? 'Reading your notes…' : 'Drafting résumés…', spent: 0, at: now().toISOString() };
    const mine = run;
    (async () => {
      let client = null;
      try {
        await withLock(dir, async () => {
          const bank = loadBank(dir);
          client = llm({ capUsd: cap });
          if (kind === 'propose') {
            const out = await propose({ sources: readSources(knownSources(dir)), llm: client, previous: bank });
            saveBank(dir, out.bank);
            mine.message = `${out.added} new fact(s) to review${out.conflicts?.length ? `; ${out.conflicts.length} for you to decide` : ''}.`;
          } else {
            const out = await draft({ bank, llm: client, onStep: (s) => { mine.message = `Drafting: ${s}`; } });
            saveBank(dir, out.bank);
            mine.message = `${out.tracks.length} résumé(s) drafted, ${out.added} new line(s) to review.`;
          }
        });
        mine.state = 'done';
      } catch (err) {
        mine.state = 'failed';
        mine.message = String(err.message || err).slice(0, 400);
      } finally { mine.spent = client?.spent || 0; }
    })();
    return { ...run };
  }

  return { state, setIdentity, setGoals, setFact, setLine, reword, approve, addNotes, start, get run() { return run; } };
}
