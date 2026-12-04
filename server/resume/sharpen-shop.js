// The Sharpen steps behind a version page: run the critic and sharpener under the bank lock, save what they
// found beside the bank (resume/sharpen.json), and apply your decisions one rewrite at a time. The workshop
// hands in what it owns (the run slot, the lock, the saved-bank helper, notes saving); nothing here writes
// a line to a page until you accept it.
import crypto from 'node:crypto';
import { loadBank, saveBank } from './facts.js';
import { STEPS } from '../daily/run-status.js';
import { aiMode } from './llm.js';
import { pageLinesOf, critiquePage, sharpenLines, keywordMatch, newState, dismissFlag, acceptProposal, rejectProposal, answerGap, loadSharpen, saveSharpen, DIRECTIONS } from './sharpen.js';

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const POSTING_MAX = 60000;
export const SHARPEN_CAP = 0.5;

const keyOf = (bank, trackId) => crypto.createHash('sha256').update(JSON.stringify(pageLinesOf(bank, trackId).map((l) => [l.id, l.text]))).digest('hex').slice(0, 16);

/** @param {{ dir: string, llm: Function, now: () => Date, slot: { run: object|null }, lock: Function, addNotes: Function }} o */
export function sharpenShop({ dir, llm, now, slot, lock, addNotes }) {
  const savedState = (trackId) => { const all = loadSharpen(dir); return Object.hasOwn(all, trackId) ? all[trackId] : null; };
  const idle = () => { if (slot.run?.state === 'running') throw bad('an AI step is running: try again when it finishes', 409); };
  const blank = (prior, bank, trackId) => prior || { at: now().toISOString(), pageKey: keyOf(bank, trackId), status: 'new', flags: [], skipped: [], dropped: [], proposals: [], gaps: [], dismissed: [], posting: '', notRun: [] };

  /** Folds a sharpen result into the state: ids stay unique, and a newer rewrite of a line replaces its open one. */
  function merge(state, out, flagsByLine) {
    const reopened = new Set(out.proposals.map((p) => p.lineId));
    state.proposals = state.proposals.filter((p) => !(p.state === 'open' && reopened.has(p.lineId)));
    const gone = new Set(state.proposals.map((p) => p.gapId));
    state.gaps = state.gaps.filter((g) => g.status !== 'open' || gone.has(g.id));
    const top = (xs) => Math.max(0, ...xs.map((x) => Number(String(x.id).slice(1)) || 0));
    const n = top(state.proposals), m = top(state.gaps);
    const gapId = new Map(out.gaps.map((g, i) => [g.id, `G${m + i + 1}`]));
    const propId = new Map(out.proposals.map((p, i) => [p.id, `P${n + i + 1}`]));
    for (const p of out.proposals) state.proposals.push({ ...p, id: propId.get(p.id), gapId: p.gapId ? gapId.get(p.gapId) : null });
    for (const g of out.gaps) state.gaps.push({ ...g, id: gapId.get(g.id), proposalId: propId.get(g.proposalId) });
    state.notRun = out.dropped;
    for (const f of state.flags) {
      if (!flagsByLine.has(f.lineId)) continue;
      const mine = out.proposals.some((p) => p.lineId === f.lineId);
      f.state = f.state === 'dismissed' ? 'dismissed' : mine ? 'sharpened' : 'no-rewrite';
      if (!mine) f.reason = out.dropped.find((d) => d.lineId === f.lineId)?.reason || '';
    }
  }

  /**
   * Starts the AI part in the background. With no lineIds: the critic reads the page and the sharpener rewrites
   * what it flags (or nothing, when it flags nothing). With lineIds (a skipped section's lines): only those.
   */
  function start(trackId, { lineIds = null } = {}, cap = SHARPEN_CAP) {
    const bank0 = loadBank(dir);
    const t = (bank0.tracks || []).find((x) => x.id === trackId);
    if (!t) throw bad('which version?', 404);
    if (slot.run?.state === 'running') throw bad('an AI step is already running', 409);
    let targets = null;
    if (lineIds != null) {
      const onPage = new Map(pageLinesOf(bank0, trackId).map((l) => [l.id, l]));
      const ids = (Array.isArray(lineIds) ? lineIds : []).map(String);
      if (!ids.length || ids.length > 6 || ids.some((id) => !onPage.has(id))) throw bad('which lines? (up to six, from this version)');
      targets = ids.map((lineId) => ({ lineId, direction: DIRECTIONS.skipped, type: 'skipped' }));
    }
    const steps = STEPS.sharpen;
    slot.run = { kind: 'sharpen', name: t.name, replace: null, track: t.id, step: steps[0], state: 'running', message: `Sharpening ${t.name}…`, spent: 0, at: now().toISOString() };
    const mine = slot.run;
    (async () => {
      let client = null;
      try {
        client = llm({ capUsd: cap });
        await lock(async () => {
          const bank = loadBank(dir);
          let state = savedState(t.id);
          if (!targets) {
            mine.step = steps[1];
            const dismissed = new Set(state?.dismissed || []);
            const critique = await critiquePage({ bank, trackId: t.id, llm: client, dismissed, now: now() });
            state = newState({ critique, prior: state, now: now(), pageKey: keyOf(bank, t.id) });
            if (!critique.flags.length) {
              saveSharpen(dir, t.id, state);
              mine.message = 'A recruiter would not pass on any line. Nothing to sharpen, so nothing else was run.';
              return;
            }
            targets = critique.flags.map((f) => ({ lineId: f.lineId, direction: DIRECTIONS[f.type] || DIRECTIONS.skipped, type: f.type }));
          } else state = blank(state, bank, t.id);
          mine.step = steps[2];
          const out = await sharpenLines({ bank, trackId: t.id, targets, llm: client, now: now() });
          mine.step = steps[3];
          merge(state, out, new Set(targets.map((x) => x.lineId)));
          state.pageKey = keyOf(bank, t.id);
          saveSharpen(dir, t.id, state);
          mine.message = out.proposals.length
            ? `${out.proposals.length} rewrite${out.proposals.length === 1 ? '' : 's'} to look at${out.gaps.length ? `, and ${out.gaps.length} question${out.gaps.length === 1 ? '' : 's'} about results` : ''}.`
            : 'No rewrite passed the checks this time. Nothing changed on the page.';
        });
        mine.state = 'done';
      } catch (err) {
        mine.state = 'failed';
        mine.message = String(err.message || err).slice(0, 400);
      } finally {
        mine.finishedAt = now().toISOString(); mine.spent = client?.spent || 0; mine.billing = client ? (client.billing || 'api') : aiMode();
      }
    })();
    return { ...slot.run };
  }

  /** One decision: accept or reject a rewrite, dismiss a flag. Accepting changes the bank; the rest only this file. */
  async function decide(trackId, { proposal = null, flag = null, decision }) {
    const state = savedState(trackId);
    if (!state) throw bad('nothing to decide here: run Sharpen first');
    if (flag) {
      idle();
      if (decision !== 'dismiss') throw bad('what to do with the flag?');
      dismissFlag(state, null, String(flag));
      saveSharpen(dir, trackId, state);
      return { flag };
    }
    const p = state.proposals.find((x) => x.id === String(proposal));
    if (!p) throw bad('no such rewrite', 404);
    if (!['accept', 'reject'].includes(decision)) throw bad('accept or reject?');
    const out = await lock(async () => {
      const bank = loadBank(dir);
      let line = null;
      if (decision === 'accept') line = acceptProposal(bank, trackId, p, { now: now() });
      else rejectProposal(bank, p, { now: now() });
      saveBank(dir, bank);
      saveSharpen(dir, trackId, state);
      return line ? { lineId: line.id } : {};
    });
    return out;
  }

  /** Your answer to a result question: kept word for word as an estimate in your notes; never a fact on its own. */
  function answer(trackId, gapId, text) {
    idle();
    const state = savedState(trackId);
    if (!state) throw bad('nothing to answer here');
    const r = answerGap(state, String(gapId), text);
    const g = state.gaps.find((x) => x.id === String(gapId));
    if (r.note) g.noteFile = addNotes(r.note, 'sharpen').file;
    saveSharpen(dir, trackId, state);
    return { status: r.status };
  }

  /** A posting pasted for the keyword list; kept with this version's sharpen state. */
  function posting(trackId, text) {
    idle();
    const bank = loadBank(dir);
    if (!(bank.tracks || []).some((x) => x.id === trackId)) throw bad('which version?', 404);
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').slice(0, POSTING_MAX);
    const state = blank(savedState(trackId), bank, trackId);
    state.posting = clean.trim();
    saveSharpen(dir, trackId, state);
    return { length: state.posting.length };
  }

  /** What the page shows: the saved state, the keyword list, whether the page moved since, and what is left to decide. */
  function view(trackId, bank = loadBank(dir)) {
    const state = savedState(trackId);
    if (!state) return null;
    let stale = true, keywords = null;
    try { stale = state.pageKey !== keyOf(bank, trackId); } catch { stale = true; }
    try { keywords = keywordMatch(bank, trackId, state.posting, now()); } catch { keywords = null; }
    const open = state.proposals.filter((p) => p.state === 'open').length;
    const accepted = state.proposals.filter((p) => p.state === 'accepted').length;
    return { ...state, stale, keywords, open, accepted, canRegrade: accepted > 0 && open === 0, dismissedCount: state.dismissed.length };
  }

  return { start, decide, answer, posting, view };
}
