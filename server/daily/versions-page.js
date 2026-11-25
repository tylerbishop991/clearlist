// Résumé versions beside your original (Résumés tab). Two pages:
//   /resumes/original      your uploaded résumé on the left, what was read from it on the right: the
//                          jobs and facts to confirm (each quoted word for word) before any version.
//   /resumes/version/<id>  one version beside your original, row by row: Same, Reworded (new words
//                          marked) or New claim (nothing in your original behind it), plus what this
//                          version leaves out. Accept, reject or edit each line, undo, then approve.
// Every value goes through esc(); no style attributes (CSP).
import { esc, pageLayout as layout, plural } from './render.js';
import { paper } from './resumes-page.js';

const KIND = { headline: 'Header line', summary: 'Summary', bullet: 'Bullet', skills: 'Skills line' };
// Same: word for word. Reworded: only your original's words. Adds words: built on your original, with
// words it doesn't say (marked: check each). New claim: nothing in your original behind it.
const LABEL = { same: ['Same', 'vsame'], reworded: ['Reworded', 'vrew'], adds: ['Adds words', 'vadd'], new: ['New claim', 'vnew'] };
const words = (ws) => ws.map((x) => (x.added ? `<mark title="Not in your original">${esc(x.w)}</mark>` : esc(x.w))).join('');
const runLine = (run) => (run ? `<p class="brun ${esc(run.state)}" data-run="${esc(run.state)}" role="status">${esc(run.message)}${run.state !== 'running' ? ` Cost $${Number(run.spent || 0).toFixed(2)}.` : ''}</p>` : '');

function originalCol(orig) {
  if (!orig) return '<p class="vnote">No original yet.</p>';
  if (orig.missing) return `<p class="vprob">The file ${esc(orig.file)} is missing; upload your résumé again.</p>`;
  return `<div class="vorig">${orig.lines.map((o) => (o.heading ? `<h4>${esc(o.text)}</h4>` : `<p>${esc(o.text)}</p>`)).join('')}</div>`;
}

