// Résumés › Fill the gaps: the few skills your target postings ask for most that your facts don't
// show yet. One card per skill. Clearlist can ask about them for you: the interviewer writes one
// open-ended question per skill, built on something you already confirmed, and that question replaces
// the plain prompt on its card. Answer in your own words (an answered question is read into facts for
// you to confirm), or "Not really" (never asked again, no penalty).
import { esc, pageLayout as layout, plural } from './render.js';
import { gapKey } from '../resume/gaps.js';

const CSS = `
.fg { max-width:760px; margin:0 auto; padding:24px 20px 64px; }
.fg h1 { margin:0 0 4px; font:700 30px/1.2 var(--sans); text-wrap:balance; }
.fg p.lede { margin:0 0 16px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.fg ol { list-style:none; margin:0; padding:0; display:grid; gap:12px; }
.fg li { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:14px 16px; }
.fg li h2 { margin:0; font:600 17px var(--sans); }
.fg li .why { margin:2px 0 10px; color:#5A5F6B; font-size:13px; text-wrap:pretty; }
.fg li .ask { margin:0 0 8px; font:500 15px/1.45 var(--sans); color:#101114; text-wrap:pretty; }
.fg form { display:grid; gap:8px; }
.fg label { display:grid; gap:4px; font:600 13px var(--sans); }
.fg textarea, .fg select { width:100%; box-sizing:border-box; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px var(--sans); background:#FFFFFF; color:#101114; }
.fg textarea { min-height:60px; }
.fg .row { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.fg .btns { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.fg .askbar { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin:0 0 14px; padding:12px 14px; border-radius:14px; background:#F4F6FA; font-size:13.5px; color:#393D47; }
.fg .note { color:#5A5F6B; font-size:13px; margin:12px 0 0; }
@media (max-width:520px) { .fg .row { grid-template-columns:1fr; } }
`;

// The server's own key, so "A or B" in either order is one skill here too.
const keyOf = gapKey;

function card(q, i, { roleOpts, hasRoles, asked }) {
  const head = `<h2>${esc(q.term)}</h2><p class="why">Required in ${plural(q.postings, 'posting')} for ${esc(q.versions.map((v) => v.name).join(', '))}.</p>`;
  const notReally = '<button class="ob sm" type="button" data-notreally>Not really</button>';
  if (asked?.status === 'answered') return `<li data-term="${esc(q.term)}" data-qid="${esc(asked.id)}">${head}<p class="ask">${esc(asked.ask)}</p><p class="why">You answered this. Confirm the facts read from your answer in <a href="/resumes/original">What we read</a>; then this skill counts. If nothing came out of it, read it again, or say Not really.</p><div class="btns"><button class="ob sm" type="button" data-reread>Read my answer again</button>${notReally}</div></li>`;
  if (asked) {
    // The interviewer's question, built on a fact you confirmed; your answer is read into facts for you to confirm.
    return `<li data-term="${esc(q.term)}" data-qid="${esc(asked.id)}">${head}<p class="ask">${esc(asked.ask)}</p>
<form data-answer><label for="g-t${i}">Your answer, in your own words</label><textarea id="g-t${i}" name="text" maxlength="1500" required></textarea>
<div class="btns"><button class="cb sm" type="submit">Save my answer</button>${notReally}</div></form></li>`;
  }
  return `<li data-term="${esc(q.term)}">${head}
<form data-gap><label for="g-t${i}">What did you do with it? In your own words, as you'd say it in an interview.</label><textarea id="g-t${i}" name="text" maxlength="300" placeholder="For example: Used ${esc(q.term.split(/\s+or\s+/i)[0])} to … on …"></textarea>
<div class="row"><label>Where<select name="roleId">${roleOpts || '<option value="">Confirm a job or school in What we read first</option>'}</select></label><label>How often<select name="often"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="occasionally" selected>Occasionally</option><option value="a few times">A few times</option></select></label></div>
<div class="btns"><button class="cb sm" type="submit"${hasRoles ? '' : ' disabled'}>I've used it: add it</button>${notReally}</div></form></li>`;
}

