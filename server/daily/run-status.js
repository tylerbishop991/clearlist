// One card that says where an AI step is: running (what it is doing, how long so far, that you can
// leave), done (what came out, when, how long it took, whether it fits a page, where to look) or
// failed (why, and a retry). Shown at the top of the Résumés tab and of the résumé pages. Values go
// through esc(); no style attributes (CSP). Times render in the viewer's own clock in the browser.
import { esc } from './render.js';

export const STEPS = { suggest: ['Reading your facts', 'Choosing versions', 'Checking the names'], interview: ['Reading your facts and gaps', 'Thinking of questions', 'Checking every question'], sharpen: ['Reading the page', 'Finding lines a recruiter would pass on', 'Rewriting them', 'Checking every rewrite'], review: ['Reading the page', 'Grading against the rubric', 'Checking every quote'], propose: ['Reading your notes', 'Finding the facts', 'Checking every quote'], version: ['Reading your notes and titles', 'Writing the page', 'Checking every line'], draft: ['Reading your notes and goals', 'Writing the résumés', 'Checking every line'] };
const ICON = {
  ok: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  warn: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/></svg>',
};
const secs = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
const took = (s) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`);

/** @param {object|null} run workshop.run  @param {string} costText e.g. costNote(run) */
export function runCard(run, costText = '') {
  if (!run) return '';
  costText = costText && costText.trim() ? ` · ${esc(costText.trim())}` : '';
  const what = run.kind === 'suggest' ? 'Choosing versions' : run.kind === 'review' ? `Grading ${run.name || 'the writing'}` : run.kind === 'sharpen' ? `Sharpening ${run.name || 'the page'}` : run.kind === 'propose' ? 'Reading your résumé' : run.name ? `${run.replace ? 'Rewriting' : 'Writing'} ${run.name}` : 'Drafting your résumés';
  if (run.state === 'running') {
    const steps = STEPS[run.kind] || STEPS.version;
    const at = Math.max(0, steps.indexOf(run.step));
    return `<section class="runcard running" data-run="running" data-run-at="${esc(run.at)}" role="status" aria-live="polite">
<div class="runtop"><span class="runspin" aria-hidden="true"></span><div><b>${esc(what)}…</b><small><span data-run-elapsed>just started</span> · usually ${run.kind === 'review' || run.kind === 'sharpen' ? 'about a minute' : '2 to 5 minutes'}. You can leave this page: the result waits here.</small></div></div>
<div class="runbar" aria-hidden="true"><span></span></div>
<ol class="runsteps">${steps.map((s, i) => `<li class="${i < at ? 'did' : i === at ? 'now' : ''}">${esc(s)}</li>`).join('')}</ol></section>`;
  }
  const dur = run.finishedAt ? took(secs(run.at, run.finishedAt)) : '';
  if (run.state === 'failed') {
    return `<section class="runcard failed" data-run="failed" data-run-at="${esc(run.at)}" role="alert"><div class="runtop">${ICON.warn}<div><b>${esc(what)} stopped</b><small>${esc(run.message)}${costText}</small></div></div>
<div class="runacts">${run.kind === 'sharpen' && run.track ? `<button type="button" class="cb sm" data-sharpen="${esc(run.track)}">Try again</button>` : run.kind === 'review' && run.track ? `<button type="button" class="cb sm" data-review="${esc(run.track)}">Try again</button>` : run.replace ? `<button type="button" class="cb sm" data-rewrite="${esc(run.replace)}">Try again</button>` : ''}<button type="button" class="ob sm" data-run-dismiss>Dismiss</button></div></section>`;
  }
  const fit = run.fit ? (run.fit.lines > run.fit.pageLines ? `<span class="runwarn">runs over one page (about ${run.fit.lines} of ${run.fit.pageLines} printed lines)</span>` : `fits one page (about ${run.fit.lines} of ${run.fit.pageLines} printed lines)`) : '';
  const facts = [run.finishedAt ? `Finished <time data-run-time datetime="${esc(run.finishedAt)}">${esc(run.finishedAt.slice(11, 16))} UTC</time>` : '', dur ? `took ${esc(dur)}` : '', fit].filter(Boolean).join(' · ');
  const look = run.kind === 'sharpen' && run.track ? `<a class="cb sm" href="/resumes/version/${esc(encodeURIComponent(run.track))}#sharpen">See what it found</a>` : run.kind === 'review' && run.track ? `<a class="cb sm" href="/resumes/version/${esc(encodeURIComponent(run.track))}#writing">See the grade</a>` : run.track ? `<a class="cb sm" href="/resumes/version/${esc(encodeURIComponent(run.track))}#todo">Review the new lines</a>` : run.kind === 'propose' ? '<a class="cb sm" href="/resumes/original">Review what was read</a>' : '';
  return `<section class="runcard done" data-run="done" data-run-at="${esc(run.at)}" role="status"><div class="runtop"><span class="runok">${ICON.ok}</span><div><b>${esc(run.message)}</b><small>${facts}${costText}</small></div></div>
