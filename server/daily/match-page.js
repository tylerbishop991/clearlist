// Résumés › Match your postings: one path from what you have to versions that show it, in order,
// with each version's match now and what it could be. Numbers are from your job list's real postings
// (grade.js): "shows" = the share of their required skills the page shows; "could" = the share your
// confirmed facts have. Nothing here is a promise about callbacks.
import { esc, pageLayout as layout, plural } from './render.js';

const CSS = `
.mp { max-width:860px; margin:0 auto; padding:24px 20px 64px; }
.mp h1 { margin:0 0 4px; font:700 30px/1.2 var(--sans); text-wrap:balance; }
.mp p.lede { margin:0 0 18px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.mp ol.steps { list-style:none; margin:0 0 20px; padding:0; display:grid; gap:10px; counter-reset:s; }
.mp ol.steps > li { counter-increment:s; background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:14px 16px 14px 52px; position:relative; }
.mp ol.steps > li::before { content:counter(s); position:absolute; left:16px; top:14px; width:24px; height:24px; border-radius:999px; background:#101114; color:#FFFFFF; font:600 13px/24px var(--sans); text-align:center; }
.mp ol.steps > li.done::before { content:'✓'; background:#0F6B47; }
.mp h2 { margin:0 0 4px; font:600 17px var(--sans); }
.mp .sub { margin:0 0 8px; color:#5A5F6B; font-size:13.5px; text-wrap:pretty; }
.mp .ver { border-top:1px solid #F0F1F4; padding:10px 0 0; margin:10px 0 0; }
.mp .ver:first-of-type { border-top:0; margin-top:0; }
.mp .nums { font-variant-numeric:tabular-nums; font-size:14px; }
.mp .nums b { font:700 18px var(--sans); }
.mp .bar { height:8px; border-radius:4px; background:#EDEEF1; position:relative; overflow:hidden; margin:6px 0 8px; max-width:420px; }
.mp .bar i { position:absolute; left:0; top:0; bottom:0; border-radius:4px; }
.mp .bar .could { background:#CFE8DA; } .mp .bar .now { background:#0F6B47; }
.mp .chips { display:flex; flex-wrap:wrap; gap:6px; margin:4px 0 8px; }
.mp .chips label { display:inline-flex; align-items:center; gap:6px; min-height:32px; padding:0 10px; border:1px solid #D7DAE0; border-radius:999px; font-size:13px; }
.mp .chips small { color:#5A5F6B; }
.mp .btns { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.mp .note { color:#5A5F6B; font-size:13px; margin:12px 0 0; text-wrap:pretty; }
`;

const pct = (n) => (n == null ? '–' : `${n}%`);

function versionBlock(v, reading) {
  const g = v.grade;
  if (!g || g.coverage == null) return `<div class="ver"><p><b>${esc(v.name)}</b></p><p class="sub">${reading ? 'Still reading your job postings: reload in a few seconds for its numbers.' : 'Not enough postings in your job list match this version yet to measure it.'}</p></div>`;
  const now = Math.max(0, Math.min(100, g.coverage)), could = Math.max(now, Math.min(100, g.have ?? now));
  const chips = g.leftOut.length ? `<form data-show data-track="${esc(v.id)}"><div class="chips">${g.leftOut.map((x) => `<label><input type="checkbox" name="term" value="${esc(x.term)}"${x.did ? ' checked' : ''}> ${esc(x.term)} <small>${plural(x.postings, 'posting')}${x.did ? '' : ' · only in a skills list'}</small></label>`).join('')}</div><div class="btns"><button class="cb sm" type="submit">Add these to the Skills line</button><span class="sub">One new line for you to approve; no AI run. Ticked: backed by something you did. Unticked: only named in a skills list, so tick it only if you'd talk about it in an interview.</span></div></form>` : '';
  const todo = !v.final ? `<p class="sub">This version has lines waiting for you. <a href="/resumes/version/${esc(encodeURIComponent(v.id))}#todo">Review and approve it</a>; it isn't used for jobs until you do.</p>` : '';
  return `<div class="ver"><p><b>${esc(v.name)}</b> <span class="nums">shows <b>${pct(now)}</b> of what ${plural(g.postings, 'matching posting')} require${could > now ? `; with every skill your facts name, including ones only in a skills list: <b>${pct(could)}</b>` : ''}</span></p>
<div class="bar" role="img" aria-label="${now}% shown, ${could}% possible"><i class="could" data-w="${could}"></i><i class="now" data-w="${now}"></i></div>${chips}${todo}</div>`;
}

