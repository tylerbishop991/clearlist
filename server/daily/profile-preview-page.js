// Profile › Built from your résumé: the job-matching profile your confirmed résumé facts would give
// you, beside the one in use, and what it would do to your jobs. A preview only: nothing switches
// here (onboarding spec, build step 1). Each skill names the facts behind it; each value your
// résumé can't give is marked as carried from your current profile.
import { esc, pageLayout as layout, plural } from './render.js';
import { SKILL_NAMES } from '../matching/summary.js';
import { FAMILY, PLACE } from './skills-pages.js';

const CSS = `
.pv { max-width:960px; margin:0 auto; padding:24px 20px 64px; }
.pv h1 { margin:0 0 4px; font:700 32px/1.15 var(--sans); letter-spacing:-0.01em; text-wrap:balance; }
.pv p.lede { margin:0 0 20px; color:#393D47; font-size:15px; text-wrap:pretty; max-width:70ch; }
.pv section { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:14px; padding:16px 18px; margin:0 0 14px; }
.pv h2 { margin:0 0 10px; font:600 12px/1.3 var(--mono); letter-spacing:0.08em; text-transform:uppercase; color:#5A5F6B; }
.pv table { width:100%; border-collapse:collapse; font-size:14px; }
.pv th { text-align:left; font:600 12px var(--sans); color:#5A5F6B; padding:6px 8px; border-bottom:1px solid #E4E6EB; }
.pv td { padding:8px; border-bottom:1px solid #F0F1F4; vertical-align:top; }
.pv td.ev { color:#393D47; font-size:13px; text-wrap:pretty; }
.pv .num { font-variant-numeric:tabular-nums; white-space:nowrap; }
.pv .tag { display:inline-block; padding:1px 8px; border-radius:999px; font-size:12px; background:#F4F5F7; color:#4A4F5C; white-space:nowrap; }
.pv .tag.warn { background:#FFF3DC; color:#7A4B00; }
.pv .tag.new { background:#E6F6EE; color:#0B6B3E; }
.pv .tag.gone { background:#FDECEC; color:#8E1F1F; }
.pv ul { margin:6px 0 0; padding-left:18px; } .pv li { margin:3px 0; font-size:14px; }
.pv .tiles { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; margin:0 0 14px; }
.pv .tile { background:#FFFFFF; border:1px solid #E4E6EB; border-radius:12px; padding:12px 14px; }
.pv .tile b { display:block; font:700 24px/1.2 var(--sans); font-variant-numeric:tabular-nums; }
.pv .tile small { color:#5A5F6B; font-size:12px; }
.pv .note { color:#5A5F6B; font-size:13px; margin:8px 0 0; text-wrap:pretty; }
.pv .err { color:#8E1F1F; }
@media (max-width:640px) { .pv td.ev { display:none; } }
`;

const skillName = (id) => SKILL_NAMES[id] || id;
const FIELD = { gaps: 'Never claim', targetFamilies: 'Role type', eligibleLocations: 'Where you will work', dealBreakers: 'Deal-breakers', maxAgeDays: 'Oldest posting, in days', hasClearance: 'Clearance' };
const fieldName = (f) => { const m = /^skills.(.+).level$/.exec(f); return m ? `${skillName(m[1])} level` : FIELD[f] || f; };
const valueText = (v) => (Array.isArray(v) ? v : [v]).map((x) => PLACE[x] || FAMILY[x] || SKILL_NAMES[x] || String(x)).join(', ');
const jobLine = (r) => `<li>${esc(r.title)}${r.company ? ` · ${esc(r.company)}` : ''} <span class="num">${r.from ?? '–'} → ${r.to ?? '–'}</span></li>`;