<div class="runacts">${look}<button type="button" class="ob sm" data-run-dismiss>Dismiss</button></div></section>`;
}

/** Page script: live elapsed time, poll until it ends, then reload and say so (tab title and, if allowed, a notification). */
export const RUN_JS = `
(() => {
  const card = document.querySelector('.runcard');
  const seenKey = 'clearlist.run.dismissed';
  let gone = ''; try { gone = localStorage.getItem(seenKey) || ''; } catch {}
  if (card && card.dataset.run !== 'running' && gone === card.dataset.runAt) card.hidden = true;
  const t = card && card.querySelector('[data-run-time]');
  if (t) t.textContent = new Date(t.getAttribute('datetime')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-run-dismiss]')) return;
    try { localStorage.setItem(seenKey, card.dataset.runAt); } catch {}
    card.hidden = true;
  });
  // Arriving from a "Review the new lines" link: show only what is left to decide.
  if (location.hash === '#todo') { const c = document.querySelector('[data-filter="todo"]'); if (c) c.click(); }
  if (!card || card.dataset.run !== 'running') {
    let fresh = null; try { fresh = sessionStorage.getItem('clearlist.run.finished'); sessionStorage.removeItem('clearlist.run.finished'); } catch {}
    if (fresh && card) { card.classList.add('fresh'); card.scrollIntoView({ block: 'center' }); document.title = (card.dataset.run === 'done' ? 'Ready: ' : 'Stopped: ') + document.title; }
    return;
  }
  const el = card.querySelector('[data-run-elapsed]');
  const start = Date.parse(card.dataset.runAt);
  const tick = () => { const s = Math.max(0, Math.round((Date.now() - start) / 1000)); el.textContent = (s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s') + ' so far'; };
  tick(); setInterval(tick, 1000);
  const base = document.title;
  const poll = async () => {
    try {
      const r = await (await fetch('/api/resume/run', { cache: 'no-store' })).json();
      if (r.run && r.run.state === 'running' && r.run.step) {
        const items = [...card.querySelectorAll('.runsteps li')];
        const at = items.findIndex((li) => li.textContent === r.run.step);
        if (at >= 0) items.forEach((li, i) => { li.className = i < at ? 'did' : i === at ? 'now' : ''; });
      }
      if (r.run && r.run.state !== 'running') {
        try { sessionStorage.setItem('clearlist.run.finished', '1'); } catch {}
        const ok = r.run.state === 'done';
        document.title = (ok ? 'Ready: ' : 'Stopped: ') + base;
        try { if (document.hidden && window.Notification && Notification.permission === 'granted') new Notification(ok ? (r.run.kind === 'review' ? 'Your grade is ready' : 'Your résumé is ready') : 'The run stopped', { body: r.run.message }); } catch {}
        return location.reload();
      }
    } catch {}
    setTimeout(poll, 3000);
  };
  setTimeout(poll, 3000);
})();
// Ask once, when a run starts, whether the browser may say when it is done.
document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-rewrite], [data-review], [data-run-start], form[data-version] button[type=submit]')) return;
  try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch {}
}, true);
`;

export const RUN_CSS = `
.runcard { margin:16px 0 0; padding:14px 16px; border-radius:16px; border:1px solid #E6E8ED; background:#FFFFFF; box-shadow:0 1px 2px rgba(16,17,20,.04), 0 10px 28px -16px rgba(16,17,20,.18); display:grid; gap:10px; }
.runcard[hidden] { display:none; }
.runcard .runtop { display:flex; gap:12px; align-items:flex-start; } .runcard .runtop > div { display:grid; gap:3px; min-width:0; }
.runcard b, .runcard small, .runcard .cb, .runcard .ob, .runcard li { text-transform:none; letter-spacing:normal; }
.runcard .runtop b { font:700 15px var(--sans); color:#101114; text-wrap:pretty; } .runcard .runtop small { font:400 13px var(--sans); color:#5A5F6B; text-wrap:pretty; overflow-wrap:anywhere; }
.runcard.running { border-color:#C9D6F2; background:#F7F9FE; }
.runcard .runspin { flex:none; width:20px; height:20px; border-radius:50%; border:2.5px solid #C9D6F2; border-top-color:#1F3F8C; animation:runspin 0.9s linear infinite; margin-top:1px; }
.runcard .runbar { height:6px; border-radius:3px; background:#E3ECFB; overflow:hidden; } .runcard .runbar span { display:block; height:100%; width:35%; border-radius:3px; background:#1F3F8C; animation:runbar 1.6s ease-in-out infinite; }
@keyframes runspin { to { transform:rotate(360deg); } } @keyframes runbar { 0% { transform:translateX(-100%); } 100% { transform:translateX(290%); } }
@media (prefers-reduced-motion: reduce) { .runcard .runspin, .runcard .runbar span { animation:none; } .runcard .runbar span { width:100%; opacity:.35; } }
.runcard .runsteps { margin:0; padding:0; list-style:none; display:flex; flex-wrap:wrap; gap:6px 18px; font-size:13px; color:#5A5F6B; }
.runcard .runsteps li::before { content:""; display:inline-block; width:8px; height:8px; margin-right:7px; border-radius:50%; background:#C9CDD5; vertical-align:1px; }
.runcard .runsteps li.did { color:#0B5A3C; } .runcard .runsteps li.did::before { background:#1FA873; } .runcard .runsteps li.now { color:#1F3F8C; font-weight:600; } .runcard .runsteps li.now::before { background:#1F3F8C; }
.runcard.done { border-color:#BFE3CF; background:#F3FBF6; } .runcard .runok { flex:none; width:28px; height:28px; border-radius:50%; background:#1FA873; color:#FFFFFF; display:grid; place-items:center; }
.runcard.done.fresh { animation:runfresh 1.2s ease-out 1; } @keyframes runfresh { 0% { box-shadow:0 0 0 0 rgba(31,168,115,.45); } 100% { box-shadow:0 0 0 14px rgba(31,168,115,0); } }
.runcard.failed { border-color:#F3C7C0; background:#FEF6F5; color:#8A2B1D; } .runcard.failed svg { flex:none; color:#8A2B1D; }
.runcard .runwarn { color:#6B4500; font-weight:600; }
.runcard .runacts { display:flex; gap:8px; flex-wrap:wrap; }
`;