export function renderMatch({ status, nav, now, nonce, model }) {
  const { versions, gaps, wording, wordingWaits, problem, reading, postings = null } = model;
  const unknown = '<p class="sub">Couldn\'t check this right now: reload in a few seconds.</p>';
  // No postings collected yet: nothing here can be measured, so nothing is shown as done.
  const noJobs = postings === 0;
  const waiting = (title) => `<li><h2>${title}</h2><p class="sub">Waits for your job list: no job postings have been collected yet. The daily run collects them.</p></li>`;
  const gapStep = noJobs ? waiting('Answer the gap questions') : gaps == null ? `<li><h2>Answer the gap questions</h2>${unknown}<a class="ob sm" href="/resumes/gaps">Open them</a></li>` : `<li class="${gaps ? '' : 'done'}"><h2>Answer the gap questions</h2><p class="sub">${gaps ? `${plural(gaps, 'skill')} your target postings require that your facts don't show yet. Answer the ones you've really used, or let Clearlist ask you a question about each to help you remember; Not really costs nothing.` : 'Nothing left to ask right now.'}</p>${gaps ? '<a class="cb sm" href="/resumes/gaps">Answer them</a>' : ''}</li>`;
  const wordStep = noJobs ? waiting('Decide posting wording') : wordingWaits ? '<li><h2>Decide posting wording</h2><p class="sub">Approve a version as a whole page first (step 3); then the wordings its postings use show here.</p></li>' : wording == null ? `<li><h2>Decide posting wording</h2>${unknown}<a class="ob sm" href="/resumes/wording">Open it</a></li>` : `<li class="${wording ? '' : 'done'}"><h2>Decide posting wording</h2><p class="sub">${wording ? `${plural(wording, 'wording')} postings use for things you show, like "CI/CD (Jenkins)". Decide once; tailoring uses them on every job.` : 'All decided.'}</p>${wording ? '<a class="cb sm" href="/resumes/wording">Decide them</a>' : ''}</li>`;
  const anyLeft = (versions || []).some((v) => v.grade?.leftOut?.length);
  const measured = versions != null && !reading && !noJobs;
  const verStep = versions == null ? `<li><h2>Show what you have on each version</h2>${unknown}</li>` : `<li class="${!measured || anyLeft || versions.some((v) => !v.final) || !versions.length ? '' : 'done'}"><h2>Show what you have on each version</h2><p class="sub">Each version's match against its real postings, now and with the skills you already have. Add them, then approve the version.</p>${versions.length ? versions.map((v) => versionBlock(v, reading)).join('') : '<p class="sub">No versions yet: make one in <a href="/resumes">Résumés</a>.</p>'}</li>`;
  const body = `<div class="mp"><h1>Match your postings</h1>
<p class="lede">Three steps, in order, to résumés that show everything you have that your target postings ask for. Only your confirmed facts are used; nothing is added that you haven't said.</p>
${problem ? `<p class="note">${esc(problem)}</p>` : ''}<ol class="steps">${gapStep}${wordStep}${verStep}</ol>
<p class="note">Match = the share of the required skills in your job list's matching postings (senior, lead and manager roles left out) that a version shows. It describes what employers ask for; it doesn't predict callbacks.</p></div>`;
  return layout({ title: 'Match your postings', active: '/resumes', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: JS });
}

const JS = `(() => {
// Bar widths from data attributes (no inline styles under the page's CSP).
for (const i of document.querySelectorAll('.mp .bar i[data-w]')) i.style.width = Math.max(0, Math.min(100, Number(i.dataset.w))) + '%';
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-show]'); if (!f) return;
  e.preventDefault();
  const terms = [...f.querySelectorAll('input[name=term]:checked')].map((x) => x.value);
  if (!terms.length) { toast('Tick at least one skill'); return; }
  const b = f.querySelector('button'); b.disabled = true;
  let r;
  try { r = await post('/api/resume/show-skills', { track: f.dataset.track, terms }); } catch (err) { toast('Not added: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: 'Added ' + r.tools.join(', ') + ' to the Skills line. Approve the new line on the version to use it.' });
  location.href = '/resumes/version/' + encodeURIComponent(f.dataset.track) + '#todo';
});
})();`;