// ---------- What was read from your original ----------
export function renderOriginal({ status, nav, now, nonce, model }) {
  const { state, original, problem } = model;
  const roles = state?.roles || [], facts = state?.facts || [];
  const rolesTodo = roles.filter((r) => (r.status || 'proposed') === 'proposed');
  const factsTodo = facts.filter((f) => f.status === 'proposed');
  const todo = rolesTodo.length + factsTodo.length;
  const btn = (id, d, label, cls) => `<button type="button" class="${cls} sm" data-fact="${esc(id)}" data-decision="${d}">${label}</button>`;
  const roleLi = (r) => `<li class="${esc(r.status || 'proposed')}"><div><p><span class="bst">${esc(r.status || 'proposed')}</span><b>${esc(r.title)}</b>, ${esc(r.employer)}</p><small>${esc(r.start || '')} to ${esc(r.end || 'now')}${r.kind === 'education' ? ' · education' : ''}</small></div><div class="bbtn">${(r.status || 'proposed') !== 'confirmed' ? btn(`role:${r.id}`, 'confirmed', 'Confirm', 'cb') : ''}${r.status !== 'rejected' ? btn(`role:${r.id}`, 'rejected', 'Reject', 'ob') : ''}</div></li>`;
  const factLi = (f) => `<li class="${esc(f.status)}"><div><p><span class="bst">${esc(f.status)}</span>${esc(f.claim)}</p><small>${f.where ? `${esc(f.where)} · ` : ''}“${esc(f.quote)}”</small>${f.problems.length ? `<p class="vprob">${esc(f.problems.join('; '))}</p>` : ''}</div><div class="bbtn">${f.status !== 'confirmed' ? btn(f.id, 'confirmed', 'Confirm', 'cb') : ''}${f.status !== 'rejected' ? btn(f.id, 'rejected', 'Reject', 'ob') : ''}</div></li>`;
  const read = state ? `${runLine(state.run)}
<div class="vbar"><p><b>${todo ? `${plural(todo, 'item')} to confirm` : 'Everything read is decided'}</b></p><div class="bbtn">${todo ? '<button type="button" class="cb" data-confirm-all>Confirm the facts whose quotes match word for word</button>' : ''}<button type="button" class="ob" data-run-start="propose">Read it again (AI, up to $2.50)</button></div></div>
<h3 class="vh3">Jobs and schooling</h3>${roles.length ? `<ul class="vlist">${roles.map(roleLi).join('')}</ul>` : '<p class="vnote">Nothing read yet. Press <b>Read it</b>.</p>'}
<h3 class="vh3">Facts, each quoted from your résumé</h3>${facts.length ? `<ul class="vlist">${[...factsTodo, ...facts.filter((f) => f.status !== 'proposed')].map(factLi).join('')}</ul>` : ''}` : `<p class="vprob">${esc(problem || 'The résumé bank could not be read.')}</p>`;
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board vers">
<p class="crumbs"><a href="/resumes">Résumés</a> / <span>Your original</span></p>
<div class="bh1"><div><h1>What we read</h1><p class="sub">Your résumé on the left; what Clearlist read from it on the right. Confirm each job (employer, title and dates go on the page as they are) and the facts. Versions are written only from what you confirm.</p></div></div>
<div class="vsplit"><section class="card" aria-labelledby="v-o"><h2 id="v-o" class="cardh">Your original${original?.file ? ` · ${esc(original.file)}` : ''}</h2>${originalCol(original)}</section>
<section class="card" aria-labelledby="v-r"><h2 id="v-r" class="cardh">What we read</h2>${read}</section></div></div>`;
  return layout({ title: 'Your original', active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS });
}

// ---------- One version beside your original ----------
function row(r) {
  const [label, cls] = LABEL[r.label];
  const state = r.stale ? 'needs re-approval' : r.status;
  const todo = r.status === 'proposed' || r.stale;
  return `<li class="vrow ${esc(r.status)}${todo ? ' todo' : ''}" id="row-${esc(r.id)}" data-line-id="${esc(r.id)}"${todo ? ' data-todo' : ''}${r.errors.length ? ' data-errors' : ''}>
<div class="vl">${r.from.length ? r.from.map((t) => `<p>${esc(t)}</p>`).join('') : `<p class="vnote">${r.label === 'new' ? 'Not in your original' : '—'}</p>`}</div>
<div class="vr"><p class="vk"><span class="vtag ${cls}">${label}</span><span class="bst">${esc(state)}</span>${esc(KIND[r.kind] || r.kind)}${r.where ? ` · ${esc(r.where)}` : ''}</p>
<p class="vtext">${words(r.words)}</p>
${[...r.errors.map((e) => `<p class="vprob">${esc(e)}</p>`), ...r.flags.map((n) => `<p class="vflag">${esc(n)}</p>`), r.stale ? `<p class="vflag">${esc(r.stale)}</p>` : ''].join('')}
<form class="vedit" data-rewordform="${esc(r.id)}" hidden><label for="rw-${esc(r.id)}">Your wording</label><textarea id="rw-${esc(r.id)}" name="text" rows="2" maxlength="400">${esc(r.words.map((x) => x.w).join(''))}</textarea><button class="cb sm" type="submit">Save my wording</button></form>
<div class="bbtn">${todo || r.status === 'rejected' ? `<button type="button" class="cb sm" data-line="${esc(r.id)}" data-decision="approved"${r.errors.length ? ' data-force' : ''}>${r.errors.length ? 'Accept anyway' : 'Accept'}</button>` : ''}${r.status !== 'rejected' ? `<button type="button" class="ob sm" data-line="${esc(r.id)}" data-decision="rejected">Reject</button>` : ''}<button type="button" class="ob sm" data-reword="${esc(r.id)}">Edit</button>${!todo ? `<button type="button" class="ob sm" data-line="${esc(r.id)}" data-decision="proposed">Undo</button>` : ''}</div></div></li>`;
}

export function renderVersion({ status, nav, now, nonce, model }) {
  const { cmp, run } = model;
  const t = cmp.track;
  const todo = cmp.rows.filter((r) => r.status === 'proposed' || r.stale).length;
  const counts = { same: 0, reworded: 0, adds: 0, new: 0 };
  for (const r of cmp.rows) counts[r.label]++;
  const summary = `${plural(cmp.rows.length, 'line')}: ${counts.same} same, ${counts.reworded} reworded, <b class="vaddc">${counts.adds} adding words</b>, <b class="vnewc">${plural(counts.new, 'new claim')}</b>${cmp.left.length ? `, ${cmp.left.length} left out` : ''}`;
  const approve = t.ok ? '<span class="vdone">Approved: this version is used for jobs</span>'
    : t.todo.length ? `<span class="vnote">To approve: ${esc(t.todo[0])}${t.todo.length > 1 ? ` (+${t.todo.length - 1} more)` : ''}</span>`
      : `<button type="button" class="cb" data-page="${esc(t.id)}">Approve this version</button>`;
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board vers" data-track="${esc(t.id)}">
<p class="crumbs"><a href="/resumes">Résumés</a> / <span>${esc(t.name)}</span></p>
<div class="bh1"><div><h1>${esc(t.name)}</h1><p class="sub">Aimed at ${esc(t.targets.join(', ') || 'no titles yet')}. Your original on the left, this version on the right.</p></div></div>
${runLine(run)}${cmp.original ? '' : '<p class="vprob">Upload your original résumé on the Résumés tab to see this version beside it. Until then the left side is empty.</p>'}
<div class="vbar vsticky"><p>${summary} · <b data-left>${todo}</b> to decide</p><div class="bbtn"><button type="button" class="ob sm" data-next>Next to decide (n)</button><button type="button" class="ob sm" data-safe>Accept all “Same” lines</button>${approve}</div></div>
<p class="vkeys">Keys: <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>a</kbd> accept · <kbd>r</kbd> reject · <kbd>e</kbd> edit · <kbd>u</kbd> undo · <kbd>n</kbd> next to decide</p>
<div class="vhead" aria-hidden="true"><span>Your original</span><span>${esc(t.name)}</span></div>
<ol class="vrows" data-rows>${cmp.rows.map(row).join('')}</ol>
${cmp.left.length ? `<section class="card" aria-labelledby="v-left"><h2 id="v-left" class="cardh">Left out of this version · ${cmp.left.length}</h2><ul class="vleft">${cmp.left.map((o) => `<li><span>${esc(o.section)}</span>${esc(o.text)}</li>`).join('')}</ul></section>` : ''}
${t.model ? `<section class="card" aria-labelledby="v-page"><h2 id="v-page" class="cardh">The whole page</h2><div class="vpaper">${paper(t.model)}</div></section>` : ''}</div>`;
  return layout({ title: t.name, active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS });
}

