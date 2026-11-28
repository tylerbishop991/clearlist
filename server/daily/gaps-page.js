// Résumés › Fill the gaps: the few skills your target postings ask for most that your facts don't
// show yet. For each: say what you did (it becomes a fact in your own words), or "Not really" (never
// asked again, no penalty). Afterwards, the versions that could use what you added are listed.
import { esc, pageLayout as layout, plural } from './render.js';

const CSS = `
.fg { max-width:760px; margin:0 auto; padding:24px 20px 64px; }
.fg h1 { margin:0 0 4px; font:700 30px/1.2 var(--sans); text-wrap:balance; }
.fg p.lede { margin:0 0 16px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.fg ol { list-style:none; margin:0; padding:0; display:grid; gap:12px; }
.fg li { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:14px 16px; }
.fg li h2 { margin:0; font:600 17px var(--sans); }
.fg li .why { margin:2px 0 10px; color:#5A5F6B; font-size:13px; text-wrap:pretty; }
.fg form { display:grid; gap:8px; }
.fg label { display:grid; gap:4px; font:600 13px var(--sans); }
.fg textarea, .fg select { width:100%; box-sizing:border-box; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px var(--sans); background:#FFFFFF; color:#101114; }
.fg textarea { min-height:60px; }
.fg .row { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.fg .btns { display:flex; flex-wrap:wrap; gap:8px; }
.fg .done { margin:18px 0 0; padding:14px 16px; border-radius:14px; background:#EEF5FF; color:#1F3F8C; font-size:14px; }
.fg .note { color:#5A5F6B; font-size:13px; margin:12px 0 0; }
@media (max-width:520px) { .fg .row { grid-template-columns:1fr; } }
`;

export function renderGaps({ status, nav, now, nonce, model }) {
  const { questions, roles, added, versions, problem } = model;
  const roleOpts = roles.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}, ${esc(r.employer)}</option>`).join('');
  const items = questions.map((q, i) => `<li data-term="${esc(q.term)}"><h2>${esc(q.term)}</h2><p class="why">Required in ${plural(q.postings, 'posting')} for ${esc(q.versions.join(', '))}.</p>
<form data-gap><label for="g-t${i}">What did you do with it? In your own words, as you'd say it in an interview.</label><textarea id="g-t${i}" name="text" maxlength="300" placeholder="For example: Used it to … on …"></textarea>
<div class="row"><label>Where<select name="roleId">${roleOpts}</select></label><label>How often<select name="often"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="occasionally" selected>Occasionally</option><option value="a few times">A few times</option></select></label></div>
<div class="btns"><button class="cb sm" type="submit"${roles.length ? '' : ' disabled'}>I've used it: add it</button><button class="ob sm" type="button" data-notreally>Not really</button></div></form></li>`).join('');
  const after = added.length ? `<div class="done"><b>Added ${esc(added.join(', '))}.</b> These versions could use ${added.length === 1 ? 'it' : 'them'}: ${versions.map((v) => `<a href="/resumes/version/${esc(encodeURIComponent(v.id))}#postings">${esc(v.name)}</a>`).join(', ')}. Add a skill to a version's Skills line there in one click, or rewrite the version.</div>` : '';
  const body = `<div class="fg"><h1>Fill the gaps</h1>
<p class="lede">The skills your target postings require most that none of your confirmed facts shows yet. Only answer the ones you've really used; <b>Not really</b> hides a question for good and never lowers your scores.</p>
${problem ? `<p class="note">${esc(problem)}</p>` : ''}${questions.length ? `<ol>${items}</ol>` : problem ? '' : '<p class="lede">No gaps to ask about right now: your facts cover what your target postings require, or there aren\'t enough postings yet.</p>'}${after}
<p class="note">Questions come from real postings in your job list (five or more per version), counted in code. At most eight at a time.</p></div>`;
  return layout({ title: 'Fill the gaps', active: '/resumes', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: JS });
}

const JS = `(() => {
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-gap]'); if (!f) return;
  e.preventDefault();
  const li = f.closest('li'), b = f.querySelector('button[type=submit]'); b.disabled = true;
  try { await post('/api/resume/skill', { term: li.dataset.term, text: f.elements.text.value, roleId: f.elements.roleId.value, often: f.elements.often.value }); }
  catch (err) { toast('Not added: ' + err.message); b.disabled = false; return; }
  const u = new URL(location.href); const a = (u.searchParams.get('added') || '').split('|').filter(Boolean); a.push(li.dataset.term); u.searchParams.set('added', a.join('|'));
  location.href = u.pathname + u.search;
});
document.addEventListener('click', async (e) => {
  const n = e.target.closest('button[data-notreally]'); if (!n) return;
  const li = n.closest('li'); n.disabled = true;
  try { await post('/api/resume/dismiss-gap', { term: li.dataset.term }); } catch (err) { toast('Not saved: ' + err.message); n.disabled = false; return; }
  li.remove();
});
})();`;
