// Rescoring after your résumé or What you want changes (onboarding spec, step 2). Requests are
// coalesced: a burst of clicks (confirm all, then a few more) gives one rescore a moment after the
// last one, never inside the request that caused it. It runs only when the profile in use is built
// from your résumé and has actually changed since the last rescore; a failure is recorded, not thrown.
import { profileHash } from '../active-profile.js';

/**
 * @param {{ compute: () => { profile: object|null, source: string, want: string, problem?: string }, rematch: (profile: object) => { shown: number, saved: boolean }, delayMs?: number }} opts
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
      // Settings want your résumé's profile: rescore with whatever is in use, the file fallback included,
      // so Today always matches what Profile says is in use.
      if (a.want !== 'resume' || !a.profile) { Object.assign(state, { skipped: a.want !== 'resume' ? 'the profile file is in use' : a.problem || 'no profile', why }); return; }
      const h = profileHash(a.profile);
      if (h === lastHash) { Object.assign(state, { skipped: 'nothing that matching uses changed', why }); return; }
      const r = rematch(a.profile);
      lastHash = h;
      Object.assign(state, { at: new Date().toISOString(), why, shown: r.saved ? r.shown : null, source: a.source, problem: null, skipped: null });
    } catch (err) {
      Object.assign(state, { at: new Date().toISOString(), why, problem: String(err?.message || err).slice(0, 200), skipped: null });
      console.warn(`rescore after ${why} failed: ${state.problem}`);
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
    /** The profile just rescored by someone else (a switch, a settings save): the next request compares against it. */
    remember(profile) { lastHash = profile ? profileHash(profile) : null; },
    state: () => ({ ...state, waiting: Boolean(timer) }),
  };
}