const JS = `const root = document.querySelector('.vers');
const done = (msg, hash) => { store.set('clearlist.toast', { msg }); if (hash) location.hash = hash; location.reload(); };
async function send(url, body, msg, btn) {
  if (btn) btn.disabled = true;
  try { const r = await post(url, body); done(typeof msg === 'function' ? msg(r) : msg); }
  catch (err) { toast('Not saved: ' + err.message); if (btn) btn.disabled = false; }
}
const rows = [...root.querySelectorAll('.vrow')];
let at = Math.max(0, rows.findIndex((r) => r.hasAttribute('data-todo')));
function mark(i, scroll) {
  if (!rows.length) return;
  at = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach((r, k) => r.classList.toggle('cur', k === at));
  if (scroll) rows[at].scrollIntoView({ block: 'center', behavior: 'smooth' });
}
mark(at, false);
function nextTodo() { for (let k = 1; k <= rows.length; k++) { const i = (at + k) % rows.length; if (rows[i].hasAttribute('data-todo')) return mark(i, true); } toast('Nothing left to decide'); }
// A line decision is saved, then the page is drawn again from the server (the version's checks,
// what's left out and the approve button all depend on it); you come back to the same line.
async function decide(btn) {
  const row = btn.closest('.vrow');
  if (btn.hasAttribute('data-force') && !confirm('This line has problems listed under it. Accept it as written anyway?')) return;
  row.querySelectorAll('.bbtn button').forEach((b) => { b.disabled = true; });
  try { await post('/api/resume/line', { id: btn.dataset.line, decision: btn.dataset.decision, force: btn.hasAttribute('data-force') }); }
  catch (err) { toast('Not saved: ' + err.message); row.querySelectorAll('.bbtn button').forEach((b) => { b.disabled = false; }); return; }
  store.set('clearlist.vrow', row.dataset.lineId);
  store.set('clearlist.vnext', btn.dataset.decision !== 'proposed');
  location.reload();
}
const back = store.get('clearlist.vrow'), advance = store.get('clearlist.vnext');
if (back) { const i = rows.findIndex((r) => r.dataset.lineId === back); if (i >= 0) { mark(i, true); if (advance) nextTodo(); } }
root.addEventListener('click', async (e) => {
  const l = e.target.closest('button[data-line]'); if (l) return decide(l);
  const r = e.target.closest('button[data-reword]');
  if (r) { const f = root.querySelector('form[data-rewordform="' + r.dataset.reword + '"]'); f.hidden = !f.hidden; if (!f.hidden) f.querySelector('textarea').focus(); return; }
  if (e.target.closest('button[data-next]')) return nextTodo();
  const sf = e.target.closest('button[data-safe]');
  if (sf) {
    const same = rows.filter((x) => x.hasAttribute('data-todo') && x.querySelector('.vsame') && !x.hasAttribute('data-errors'));
    if (!same.length) return toast('No undecided Same lines');
    sf.disabled = true;
    let n = 0;
    try { for (const x of same) { await post('/api/resume/line', { id: x.dataset.lineId, decision: 'approved' }); n++; } }
    catch (err) { return done('Accepted ' + n + ' of ' + same.length + '; stopped at one that needs a look: ' + err.message); }
    return done('Accepted ' + n + ' line(s) that match your original word for word');
  }
  const p = e.target.closest('button[data-page]'); if (p) return send('/api/resume/page', { track: p.dataset.page }, 'Approved: this version is used for jobs now', p);
  const f = e.target.closest('button[data-fact]'); if (f) return send('/api/resume/fact', { id: f.dataset.fact, decision: f.dataset.decision }, f.dataset.decision === 'confirmed' ? 'Confirmed' : 'Rejected', f);
  const ca = e.target.closest('button[data-confirm-all]');
  if (ca) return send('/api/resume/confirm-all', {}, (o) => 'Confirmed ' + o.facts + ' fact(s)' + (o.left.length ? '; ' + o.left.length + ' need a look' : '') + '. Confirm each job yourself.', ca);
  const s = e.target.closest('button[data-run-start]');
  if (s) { if (!confirm('This makes a paid AI call (at most $2.50). Go ahead?')) return; return send('/api/resume/run', { kind: s.dataset.runStart }, 'Started. This page updates when it finishes.', s); }
});
document.addEventListener('keydown', (e) => {
  if (!rows.length || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
  const pick = (sel) => rows[at].querySelector(sel);
  if (e.key === 'j') { e.preventDefault(); mark(at + 1, true); }
  else if (e.key === 'k') { e.preventDefault(); mark(at - 1, true); }
  else if (e.key === 'n') { e.preventDefault(); nextTodo(); }
  else if (e.key === 'a' && pick('button[data-decision="approved"]')) pick('button[data-decision="approved"]').click();
  else if (e.key === 'r' && pick('button[data-decision="rejected"]')) pick('button[data-decision="rejected"]').click();
  else if (e.key === 'u' && pick('button[data-decision="proposed"]')) pick('button[data-decision="proposed"]').click();
  else if (e.key === 'e' && pick('button[data-reword]')) { e.preventDefault(); pick('button[data-reword]').click(); }
});
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.matches('form[data-rewordform]')) { e.preventDefault(); store.set('clearlist.vrow', f.dataset.rewordform); return send('/api/resume/reword', { id: f.dataset.rewordform, text: f.text.value }, 'Saved your wording: accept it when you are happy', f.querySelector('button')); }
});
if (document.querySelector('[data-run="running"]')) {
  const tick = async () => { try { const r = await (await fetch('/api/resume/run')).json(); if (r.run && r.run.state !== 'running') return location.reload(); } catch {} setTimeout(tick, 3000); };
  setTimeout(tick, 3000);
}`;