function skillsTable(built) {
  if (!built.skills.length) return '<p class="note">No confirmed fact names a skill that job matching knows yet. Confirm your facts in Résumés first.</p>';
  const rows = built.skills.map((s) => {
    const was = s.was ? `${esc(s.was.level)}${s.was.years != null ? `, ${esc(s.was.years)} yr` : ''}` : '<span class="tag new">new</span>';
    const level = s.levelFrom === 'your words' ? esc(s.level) : s.levelFrom === 'you said' ? `${esc(s.level)} <span class="tag">you said</span>` : s.levelFrom === 'current profile' ? `${esc(s.level)} <span class="tag warn">from current profile</span>` : `${esc(s.level)} <span class="tag warn">not stated: asked in setup</span>`;
    return `<tr><td><b>${esc(skillName(s.id))}</b></td><td>${level}</td><td class="num">${s.years != null ? `${esc(s.years)} yr` : '–'}</td><td class="num">${was}</td><td class="ev">“${esc(s.evidence)}” <small>(${esc(s.factIds.join(', '))})</small></td></tr>`;
  }).join('');
  const dropped = built.dropped.length ? `<p class="note"><span class="tag gone">leaving matching</span> ${built.dropped.map((d) => `${esc(skillName(d.id))} <small>(${esc(d.why)})</small>`).join(', ')}. A fact you confirm in Résumés brings a skill back.</p>` : '';
  return `<table><thead><tr><th>Skill</th><th>Level</th><th>Years</th><th>Current profile</th><th>Your words</th></tr></thead><tbody>${rows}</tbody></table>${dropped}`;
}

function effectBlock(effect) {
  if (!effect) return '<p class="note">No current profile to compare with, so this would be your first one.</p>';
  if (effect.problem) return `<p class="err">${esc(effect.problem)}</p>`;
  const list = (items, n, empty) => (n ? `<ul>${items.map(jobLine).join('')}</ul>${n > items.length ? `<p class="note">and ${n - items.length} more</p>` : ''}` : `<p class="note">${empty}</p>`);
  return `<div class="tiles"><div class="tile"><b>${effect.shownBefore} → ${effect.shownAfter}</b><small>jobs shown on Today</small></div><div class="tile"><b>${effect.joinedN}</b><small>would join</small></div><div class="tile"><b>${effect.leftN}</b><small>would leave</small></div><div class="tile"><b>${effect.up} / ${effect.down}</b><small>scores up / down</small></div></div>
<h2>Would leave Today</h2>${list(effect.left, effect.leftN, 'None.')}
<h2>Would join Today</h2>${list(effect.joined, effect.joinedN, 'None.')}
<h2>Biggest score changes</h2>${list(effect.biggest, effect.biggest.length, 'None.')}`;
}

/** What the profile in use says that your résumé alone does not, so nothing goes quietly. */
function lostNote(lost) {
  if (!lost || (!lost.gaps.length && !lost.degree)) return '';
  const parts = [];
  if (lost.gaps.length) parts.push(`never claim ${esc(lost.gaps.map((g) => SKILL_NAMES[g] || g).join(', '))}`);
  if (lost.degree) parts.push('a finished degree');
  return `<p class="note"><span class="tag warn">not carried</span> Your current profile also says: ${parts.join('; ')}. Your résumé facts don't, so the new profile won't. Add it in <a href="/resumes">Résumés</a> (an exclusion, or your degree) to keep it.</p>`;
}

function wantsSummary(w) {
  const row = (k, v) => `<li><b>${esc(k)}</b>: ${v}</li>`;
  return `<ul>${row('Role types, in order', esc(w.targetFamilies.map((f) => FAMILY[f] || f).join(' › ')))}${row('Where you will work', esc(w.eligibleLocations.map((p) => PLACE[p] || p).join(', ')))}${row('Pay floor', w.payFloor ? `$${esc(w.payFloor.toLocaleString('en-US'))} a year` : 'none')}${row('Titles to avoid', esc(w.avoidTitles.join(', ') || 'none'))}${row('Deal-breakers', esc(w.dealBreakers.join(', ') || 'none'))}${row('Oldest posting', `${esc(w.maxAgeDays)} days`)}${row('Clearance', w.hasClearance ? 'yes' : 'no')}</ul>`;
}

/** Use this profile, or go back to the file: the one switch, under the comparison it applies to. */
function switchBlock(m) {
  const back = '<form data-source="file"><button class="ob" type="submit">Use my profile file instead</button></form>';
  if (m.want === 'resume') {
    const using = m.inUse === 'resume'
      ? `<p class="note"><span class="tag new">in use</span> Today and the daily run use this profile${m.acceptedAt ? ` (since ${esc(String(m.acceptedAt).slice(0, 10))})` : ''}. It follows your résumé and What you want as they change.</p>`
      : `<p class="err">Using your profile file for now, because: ${esc(m.fallback || 'this profile could not be built')}. It switches back by itself once that is fixed.</p>`;
    return `<section aria-labelledby="pv-switch"><h2 id="pv-switch">In use</h2>${using}${back}</section>`;
  }
  if (!m.wants) return '';
  if (!m.seen) return `<section aria-labelledby="pv-switch"><h2 id="pv-switch">Use this profile</h2><p class="err">Not yet: ${esc(m.blocked || 'it could not be built')}.</p></section>`;
  return `<section aria-labelledby="pv-switch"><h2 id="pv-switch">Use this profile</h2><p class="note">Today and the daily run will use the profile above, and keep following your résumé and What you want. Your profile file stays as it is and is used again by itself if this one ever can't be built.</p><form data-source="resume" data-seen="${esc(m.seen)}"><button class="cb" type="submit">Use this profile</button></form></section>`;
}

