// Profile › What you want: the part of your matching profile only you can say (onboarding spec,
// step 4). Role types in order, places, clearance, pay floor, titles to avoid, deal-breakers, the
// oldest posting to show, and a level for each skill your résumé names without one. Saving goes to
// the comparison page; nothing is used for matching until you switch there.
import { esc, pageLayout as layout } from './render.js';
import { SKILL_NAMES } from '../matching/summary.js';
import { FAMILY, PLACE } from './skills-pages.js';
import { FAMILIES, PLACES } from '../profile-store.js';

const CSS = `
.wn { max-width:760px; margin:0 auto; padding:24px 20px 64px; }
.wn h1 { margin:0 0 4px; font:700 32px/1.15 var(--sans); letter-spacing:-0.01em; text-wrap:balance; }
.wn p.lede { margin:0 0 20px; color:#393D47; font-size:15px; font-weight:400; text-wrap:pretty; }
.wn fieldset { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:16px 18px; margin:0 0 14px; }
.wn legend { padding:0 6px; font:600 12px/1.3 var(--mono); letter-spacing:0.08em; text-transform:uppercase; color:#5A5F6B; }
.wn .hint { margin:0 0 10px; color:#5A5F6B; font-size:13px; text-wrap:pretty; }
.wn ol.fams { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
.wn ol.fams li { display:flex; align-items:center; gap:8px; padding:6px 8px; border:1px solid #EDEEF1; border-radius:10px; }
.wn ol.fams li label { flex:1; display:flex; align-items:center; gap:8px; min-height:32px; font-size:14px; }
.wn ol.fams small { color:#5A5F6B; }
.wn .mv { min-width:36px; min-height:36px; border:1px solid #D7DAE0; border-radius:8px; background:#FFFFFF; font-size:14px; }
.wn .chips { display:flex; flex-wrap:wrap; gap:8px; }
.wn .chips label, .wn .yn label { display:inline-flex; align-items:center; gap:6px; min-height:36px; padding:0 12px; border:1px solid #D7DAE0; border-radius:999px; font-size:14px; }
.wn input[type=text], .wn input[type=number], .wn textarea { width:100%; box-sizing:border-box; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px var(--sans); background:#FFFFFF; color:#101114; }
.wn textarea { min-height:72px; }
.wn .row { display:grid; grid-template-columns:1fr auto; gap:8px 12px; align-items:center; padding:6px 0; border-bottom:1px solid #F0F1F4; }
.wn .row:last-child { border-bottom:0; }
.wn .lv { display:flex; gap:4px; }
.wn .lv label { display:inline-flex; align-items:center; gap:4px; min-height:32px; padding:0 10px; border:1px solid #D7DAE0; border-radius:8px; font-size:13px; }
.wn .bar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.wn .err { color:#8E1F1F; }
.wn .saved { color:#0B6B3E; font-size:13px; }
`;

const LEVEL_WORD = { basic: 'Basic', intermediate: 'Solid', advanced: 'Strong' };

