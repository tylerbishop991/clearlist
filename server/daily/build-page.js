// Build and edit your résumés (Résumés → Build a résumé / Edit). Five steps, each one you steer:
// your notes, the facts read from them (confirm or reject each), the roles you're aiming for, a
// draft (AI, capped), every line (approve, reject or reword), and each page as a whole.
// ?track=<id> narrows the lines and pages to one résumé. Every value goes through esc(); no style attributes.
import { esc, pageLayout as layout, plural } from './render.js';
import { paper } from './resumes-page.js';

const KIND = { headline: 'Header line', summary: 'Summary', bullet: 'Bullet', skills: 'Skills line' };
const words = (ws) => ws.map((x) => (x.added ? `<mark title="Not in the facts it cites">${esc(x.w)}</mark>` : esc(x.w))).join('');

function factRow(f) {
  const btns = f.status === 'proposed' ? `<div class="bbtn"><button type="button" class="cb sm" data-fact="${esc(f.id)}" data-decision="confirmed">Confirm</button><button type="button" class="ob sm" data-fact="${esc(f.id)}" data-decision="rejected">Reject</button></div>`
    : `<div class="bbtn"><button type="button" class="ob sm" data-fact="${esc(f.id)}" data-decision="${f.status === 'confirmed' ? 'rejected' : 'confirmed'}">${f.status === 'confirmed' ? 'Reject' : 'Confirm'}</button></div>`;
  return `<li class="bf ${esc(f.status)}"${f.status === 'proposed' ? ' data-todo' : ''}><div><p><span class="bst">${esc(f.status)}</span>${esc(f.claim)}</p><small>${f.where ? `${esc(f.where)} · ` : ''}from ${esc(f.file)}: “${esc(f.quote)}”</small>${f.problems.length ? `<p class="bprob">${esc(f.problems.join('; '))}</p>` : ''}</div>${btns}</li>`;
}

function lineRow(l) {
  const state = l.stale ? 'needs re-approval' : l.status;
  const btns = `<div class="bbtn">${l.status !== 'approved' || l.stale ? `<button type="button" class="cb sm" data-line="${esc(l.id)}" data-decision="approved"${l.errors.length ? ' data-force' : ''}>${l.errors.length ? 'Approve anyway' : 'Approve'}</button>` : ''}${l.status !== 'rejected' ? `<button type="button" class="ob sm" data-line="${esc(l.id)}" data-decision="rejected">Reject</button>` : ''}<button type="button" class="ob sm" data-reword="${esc(l.id)}">Reword</button></div>`;
  return `<li class="bl ${esc(l.status)}${l.stale ? ' stale' : ''}" id="line-${esc(l.id)}"${l.status === 'proposed' || l.stale ? ' data-todo' : ''}${l.errors.length ? ' data-errors' : ''}><div><p class="bk"><span class="bst">${esc(state)}</span>${esc(KIND[l.kind] || l.kind)}${l.where ? ` · ${esc(l.where)}` : ''}</p>
<p class="btext">${words(l.words)}</p>${l.quotes.length ? `<small>${l.quotes.map((q) => `${esc(q.id)}: “${esc(q.quote)}”`).join(' · ')}</small>` : ''}
${[...l.errors.map((e) => `<p class="bprob">${esc(e)}</p>`), ...l.flags.map((n) => `<p class="bflag">${esc(n)}</p>`), l.stale ? `<p class="bflag bstale">${esc(l.stale)}</p>` : ''].join('')}
<form class="brew" data-rewordform="${esc(l.id)}" hidden><label for="rw-${esc(l.id)}">Your wording</label><textarea id="rw-${esc(l.id)}" name="text" rows="2" maxlength="400">${esc(l.words.map((x) => x.w).join(''))}</textarea><button class="cb sm" type="submit">Save as a new line</button></form></div>${btns}</li>`;
}

