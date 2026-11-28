// Résumés › Add a skill (onboarding spec, rule 1): the one place a skill you have becomes part of
// your résumé, as a confirmed fact in your own words. Today, a job page or an old "I have this"
// claim links here with the skill filled in; nothing outside Résumés changes your résumé.
import { esc, pageLayout as layout } from './render.js';

const CSS = `
.as { max-width:640px; margin:0 auto; padding:24px 20px 64px; }
.as h1 { margin:0 0 4px; font:700 30px/1.2 var(--sans); text-wrap:balance; }
.as p.lede { margin:0 0 16px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.as form { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:16px 18px; display:grid; gap:10px; }
.as label { display:grid; gap:4px; font:600 13px var(--sans); color:#101114; }
.as input, .as textarea, .as select { width:100%; box-sizing:border-box; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px var(--sans); background:#FFFFFF; color:#101114; }
.as textarea { min-height:72px; }
.as .row { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.as .note { margin:0; color:#5A5F6B; font-size:13px; text-wrap:pretty; }
.as .err { color:#8E1F1F; }
@media (max-width:520px) { .as .row { grid-template-columns:1fr; } }
`;

/** A safe place to go back to: a path on this site only. */
export const backPath = (v) => (typeof v === 'string' && /^\/(?!\/)[\w\-./?=&%#]*$/.test(v) ? v : '/resumes');

export function renderAddSkill({ status, nav, now, nonce, model }) {
  const { term, back, roles, problem, claim } = model;
  const body = `<div class="as"><h1>Add a skill to your résumé</h1>
<p class="lede">Say what you did with it, in your own words, as you'd say it in an interview. It becomes a confirmed fact the writer can use, and your matching profile picks it up. Only add what you've really done.</p>
${problem ? `<p class="err">${esc(problem)}</p>` : ''}
<form id="addskill" data-back="${esc(back)}"${claim ? ` data-claim="${esc(claim)}"` : ''}>
<label>Skill<input name="term" maxlength="80" required value="${esc(term)}" autocomplete="off"></label>
<label>What you did<textarea name="text" maxlength="300" required placeholder="For example: Wrote small scripts with it to restart services and search logs on test servers"></textarea></label>
<div class="row"><label>Where<select name="roleId" required>${roles.length ? '' : '<option value="">Confirm a job or school in What we read first</option>'}${roles.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}, ${esc(r.employer)}</option>`).join('')}</select></label>
<label>How often<select name="often" required><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="occasionally" selected>Occasionally</option><option value="a few times">A few times</option></select></label></div>
<div><button class="cb" type="submit"${roles.length ? '' : ' disabled'}>Add it as a fact</button> <a href="${esc(back)}">Cancel</a></div>
<p class="note">An interviewer may ask about it. Versions you already approved stay as they are; rewrite one to use it.</p>
</form></div>`;
  return layout({ title: 'Add a skill', active: '/resumes', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: JS });
}

const JS = `(() => {
const f = document.getElementById('addskill'); if (!f) return;
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = f.querySelector('button[type=submit]'); b.disabled = true;
  let r;
  try { r = await post('/api/resume/skill', { term: f.elements.term.value, text: f.elements.text.value, roleId: f.elements.roleId.value, often: f.elements.often.value }); }
  catch (err) { toast('Not added: ' + err.message); b.disabled = false; return; }
  // Settling an old claim: once it is a fact, the claim goes.
  if (f.dataset.claim) { try { await post('/api/tune/claim', { text: f.dataset.claim, have: false }); } catch {} }
  store.set('clearlist.toast', { msg: r.existed ? r.tool + ' is already in your confirmed facts.' : 'Added ' + r.tool + ' to your confirmed facts.' });
  location.href = f.dataset.back;
});
})();`;