export function renderWants({ status, nav, now, nonce, model }) {
  const { form, saved, notStated, families, problem } = model;
  if (!form) {
    const body = `<div class="wn"><h1>What you want</h1><p class="err">${esc(problem || 'Your résumé facts could not be read.')}</p><p class="hint">Start in <a href="/resumes">Résumés</a>.</p></div>`;
    return layout({ title: 'What you want', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean' });
  }
  const fromVersion = new Map(families.map((f) => [f.family, f.from]));
  const order = [...form.targetFamilies, ...FAMILIES.filter((f) => !form.targetFamilies.includes(f))];
  const fams = order.map((f) => `<li data-fam="${esc(f)}"><label><input type="checkbox" name="family" value="${esc(f)}"${form.targetFamilies.includes(f) ? ' checked' : ''}> ${esc(FAMILY[f] || f)}${fromVersion.has(f) ? ` <small>your version “${esc(fromVersion.get(f))}”</small>` : ''}</label><button type="button" class="mv" data-up aria-label="Move ${esc(FAMILY[f] || f)} up">↑</button><button type="button" class="mv" data-down aria-label="Move ${esc(FAMILY[f] || f)} down">↓</button></li>`).join('');
  const places = PLACES.map((p) => `<label><input type="checkbox" name="place" value="${esc(p)}"${form.eligibleLocations.includes(p) ? ' checked' : ''}> ${esc(PLACE[p] || p)}</label>`).join('');
  const levels = notStated.length ? notStated.map((r) => `<div class="row" data-skill="${esc(r.id)}"><div><b>${esc(SKILL_NAMES[r.id] || r.id)}</b><br><small class="hint">“${esc(r.evidence)}”</small></div><div class="lv" role="radiogroup" aria-label="${esc(SKILL_NAMES[r.id] || r.id)} level">${['basic', 'intermediate', 'advanced'].map((lv) => `<label><input type="radio" name="lv-${esc(r.id)}" value="${lv}"${form.skillLevels[r.id] === lv ? ' checked' : ''}> ${LEVEL_WORD[lv]}</label>`).join('')}</div></div>`).join('')
    : '<p class="hint">Every skill your résumé names already says its level in your own words.</p>';
  const body = `<div class="wn"><h1>What you want</h1>
${problem ? `<p class="err" role="alert">${esc(problem)} Saving replaces it; the old file is kept as a backup beside it.</p>` : ''}<p class="lede">Your résumé says what you've done. This says what you're looking for, which only you know. ${saved ? `<span class="saved">Saved ${esc(String(saved).slice(0, 10))}.</span>` : 'Nothing here is used until you save it and switch.'}</p>
<form id="wants" novalidate>
<fieldset><legend>Role types, most wanted first</legend><p class="hint">${form.targetFamilies.length ? 'Ticked from your versions\' titles and your current profile.' : 'Tick the kinds of roles you want.'} Order matters: the first scores highest.</p><ol class="fams">${fams}</ol></fieldset>
<fieldset><legend>Where you will work</legend><div class="chips">${places}</div></fieldset>
<fieldset><legend>Skill levels your résumé doesn't state</legend><p class="hint">Only where your own words give no level. A level you set here never adds a skill.</p>${levels}</fieldset>
<fieldset><legend>Limits</legend>
<label class="hint" for="w-pay">Pay floor, per year (optional). Hides a posting only when it lists pay and even its top is below this.</label><input id="w-pay" type="text" inputmode="numeric" name="payFloor" value="${form.payFloor ? esc(String(form.payFloor)) : ''}" placeholder="for example 60,000">
<label class="hint" for="w-avoid">Titles to avoid, one per line. Matched on the job title only, as a whole phrase.</label><textarea id="w-avoid" name="avoidTitles">${esc(form.avoidTitles.join('\n'))}</textarea>
<label class="hint" for="w-deal">Deal-breakers, one per line. Hides a posting that mentions one anywhere in its text, so a very short one hides a lot.</label><textarea id="w-deal" name="dealBreakers">${esc(form.dealBreakers.join('\n'))}</textarea>
<label class="hint" for="w-age">Oldest posting to show, in days</label><input id="w-age" type="number" min="1" max="90" name="maxAgeDays" value="${esc(String(form.maxAgeDays))}">
<div class="yn"><label><input type="checkbox" name="hasClearance"${form.hasClearance ? ' checked' : ''}> I hold a security clearance</label></div>
</fieldset>
<div class="bar"><button class="cb" type="submit">Save and compare</button><a href="/profile/from-resume">See the profile it builds</a></div>
</form></div>`;
  return layout({ title: 'What you want', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: WANTS_JS });
}

const WANTS_JS = `(() => {
const form = document.getElementById('wants'); if (!form) return;
form.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-up],button[data-down]'); if (!b) return;
  const li = b.closest('li'), up = b.hasAttribute('data-up');
  const other = up ? li.previousElementSibling : li.nextElementSibling;
  if (other) { if (up) other.before(li); else other.after(li); b.focus(); }
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  const lines = (n) => form.elements[n].value.split('\\n').map((s) => s.trim()).filter(Boolean);
  const skillLevels = {};
  for (const row of form.querySelectorAll('[data-skill]')) { const r = row.querySelector('input[type=radio]:checked'); if (r) skillLevels[row.dataset.skill] = r.value; }
  const body = {
    targetFamilies: [...form.querySelectorAll('ol.fams li')].map((li) => li.querySelector('input')).filter((i) => i.checked).map((i) => i.value),
    eligibleLocations: [...form.querySelectorAll('input[name=place]:checked')].map((i) => i.value),
    hasClearance: form.elements.hasClearance.checked,
    payFloor: form.elements.payFloor.value.trim(),
    avoidTitles: lines('avoidTitles'), dealBreakers: lines('dealBreakers'),
    maxAgeDays: form.elements.maxAgeDays.value.trim(), skillLevels,
  };
  try { await post('/api/profile/wants', body); } catch (err) { toast('Not saved: ' + err.message); btn.disabled = false; return; }
  store.set('clearlist.toast', { msg: 'Saved. Here is what it would do to your jobs.' });
  location.href = '/profile/from-resume';
});
})();`;