export function renderBuild({ status, nav, now, nonce, model }) {
  const { state, track = null, problem = null } = model;
  if (!state) return layout({ title: 'Build a résumé', active: '/resumes', status, nav, now, nonce, theme: 'clean', body: `<div class="board build"><h1>Build a résumé</h1><p class="bnote">${esc(problem || 'The résumé bank could not be read.')}</p></div>` });
  const t = track ? state.tracks.find((x) => x.id === track) : null;
  const run = state.run;
  const runLine = run ? `<p class="brun ${esc(run.state)}" data-run="${esc(run.state)}" role="status">${esc(run.message)}${run.state !== 'running' ? ` Cost $${Number(run.spent || 0).toFixed(2)}.` : ''}</p>` : '';
  const roleRow = (r) => `<li class="bf ${esc(r.status || 'proposed')}"><div><p><span class="bst">${esc(r.status || 'proposed')}</span><b>${esc(r.title)}</b>, ${esc(r.employer)}</p><small>${esc(r.start || '')} to ${esc(r.end || 'now')}${r.location ? ` · ${esc(r.location)}` : ''}${r.kind === 'education' ? ' · education' : ''}</small></div><div class="bbtn">${(r.status || 'proposed') !== 'confirmed' ? `<button type="button" class="cb sm" data-fact="role:${esc(r.id)}" data-decision="confirmed">Confirm</button>` : ''}${r.status !== 'rejected' ? `<button type="button" class="ob sm" data-fact="role:${esc(r.id)}" data-decision="rejected">Reject</button>` : ''}</div></li>`;
  const rolesTodo = (state.roles || []).filter((r) => (r.status || 'proposed') === 'proposed');
  const proposed = state.facts.filter((f) => f.status === 'proposed');
  const others = state.facts.filter((f) => f.status !== 'proposed');
  // One résumé: its lines in page order (header, summary, bullets, skills). All: the ones to review first.
  const lines = t ? t.lineIds.map((id) => state.lines.find((l) => l.id === id)).filter(Boolean)
    : state.lines.filter((l) => l.status === 'proposed' || l.stale || l.tracks.length)
      .sort((a, b) => Number(b.status === 'proposed' || Boolean(b.stale)) - Number(a.status === 'proposed' || Boolean(a.stale)));
  const tracks = t ? [t] : state.tracks;

  const steps = t ? '' : `<section class="card bstep" id="notes" data-panel aria-labelledby="h-notes"><h2 id="h-notes" class="cardh" tabindex="-1">1 · Your notes</h2>
<p class="bnote">Paste what you've done: jobs, dates, tools, results, in your own words. Facts are only ever taken from what's here, quoted word for word.${state.notes.length ? ` Notes so far: ${esc(state.notes.join(', '))}.` : ''}</p>
<form class="bform" data-notes><label for="b-notes" class="vh">Your notes</label><textarea id="b-notes" name="text" rows="6" maxlength="60000" placeholder="2025-2026, SRE coverage at the telecom: on call for…"></textarea><div class="bbtn"><button class="ob" type="submit">Save notes</button><button class="cb" type="button" data-run-start="propose">Read notes into facts (AI, up to $2.50)</button></div></form></section>
<section class="card bstep" id="facts" data-panel aria-labelledby="h-facts"><h2 id="h-facts" class="cardh" tabindex="-1">2 · Facts · <span data-left="facts">${proposed.length + rolesTodo.length}</span> to review</h2>
<p class="bnote">Confirm what's true as quoted. A rejected fact never reaches a résumé. A fact is used only once its job (or school) is confirmed too.</p>
${(state.roles || []).length ? `<h3 class="bh3">Jobs and schooling · ${rolesTodo.length} to review</h3><ul class="blist">${state.roles.map(roleRow).join('')}</ul><h3 class="bh3">Facts</h3>` : ''}
${proposed.length ? `<ul class="blist">${proposed.map(factRow).join('')}</ul>` : '<p class="bnote">Nothing waiting.</p>'}
${others.length ? `<button type="button" class="ob sm bmore" data-toggle="decided" aria-expanded="false">Show ${plural(others.length, 'fact')} already decided</button><ul class="blist" id="decided" hidden>${others.map(factRow).join('')}</ul>` : ''}
${state.conflicts.length ? `<p class="bprob">${esc(state.conflicts.join('; '))}</p>` : ''}</section>
<section class="card bstep" id="goals" data-panel aria-labelledby="h-goals"><h2 id="h-goals" class="cardh" tabindex="-1">3 · You, and the roles you're aiming for</h2>
<form class="bform" data-identity><label for="b-name">Your name</label><textarea id="b-name" name="name" rows="1" maxlength="80">${esc(state.identity?.name || '')}</textarea>
<label for="b-head">Header line (under your name)</label><textarea id="b-head" name="headline" rows="1" maxlength="160">${esc(state.identity?.headlineDefault || '')}</textarea>
<label for="b-contact">Contact, one per line (city, email, phone, LinkedIn)</label><textarea id="b-contact" name="contact" rows="3" maxlength="800">${esc((state.identity?.contact || []).join('\n'))}</textarea>
<div class="bbtn"><button class="ob" type="submit">Save</button></div></form>
<form class="bform" data-goals><label for="b-roles">One role per line</label><textarea id="b-roles" name="roles" rows="4" maxlength="1500">${esc((state.goals.targetRoles || []).join('\n'))}</textarea>
<label for="b-gnotes">Anything to steer the draft (optional)</label><textarea id="b-gnotes" name="notes" rows="2" maxlength="2000">${esc(state.goals.notes || '')}</textarea>
<div class="bbtn"><button class="ob" type="submit">Save roles</button><button class="cb" type="button" data-run-start="draft">Draft résumés (AI, up to $2.50)</button></div></form>
<p class="bnote">The draft proposes résumés and their lines from your confirmed facts only. Nothing is used until you approve it below.</p></section>`;

  const linesTodo = lines.filter((l) => l.status === 'proposed' || l.stale).length;
  const lineSec = `<section class="card bstep" id="lines" data-panel aria-labelledby="h-lines"><h2 id="h-lines" class="cardh" tabindex="-1">${t ? '' : '4 · '}Lines${t ? ` on ${esc(t.name)}` : ''} · <span data-left="lines">${linesTodo}</span> to review</h2>
<p class="bnote">Highlighted words aren't in the facts a line cites: check they're true. Reword writes a new line in the same place, for you to approve.</p>
${lines.length ? `<div class="bcardbar"><span class="bpos" data-pos aria-live="polite"></span><div class="bbtn"><button type="button" class="ob sm" data-move="-1" aria-label="Previous line">← Previous</button><button type="button" class="ob sm" data-move="1" aria-label="Next line">Next →</button><button type="button" class="ob sm" data-all aria-pressed="false">Show all</button></div></div>
<p class="bkeys">Keys: <kbd>a</kbd> approve · <kbd>r</kbd> reject · <kbd>e</kbd> reword · <kbd>j</kbd>/<kbd>k</kbd> next and previous</p>
<ul class="blist bcards" data-cards>${lines.map(lineRow).join('')}</ul>` : '<p class="bnote">No lines yet. Draft résumés first, or add notes and facts.</p>'}</section>`;
  const pageSec = `<section class="card bstep" id="pages" data-panel aria-labelledby="h-pages"><h2 id="h-pages" class="cardh" tabindex="-1">${t ? '' : '5 · '}${t ? 'The page' : 'Pages'}</h2>
${tracks.length ? `<ul class="blist">${tracks.map((x) => `<li class="bt"><div><p><b>${esc(x.name)}</b> ${x.ok ? '<span class="bst approved">final</span>' : x.approved ? '' : '<span class="bst proposed">not approved</span>'}</p><small>${x.targets.length ? `Aimed at ${esc(x.targets.join(', '))}` : ''}</small>${x.todo.length ? `<p class="bflag">To do: ${esc(x.todo.slice(0, 4).join('; '))}${x.todo.length > 4 ? '…' : ''}</p>` : ''}</div><div class="bbtn">${!x.ok && !x.todo.length ? `<button type="button" class="cb sm" data-page="${esc(x.id)}">Approve the page</button>` : ''}${t ? '' : `<a class="ob sm" href="/resumes/build?track=${esc(encodeURIComponent(x.id))}">Edit</a>`}</div>${x.model ? `<div class="bprev">${paper(x.model)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="bnote">No résumés yet.</p>'}
<p class="bnote">A page is used for jobs only once you approve it as a whole, after every line on it is approved.</p></section>`;

  const pagesTodo = tracks.filter((x) => !x.ok).length;
  const STEPS = t ? [['lines', 'Lines', linesTodo], ['pages', 'Page', pagesTodo]]
    : [['notes', 'Notes', 0], ['facts', 'Facts', proposed.length + rolesTodo.length], ['goals', 'You & aim', 0], ['lines', 'Lines', linesTodo], ['pages', 'Pages', pagesTodo]];
  // Open on the step that needs you: facts to confirm, then lines, then a page to approve.
  const start = (STEPS.find(([id, , n]) => n > 0 && id !== 'pages') || STEPS.find(([id, , n]) => id === 'pages' && n > 0 && tracks.some((x) => !x.ok && !x.todo.length)) || STEPS[0])[0];
  const stepper = `<nav class="bsteps" aria-label="Steps"><ol>${STEPS.map(([id, label, n], i) => `<li><button type="button" data-goto="${id}"${id === start ? ' aria-current="step"' : ''}><span class="bnum">${i + 1}</span>${esc(label)}${n ? `<span class="bcount" data-count="${id}">${n}</span>` : `<span class="bcount done" data-count="${id}" aria-label="nothing to review">✓</span>`}</button></li>`).join('')}</ol></nav>`;
  const nextOf = (id) => { const i = STEPS.findIndex(([x]) => x === id); return STEPS[i + 1] ? `<div class="bnext"><button type="button" class="cb" data-goto="${STEPS[i + 1][0]}">Next: ${esc(STEPS[i + 1][1])} →</button></div>` : ''; };
  const withNext = (html, id) => html.replace(/<\/section>$/, `${nextOf(id)}</section>`);
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board build" data-start="${start}">
<p class="crumbs"><a href="/resumes">Résumés</a> / <span>${t ? `Edit ${esc(t.name)}` : 'Build a résumé'}</span></p>
<div class="bh1"><div><h1>${t ? `Edit ${esc(t.name)}` : 'Build a résumé'}</h1><p class="sub">${t ? 'Approve, reject or reword its lines, then approve the page.' : 'Every step is yours to steer: nothing reaches a résumé until you approve it.'}</p></div></div>
${runLine}${state.shape.length ? `<p class="bprob">${esc(state.shape[0])}</p>` : ''}${stepper}${t ? '' : steps.split(/(?=<section class="card bstep")/).map((sec) => withNext(sec.trim(), /id="(\w+)"/.exec(sec)[1])).join('\n')}${withNext(lineSec, 'lines')}${pageSec}</div>`;
  return layout({ title: t ? `Edit ${t.name}` : 'Build a résumé', active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS });
}

const JS = `const root = document.querySelector('.build');
const panels = [...root.querySelectorAll('[data-panel]')];
// One step on screen at a time; the address keeps it (#lines), so a reload comes back to it.
let dirty = false; // a line decided in place: pages and counts elsewhere are recomputed by the server on the next step
function go(id, focus) {
  if (!panels.some((p) => p.id === id)) id = root.dataset.start;
  if (dirty && id !== 'lines') { location.hash = id; return location.reload(); }
  for (const p of panels) p.hidden = p.id !== id;
  root.querySelectorAll('.bsteps button[data-goto]').forEach((b) => { if (b.dataset.goto === id) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  history.replaceState(null, '', '#' + id);
  if (focus) { root.querySelector('.bsteps').scrollIntoView({ block: 'start' }); const h = root.querySelector('#' + id + ' h2'); if (h) h.focus({ preventScroll: true }); }
}
go(location.hash.slice(1) || root.dataset.start);
const done = (msg) => { store.set('clearlist.toast', { msg }); location.reload(); };
async function send(url, body, msg, btn) {
  if (btn) btn.disabled = true;
  try { await post(url, body); done(msg); }
  catch (err) { toast('Not saved: ' + err.message); if (btn) btn.disabled = false; }
}

// Lines: one card at a time (or all), moving on by itself after each decision.
const list = root.querySelector('[data-cards]');
const cards = list ? [...list.children] : [];
let at = Math.max(0, cards.findIndex((c) => c.hasAttribute('data-todo')));
let all = false;
function showCard(i) {
  if (!cards.length) return;
  at = Math.max(0, Math.min(cards.length - 1, i));
  cards.forEach((c, k) => { c.hidden = !all && k !== at; });
  const left = cards.filter((c) => c.hasAttribute('data-todo')).length;
  root.querySelector('[data-pos]').textContent = all ? cards.length + ' lines · ' + left + ' to review' : 'Line ' + (at + 1) + ' of ' + cards.length + ' · ' + left + ' to review';
}
showCard(at);
function nextTodo() {
  for (let k = 1; k <= cards.length; k++) { const i = (at + k) % cards.length; if (cards[i].hasAttribute('data-todo')) return showCard(i); }
  showCard(at);
}

// A decision applies in place: the row, its buttons and the counts change; no reload.
function lessToDo(step) {
  for (const el of root.querySelectorAll('[data-left="' + step + '"]')) el.textContent = Math.max(0, Number(el.textContent) - 1);
  const c = root.querySelector('[data-count="' + step + '"]');
  if (c && !c.classList.contains('done')) { const n = Number(c.textContent) - 1; if (n > 0) c.textContent = n; else { c.textContent = '✓'; c.classList.add('done'); c.setAttribute('aria-label', 'nothing to review'); } }
}
function button(cls, attrs, text) {
  const b = document.createElement('button'); b.type = 'button'; b.className = cls;
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  b.textContent = text; return b;
}
async function decide(btn, kind) {
  const li = btn.closest('li');
  const id = kind === 'line' ? btn.dataset.line : btn.dataset.fact;
  const decision = btn.dataset.decision;
  if (kind === 'line' && btn.hasAttribute('data-force') && !confirm('This line has problems listed under it. Approve it as written anyway?')) return;
  const sibs = [...li.querySelectorAll('.bbtn button')];
  sibs.forEach((b) => { b.disabled = true; });
  try { await post(kind === 'line' ? '/api/resume/line' : '/api/resume/fact', kind === 'line' ? { id, decision, force: btn.hasAttribute('data-force') } : { id, decision }); }
  catch (err) { toast('Not saved: ' + err.message); sibs.forEach((b) => { b.disabled = false; }); return; }
  // A fact or a job decides which lines and pages still stand: the server recomputes them all.
  if (kind !== 'line') return done(decision === 'confirmed' ? 'Confirmed' : 'Rejected');
  dirty = true;
  const good = decision === 'approved' || decision === 'confirmed';
  li.classList.remove('proposed', 'approved', 'rejected', 'confirmed', 'stale');
  li.classList.add(decision);
  li.querySelector('.bst').textContent = decision;
  if (decision === 'approved') { const st = li.querySelector('.bstale'); if (st) st.remove(); }
  if (li.hasAttribute('data-todo')) { li.removeAttribute('data-todo'); lessToDo(kind === 'line' ? 'lines' : 'facts'); }
  const box = li.querySelector('.bbtn'); box.textContent = '';
  if (kind === 'line') {
    box.append(good ? button('ob sm', { 'data-line': id, 'data-decision': 'rejected' }, 'Reject')
      : button('cb sm', Object.assign({ 'data-line': id, 'data-decision': 'approved' }, li.hasAttribute('data-errors') ? { 'data-force': '' } : {}), li.hasAttribute('data-errors') ? 'Approve anyway' : 'Approve'));
    box.append(button('ob sm', { 'data-reword': id }, 'Reword'));
    toast(good ? 'Approved' : 'Rejected');
    const focusCard = () => { const b = cards[at].querySelector('.bbtn button'); if (b) b.focus(); };
    if (!all) setTimeout(() => { nextTodo(); focusCard(); }, 350); else { showCard(at); box.querySelector('button').focus(); }
  }
}

root.addEventListener('click', (e) => {
  const g = e.target.closest('button[data-goto]'); if (g) return go(g.dataset.goto, true);
  const mv = e.target.closest('button[data-move]'); if (mv) return showCard(at + Number(mv.dataset.move));
  const al = e.target.closest('button[data-all]');
  if (al) { all = !all; al.setAttribute('aria-pressed', String(all)); al.textContent = all ? 'One at a time' : 'Show all'; return showCard(at); }
  const tg = e.target.closest('button[data-toggle]');
  if (tg) { const el = document.getElementById(tg.dataset.toggle); el.hidden = !el.hidden; tg.setAttribute('aria-expanded', String(!el.hidden)); tg.textContent = tg.textContent.replace(/^(Show|Hide)/, el.hidden ? 'Show' : 'Hide'); return; }
  const f = e.target.closest('button[data-fact]'); if (f) return decide(f, 'fact');
  const l = e.target.closest('button[data-line]'); if (l) return decide(l, 'line');
  const r = e.target.closest('button[data-reword]');
  if (r) { const form = root.querySelector('form[data-rewordform="' + r.dataset.reword + '"]'); form.hidden = !form.hidden; if (!form.hidden) form.querySelector('textarea').focus(); return; }
  const p = e.target.closest('button[data-page]');
  if (p) return send('/api/resume/page', { track: p.dataset.page }, 'Page approved: it is used for jobs now', p);
  const s = e.target.closest('button[data-run-start]');
  if (s) {
    if (!confirm('This makes a paid AI call (at most $2.50). Go ahead?')) return;
    return send('/api/resume/run', { kind: s.dataset.runStart }, 'Started. This page updates when it finishes.', s);
  }
});
document.addEventListener('keydown', (e) => {
  const panel = root.querySelector('#lines');
  if (!panel || panel.hidden || !cards.length || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (e.repeat && /^[are]$/.test(e.key)) return; // a held key must not approve line after line
  if (all && /^[are]$/.test(e.key)) return; // with every line showing, use the buttons on the line you mean
  const pick = (sel) => cards[at].querySelector(sel);
  if (e.key === 'j' || e.key === 'ArrowRight') { e.preventDefault(); showCard(at + 1); }
  else if (e.key === 'k' || e.key === 'ArrowLeft') { e.preventDefault(); showCard(at - 1); }
  else if (e.key === 'a' && pick('button[data-decision="approved"]')) pick('button[data-decision="approved"]').click();
  else if (e.key === 'r' && pick('button[data-decision="rejected"]')) pick('button[data-decision="rejected"]').click();
  else if (e.key === 'e' && pick('button[data-reword]')) { e.preventDefault(); pick('button[data-reword]').click(); }
});
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.matches('form[data-rewordform]')) { e.preventDefault(); return send('/api/resume/reword', { id: f.dataset.rewordform, text: f.text.value }, 'Saved as a new line: approve it when you are happy', f.querySelector('button')); }
  if (f.matches('form[data-notes]')) { e.preventDefault(); return send('/api/resume/notes', { text: f.text.value }, 'Notes saved', f.querySelector('button[type=submit]')); }
  if (f.matches('form[data-identity]')) { e.preventDefault(); return send('/api/resume/identity', { name: f.elements.name.value, headline: f.elements.headline.value, contact: f.elements.contact.value.split('\\n') }, 'Saved', f.querySelector('button[type=submit]')); }
  if (f.matches('form[data-goals]')) { e.preventDefault(); return send('/api/resume/goals', { roles: f.roles.value.split('\\n'), notes: f.notes.value }, 'Roles saved', f.querySelector('button[type=submit]')); }
});
// While an AI step runs, check every few seconds and reload when it finishes.
if (document.querySelector('[data-run="running"]')) {
  const tick = async () => { try { const r = await (await fetch('/api/resume/run')).json(); if (r.run && r.run.state !== 'running') return location.reload(); } catch {} setTimeout(tick, 3000); };
  setTimeout(tick, 3000);
}`;

const CSS = `
.build .card { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; margin-top:14px; min-width:0; }
.build .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 6px; }
.build .crumbs { font-size:13px; color:#5A5F6B; margin:0 0 8px; padding:0; } .build .crumbs a { color:#101114; }
.build .bnote { margin:6px 0 0; font-size:13.5px; color:#5A5F6B; overflow-wrap:anywhere; }
.build .bprob { margin:6px 0 0; font-size:13px; color:#8A2B1D; font-weight:600; overflow-wrap:anywhere; } .build .bflag { margin:4px 0 0; font-size:13px; color:#6B4500; overflow-wrap:anywhere; }
.build .brun { margin:12px 0 0; padding:10px 14px; border-radius:12px; background:#EEF0F3; color:#101114; font-size:14px; } .build .brun.failed { background:#FDE4E1; color:#8A2B1D; } .build .brun.done { background:#E6F6EE; color:#0B5A3C; }
.build .bform { display:grid; gap:8px; margin-top:10px; } .build .bform label { font:500 12.5px var(--sans); color:#393D47; }
.build textarea { width:100%; box-sizing:border-box; min-height:44px; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px/1.45 var(--sans); color:#101114; background:#FFFFFF; resize:vertical; }
.build .bbtn { display:flex; gap:8px; flex-wrap:wrap; align-items:center; } .build .sm { min-height:36px; padding:0 12px; font-size:13px; }
.build .blist { list-style:none; margin:10px 0 0; padding:0; display:grid; gap:10px; }
.build .blist > li { display:flex; justify-content:space-between; gap:10px 14px; flex-wrap:wrap; border-top:1px solid #EEF0F3; padding-top:10px; min-width:0; } .build .blist > li > div:first-child { flex:1 1 320px; min-width:0; }
.build .blist p { margin:0; } .build .blist small { display:block; margin-top:4px; color:#5A5F6B; font-size:12.5px; overflow-wrap:anywhere; }
.build .btext { font-size:14.5px; color:#101114; overflow-wrap:anywhere; } .build .btext mark { background:#FFE6D0; color:#5C2B05; border-radius:3px; padding:0 2px; }
.build .bh3 { margin:14px 0 0; font:600 13px var(--sans); color:#393D47; }
.build .bk { font-size:12.5px; color:#5A5F6B; margin-bottom:3px !important; }
.build .bst { display:inline-block; margin-right:8px; font:600 10.5px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:6px; padding:1px 6px; background:#EEF0F3; color:#393D47; }
.build .bst.approved, .build .bf.confirmed .bst, .build .bl.approved .bst { background:#E6F6EE; color:#0B5A3C; } .build .bl.rejected .bst, .build .bf.rejected .bst { background:#FDE4E1; color:#8A2B1D; } .build .bl.stale .bst, .build .bst.proposed { background:#F5EAD3; color:#6B4500; }
.build .bl.rejected .btext { color:#5A5F6B; text-decoration:line-through; }
.build .brew { display:grid; gap:6px; margin-top:8px; } .build .brew[hidden] { display:none; } .build .brew label { font:500 12.5px var(--sans); color:#393D47; }
.build .bmore { margin-top:10px; } .build .blist[hidden] { display:none; }
.build button:focus-visible, .build a:focus-visible, .build textarea:focus, .build summary:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.build [data-panel][hidden], .build .blist > li[hidden] { display:none; }
.build .bsteps { margin-top:16px; position:sticky; top:60px; z-index:3; background:var(--desk, #F5F6F8); padding:8px 0; }
.build .bsteps ol { list-style:none; margin:0; padding:0; display:flex; gap:8px; flex-wrap:wrap; }
.build .bsteps button { display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:0 14px; border:1px solid #D9DCE2; border-radius:999px; background:#FFFFFF; font:600 14px var(--sans); color:#393D47; cursor:pointer; }
.build .bsteps button[aria-current="step"] { background:#101114; border-color:#101114; color:#FFFFFF; }
.build .bnum { display:inline-grid; place-items:center; width:22px; height:22px; border-radius:50%; background:#EEF0F3; color:#101114; font:700 12px var(--sans); }
.build .bsteps button[aria-current="step"] .bnum { background:#FFFFFF; }
.build .bcount { min-width:22px; height:22px; padding:0 6px; border-radius:999px; background:#F5EAD3; color:#6B4500; font:700 12px/22px var(--sans); text-align:center; }
.build .bcount.done { background:#E6F6EE; color:#0B5A3C; }
.build .bnext { display:flex; justify-content:flex-end; margin-top:16px; }
.build .bcardbar { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-top:12px; } .build .bpos { font:600 14px var(--sans); color:#101114; }
.build .bkeys { margin:6px 0 0; font-size:12.5px; color:#5A5F6B; } .build kbd { font:600 11px var(--mono); border:1px solid #D9DCE2; border-bottom-width:2px; border-radius:5px; padding:0 5px; background:#FFFFFF; color:#101114; }
.build .bcards > li { border:1px solid #E6E8ED; border-radius:16px; padding:16px; background:#FBFBFC; }
.build .bcards .btext { font-size:16px; line-height:1.5; }
.build .bprev { flex-basis:100%; margin-top:8px; border:1px solid #E6E8ED; border-radius:12px; padding:16px; background:#FBFBFC; font:14px/1.5 var(--sans); color:#101114; max-height:480px; overflow:auto; }
.build .bprev p { margin:2px 0; } .build .bprev ul { margin:4px 0 8px; padding-left:18px; } .build .bprev h4 { margin:12px 0 4px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; border-bottom:1px solid #E6E8ED; padding-bottom:3px; }
.build .bprev .rname { font:700 17px var(--sans); } .build .bprev .rrh { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; } .build .bprev .rrh span { font-size:13px; color:#5A5F6B; }
@media (max-width:600px) { .build .sm { min-height:44px; } .build .bsteps { position:static; } .build .bsteps button { padding:0 10px; font-size:13px; } }
`;