export function renderGaps({ status, nav, now, nonce, model }) {
  const { questions, roles, problem, dismissedAny, asked = [], running = false } = model;
  const roleOpts = roles.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}, ${esc(r.employer)}</option>`).join('');
  // The latest question per skill (open or answered); skipped ones are gone with their skill.
  const byTerm = new Map(asked.filter((a) => a.status === 'open' || a.status === 'answered').map((a) => [keyOf(a.term), a]));
  const unasked = questions.filter((q) => !byTerm.has(keyOf(q.term))).length;
  // New questions only once the open ones are answered or skipped (the server refuses otherwise).
  const openShown = questions.some((q) => byTerm.get(keyOf(q.term))?.status === 'open');
  const items = questions.map((q, i) => card(q, i, { roleOpts, hasRoles: roles.length > 0, asked: byTerm.get(keyOf(q.term)) })).join('');
  const askbar = running ? '<div class="askbar" data-running>Clearlist is working on your last step. This page updates when it finishes.</div>'
    : unasked && roles.length && !openShown ? '<div class="askbar"><span>Not sure what to say? Clearlist can ask you one question per skill, built on work you already confirmed, to help you remember.</span><button class="ob sm" type="button" data-ask>Ask me questions</button></div>' : '';
  const body = `<div class="fg"><h1>Fill the gaps</h1>
<p class="lede">The skills your target postings require most that none of your confirmed facts shows yet. Only answer the ones you've really used; <b>Not really</b> hides a question for good and never lowers your scores.</p>
${problem ? `<p class="note">${esc(problem)}</p>` : ''}${questions.length ? `${askbar}<ol>${items}</ol>` : problem ? '' : `<p class="lede">${dismissedAny ? 'No more questions right now: the rest are ones you said Not really to, or your facts already cover them.' : 'No gaps to ask about right now: your facts cover the skills your target postings require most.'}</p>`}
<p class="note">Skills come from real postings in your job list that match each version, counted in code. An answer to one of Clearlist's questions is read into facts that quote your words; they count once you confirm them in <a href="/resumes/original">What we read</a>.</p></div>`;
  return layout({ title: 'Fill the gaps', active: '/resumes', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: JS });
}

const JS = `(() => {
// Waits for the background AI step, then reloads with its message.
async function settle() {
  for (let i = 0; i < 150; i++) {
    let r; try { r = await (await fetch('/api/resume/run')).json(); } catch { r = null; }
    const run = r && r.run;
    if (!run || run.state !== 'running') { if (run && run.message) store.set('clearlist.toast', { msg: run.message }); location.reload(); return; }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
}
if (document.querySelector('[data-running]')) settle();
document.addEventListener('submit', async (e) => {
  const a = e.target.closest('form[data-answer]');
  if (a) {
    e.preventDefault();
    const li = a.closest('li'), b = a.querySelector('button[type=submit]'); b.disabled = true;
    try { await post('/api/resume/answer', { answers: [{ id: li.dataset.qid, text: a.elements.text.value }] }); }
    catch (err) { toast('Not saved: ' + err.message); b.disabled = false; return; }
    toast('Saved. Reading your answer into facts for you to confirm…');
    settle();
    return;
  }
  const f = e.target.closest('form[data-gap]'); if (!f) return;
  e.preventDefault();
  const li = f.closest('li'), b = f.querySelector('button[type=submit]'); b.disabled = true;
  let r;
  try { r = await post('/api/resume/skill', { term: li.dataset.term, text: f.elements.text.value, roleId: f.elements.roleId.value, often: f.elements.often.value }); }
  catch (err) { toast('Not added: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: (r.existed ? r.tool + ' was already in your confirmed facts.' : 'Added ' + r.tool + ' to your confirmed facts.') + ' Next: Match your postings puts it on your versions.' });
  location.reload();
});
document.addEventListener('click', async (e) => {
  const again = e.target.closest('button[data-reread]');
  if (again) {
    again.disabled = true;
    try { await post('/api/resume/reread-answer', { id: again.closest('li').dataset.qid }); } catch (err) { toast('Not started: ' + err.message); again.disabled = false; return; }
    toast('Reading your answer again…');
    settle();
    return;
  }
  const ask = e.target.closest('button[data-ask]');
  if (ask) {
    ask.disabled = true;
    try { await post('/api/resume/run', { kind: 'interview' }); } catch (err) { toast('Not started: ' + err.message); ask.disabled = false; return; }
    toast('Thinking of questions…');
    settle();
    return;
  }
  const n = e.target.closest('button[data-notreally]'); if (!n) return;
  const li = n.closest('li'); n.disabled = true;
  try { await post(li.dataset.qid ? '/api/resume/skip-question' : '/api/resume/dismiss-gap', li.dataset.qid ? { id: li.dataset.qid } : { term: li.dataset.term }); } catch (err) { toast('Not saved: ' + err.message); n.disabled = false; return; }
  li.remove();
});
})();`;