const CSS = `
.vers .card { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; margin-top:14px; min-width:0; }
.vers .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 8px; overflow-wrap:anywhere; }
.vers .crumbs { font-size:13px; color:#5A5F6B; margin:0 0 8px; padding:0; } .vers .crumbs a { color:#101114; }
.vers .vnote { margin:4px 0 0; font-size:13px; color:#5A5F6B; } .vers .vprob { margin:4px 0 0; font-size:13px; color:#8A2B1D; font-weight:600; overflow-wrap:anywhere; } .vers .vflag { margin:4px 0 0; font-size:13px; color:#6B4500; }
.vers .brun { margin:12px 0 0; padding:10px 14px; border-radius:12px; background:#EEF0F3; color:#101114; font-size:14px; } .vers .brun.failed { background:#FDE4E1; color:#8A2B1D; } .vers .brun.done { background:#E6F6EE; color:#0B5A3C; }
.vers .vsplit { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:14px; }
.vers .vorig { font:14px/1.5 var(--sans); color:#101114; max-height:75vh; overflow:auto; } .vers .vorig p { margin:2px 0; } .vers .vorig h4 { margin:12px 0 4px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; }
.vers .vbar { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-top:12px; } .vers .vbar p { margin:0; font-size:14px; color:#101114; }
.vers .vsticky { position:sticky; top:60px; z-index:3; background:var(--desk, #F5F6F8); padding:10px 0; }
.vers .bbtn { display:flex; gap:8px; flex-wrap:wrap; align-items:center; } .vers .bbtn > * { max-width:100%; white-space:normal; text-align:left; } .vers .vorig { overflow-wrap:anywhere; } .vers .sm { min-height:36px; padding:0 12px; font-size:13px; }
.vers .vh3 { margin:14px 0 0; font:600 13px var(--sans); color:#393D47; }
.vers .vlist { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:8px; }
.vers .vlist li { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; border-top:1px solid #EEF0F3; padding-top:8px; } .vers .vlist li > div:first-child { flex:1 1 240px; min-width:0; }
.vers .vlist p { margin:0; } .vers .vlist small { display:block; margin-top:3px; color:#5A5F6B; font-size:12.5px; overflow-wrap:anywhere; }
.vers .bst { display:inline-block; margin-right:8px; font:600 10.5px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:6px; padding:1px 6px; background:#EEF0F3; color:#393D47; }
.vers .confirmed .bst, .vers .approved .bst { background:#E6F6EE; color:#0B5A3C; } .vers .rejected .bst { background:#FDE4E1; color:#8A2B1D; } .vers .proposed .bst, .vers .todo .bst { background:#F5EAD3; color:#6B4500; }
.vers .vkeys { margin:4px 0 0; font-size:12.5px; color:#5A5F6B; } .vers kbd { font:600 11px var(--mono); border:1px solid #D9DCE2; border-bottom-width:2px; border-radius:5px; padding:0 5px; background:#FFFFFF; color:#101114; }
.vers .vhead { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.3fr); gap:14px; margin-top:12px; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; }
.vers .vrows { list-style:none; margin:6px 0 0; padding:0; display:grid; gap:8px; }
.vers .vrow { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.3fr); gap:14px; background:#FFFFFF; border:1px solid #E6E8ED; border-radius:14px; padding:12px 14px; scroll-margin-top:140px; }
.vers .vrow.cur { border-color:#101114; box-shadow:0 0 0 2px #10111422; } .vers .vrow.rejected .vtext { color:#5A5F6B; text-decoration:line-through; }
.vers .vl { font-size:13.5px; color:#393D47; overflow-wrap:anywhere; border-right:1px dashed #E6E8ED; padding-right:12px; } .vers .vl p { margin:0 0 4px; }
.vers .vr { min-width:0; display:grid; gap:6px; } .vers .vr p { margin:0; } .vers .vk { font-size:12.5px; color:#5A5F6B; }
.vers .vtext { font-size:15px; line-height:1.5; color:#101114; overflow-wrap:anywhere; } .vers .vtext mark { background:#FFE6D0; color:#5C2B05; border-radius:3px; padding:0 2px; }
.vers .vtag { display:inline-block; margin-right:6px; font:600 11px var(--sans); border-radius:6px; padding:1px 7px; } .vers .vsame { background:#EEF0F3; color:#393D47; } .vers .vrew { background:#E3ECFB; color:#1F3F8C; } .vers .vnew { background:#FDE4E1; color:#8A2B1D; }
.vers .vnewc { color:#8A2B1D; } .vers .vaddc { color:#6B4500; } .vers .vadd { background:#F5EAD3; color:#6B4500; }
.vers .vedit { display:grid; gap:6px; } .vers .vedit[hidden] { display:none; } .vers .vedit label { font:500 12.5px var(--sans); color:#393D47; }
.vers textarea { width:100%; box-sizing:border-box; min-height:44px; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px/1.45 var(--sans); color:#101114; background:#FFFFFF; resize:vertical; }
.vers .vleft { list-style:none; margin:0; padding:0; display:grid; gap:6px; font-size:14px; color:#393D47; } .vers .vleft span { display:inline-block; min-width:90px; margin-right:8px; font:500 11px var(--mono); text-transform:uppercase; color:#5A5F6B; }
.vers .vdone { font:600 14px var(--sans); color:#0B5A3C; }
.vers .vpaper { border:1px solid #E6E8ED; border-radius:12px; padding:16px; background:#FBFBFC; font:14px/1.5 var(--sans); color:#101114; } .vers .vpaper p { margin:2px 0; } .vers .vpaper ul { margin:4px 0 8px; padding-left:18px; } .vers .vpaper h4 { margin:12px 0 4px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; } .vers .vpaper .rname { font:700 17px var(--sans); } .vers .vpaper .rrh { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; }
.vers button:focus-visible, .vers a:focus-visible, .vers textarea:focus { outline:2px solid #101114; outline-offset:2px; }
@media (max-width:860px) { .vers .vsplit, .vers .vrow, .vers .vhead { grid-template-columns:minmax(0,1fr); } .vers .vl { border-right:0; border-bottom:1px dashed #E6E8ED; padding:0 0 8px; } .vers .vhead { display:none; } .vers .vsticky { position:static; } }
@media (max-width:600px) { .vers .sm { min-height:44px; } }
`;
