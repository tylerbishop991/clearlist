// Rescoring after your résumé or What you want changes (onboarding spec, step 2). Requests are
// coalesced: a burst of clicks (confirm all, then a few more) gives one rescore a moment after the
// last one, never inside the request that caused it. It runs only when the profile in use is built
// from your résumé and has actually changed since the last rescore; a failure is recorded, not thrown.
import { profileHash } from '../active-profile.js';

/**
 * @param {{ compute: () => { profile: object|null, source: string, problem?: string }, rematch: (profile: object) => { shown: number, saved: boolean }, delayMs?: number }} opts
 */
export function createRescorer({ compute, rematch, delayMs = 1500 }) {
  let timer = null, pending = null, lastHash = null, running = null;
  const state = { at: null, why: null, shown: null, source: null, problem: null, skipped: null };

  function run() {
    timer = null;
    const why = pending;
    pending = null;
    try {
      const a = compute();
      if (a.source !== 'resume' || !a.profile) { Object.assign(state, { skipped: a.source !== 'resume' ? 'the profile file is in use' : a.problem || 'no profile', why }); return; }
      const h = profileHash(a.profile);
      if (h === lastHash) { Object.assign(state, { skipped: 'nothing that matching uses changed', why }); return; }
      const r = rematch(a.profile);
      lastHash = h;
      Object.assign(state, { at: new Date().toISOString(), why, shown: r.saved ? r.shown : null, source: a.source, problem: null, skipped: null });
    } catch (err) {
      Object.assign(state, { at: new Date().toISOString(), why, problem: String(err?.message || err).slice(0, 200), skipped: null });
    }
  }

  return {
    /** Ask for a rescore soon; repeated asks within the delay become one. */
    request(why) {
      pending = why || pending || 'a change';
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { running = Promise.resolve().then(run); }, delayMs);
      timer.unref?.();
    },
    /** Run a waiting rescore now (tests, shutdown). */
    async flush() {
      if (timer) { clearTimeout(timer); timer = null; run(); }
      await running;
    },
    /** The profile just rescored by someone else (switching saves its own rescore). */
    remember(profile) { lastHash = profile ? profileHash(profile) : null; },
    state: () => ({ ...state, waiting: Boolean(timer) }),
  };
}