const SWITCH_JS = `document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-source]'); if (!f) return;
  e.preventDefault(); const b = f.querySelector('button'); b.disabled = true;
  let r;
  try { r = await post('/api/profile/source', { source: f.dataset.source, seen: f.dataset.seen || null }); } catch (err) { toast('Not switched: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: (r.source === 'resume' ? 'Now using the profile built from your résumé.' : 'Now using your profile file.') + (r.shown != null ? ' Today has ' + r.shown + ' jobs.' : '') + (r.warning ? ' ' + r.warning : '') });
  location.reload();
});`;

export function renderProfilePreview({ status, nav, now, nonce, model }) {
  const { built, effect, problem, wants, wantsProblem } = model;
  let body;
  if (!built) {
    body = `<h1>Built from your résumé</h1><p class="err">${esc(problem || 'No résumé bank yet.')}</p><p class="note">Start in <a href="/resumes">Résumés</a>: upload your résumé and confirm what it read.</p>${model.want === 'resume' ? switchBlock(model) : ''}`;
  } else {
    const p = model.candidate || built.profile;
    const carried = built.carried.length ? `<ul>${built.carried.map((c) => `<li><b>${esc(fieldName(c.field))}</b>: ${esc(valueText(c.value))} <small>(${esc(c.why)})</small></li>`).join('')}</ul><p class="note">These come from your current profile because your résumé can't say them. In setup you'll confirm each one under What you want.</p>` : '<p class="note">Nothing carried over.</p>';
    const fam = built.families.length ? built.families.map((f) => `<li>${esc(FAMILY[f.family] || f.family)} <small>from “${esc(f.from)}”</small></li>`).join('') : '';
    body = `<h1>Built from your résumé</h1>
<p class="lede">The job-matching profile your confirmed résumé facts${wants ? ' and What you want' : ''} would give you, next to the one in use. This is a preview: nothing changes until you switch.</p>${wantsProblem ? `<p class="err">${esc(wantsProblem)}</p>` : ''}
<div class="tiles"><div class="tile"><b>${Object.keys(p.skills).length}</b><small>skills from your facts</small></div><div class="tile"><b>${p.totalYears}</b><small>years, from job dates</small></div><div class="tile"><b>${p.hasDegree ? 'Yes' : 'No'}</b><small>finished degree</small></div><div class="tile"><b>${p.targetFamilies.length}</b><small>${plural(p.targetFamilies.length, 'role type').replace(/^\d+ /, '')}</small></div></div>
<section aria-labelledby="pv-skills"><h2 id="pv-skills">Skills</h2>${skillsTable(built)}${built.unmapped.length ? `<p class="note">Tools in your facts that job matching has no skill for yet: ${esc(built.unmapped.join(', '))}.</p>` : ''}</section>
<section aria-labelledby="pv-roles"><h2 id="pv-roles">Role types</h2>${fam ? `<ul>${fam}</ul>` : '<p class="note">None of your versions names a title Clearlist collects yet.</p>'}<p class="note">In order: ${esc(p.targetFamilies.map((f) => FAMILY[f] || f).join(' › ') || 'none')}</p></section>
${wants ? `<section aria-labelledby="pv-wants"><h2 id="pv-wants">What you want</h2>${wantsSummary(wants)}${lostNote(model.lost)}<p class="note"><a href="/profile/wants">Change what you want</a></p></section>` : `<section aria-labelledby="pv-carried"><h2 id="pv-carried">Carried from your current profile</h2>${carried}<p class="note"><a class="cb" href="/profile/wants">Say what you want</a></p></section>`}
<section aria-labelledby="pv-effect"><h2 id="pv-effect">What it would do to your jobs</h2>${effectBlock(effect)}</section>
${switchBlock(model)}`;
  }
  return layout({ title: 'Profile from your résumé', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style><div class="pv">${body}</div>`, nonce, theme: 'clean', script: SWITCH_JS });
}
