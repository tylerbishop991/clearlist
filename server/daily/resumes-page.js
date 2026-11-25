// Résumés: where you see and keep your résumés. Your base résumés (the résumé agent's tracks) as
// they read, each downloadable; the skills you said you have ("I have this"), each with Undo; every
// copy you sent, rebuilt exactly on download; and, at the end, Resume Copilot's older copies.
// Every value goes through esc(); no style attributes (CSP).
import { esc, safeUrl, pageLayout as layout, plural } from './render.js';

const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** One résumé as it reads: name and headline, summary, roles and their bullets, education, skills. */
export function paper(m) {
  const list = (xs) => (xs.length ? `<ul>${xs.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : '');
  const roles = m.roles.map((r) => `<div class="rrole"><p class="rrh"><b>${esc(r.title)}</b>, ${esc(r.employer)}${r.location ? ` · ${esc(r.location)}` : ''}<span>${esc(r.dates)}</span></p>${list(r.bullets)}${r.sections.map((s) => `<p class="rsec">${esc(s.label)}</p>${list(s.bullets)}`).join('')}</div>`).join('');
  return `<div class="rpaper"><p class="rname">${esc(m.header.name)}</p>${m.header.headline ? `<p class="rhead">${esc(m.header.headline)}</p>` : ''}${m.header.contact.length ? `<p class="rcontact">${m.header.contact.map(esc).join(' · ')}</p>` : ''}
${m.summary.length ? `<h4>Summary</h4><p>${esc(m.summary.join(' '))}</p>` : ''}
${roles ? `<h4>Experience</h4>${roles}` : ''}${m.projects.length ? `<h4>Projects</h4>${list(m.projects)}` : ''}
${m.education.length ? `<h4>Education</h4>${m.education.map((e) => `<p class="rrh"><b>${esc(e.credential)}</b>, ${esc(e.school)}<span>${esc(e.dates)}</span></p>`).join('')}` : ''}
${m.certifications.length ? `<h4>Certifications</h4>${list(m.certifications)}` : ''}${m.skills.length ? `<h4>Skills</h4>${m.skills.map((s) => `<p>${esc(s)}</p>`).join('')}` : ''}</div>`;
}

function trackCard(t) {
  const state = t.ok ? '<span class="rst ok">Final</span>' : '<span class="rst draft">Draft</span>';
  const why = t.ok ? '' : `<p class="rnote">Not used for jobs yet: ${esc(t.problems.join('; ') || 'not approved')}.</p>`;
  return `<section class="rcard" aria-labelledby="r-${esc(t.id)}"><header><div><h2 id="r-${esc(t.id)}">${esc(t.name)}</h2>${state}</div>
<div class="rbtns">${t.ok ? `<a class="cb" href="/resumes/base/${esc(encodeURIComponent(t.id))}">Download .docx</a>` : ''}<a class="ob" href="/resumes/build?track=${esc(encodeURIComponent(t.id))}">Edit</a></div></header>
${t.targets.length ? `<p class="rnote">Aimed at: ${esc(t.targets.join(', '))}${t.sha ? ` · version ${esc(t.sha.slice(0, 6))}` : ''}</p>` : ''}${why}
${t.model ? `<details class="rread"><summary>Read it</summary>${paper(t.model)}</details>` : ''}</section>`;
}

export function renderResumes({ status, nav, now, nonce, model }) {
  const { library = { tracks: [], claimed: [], problem: null }, sent = [], copilot = { rows: [], problem: null } } = model;
  const tracks = library.tracks.length ? `<div class="rgrid">${library.tracks.map(trackCard).join('')}</div>`
    : `<p class="rnote">${esc(library.problem || 'No résumés yet.')}</p>`;
  const claimed = `<section class="card rsk" aria-labelledby="r-claims"><h2 id="r-claims" class="cardh">Skills you said you have · ${library.claimed.length}</h2>
${library.claimed.length ? `<p class="rnote">Added to the Skills line of a tuned résumé when a job asks for one. Your base résumés stay as they are.</p><ul class="rclaims">${library.claimed.map((c) => `<li><span>${esc(c.text)}</span><small>${esc(c.date || '')}</small><button type="button" class="ob" data-unclaim="${esc(c.text)}">Undo</button></li>`).join('')}</ul>`
    : '<p class="rnote">None yet. Click <b>I have this</b> on a Not evidenced line on Today, or on a gap in a résumé panel.</p>'}</section>`;
  const sentList = `<section class="card" aria-labelledby="r-sent"><h2 id="r-sent" class="cardh">Copies you sent · ${sent.length}</h2>
${sent.length > 50 ? '<p class="rnote">Showing the newest 50.</p>' : ''}${sent.length ? `<ul class="rsent">${sent.slice(0, 50).map((r) => `<li><div><b>${esc(r.title || 'Pasted job')}</b>${r.company ? ` at ${esc(r.company)}` : ''}<small>${esc(shortDay(r.at))} · ${esc(r.label)}</small></div><a class="ob" href="/tune/rebuild/${esc(r.id)}">Download</a></li>`).join('')}</ul>`
    : '<p class="rnote">None yet. Download a tuned résumé from a job and mark it used (or press I applied on Today right after).</p>'}</section>`;
  const old = copilot.rows.length ? `<section class="card rold" aria-labelledby="r-old"><h2 id="r-old" class="cardh">Older: Resume Copilot copies · ${copilot.rows.length}</h2>${copilot.rows.length > 20 ? '<p class="rnote">Showing the newest 20.</p>' : ''}<ul class="rsent">${copilot.rows.slice(0, 20).map((r) => `<li><div><b>${r.url ? `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title || "Untitled role")}</a>` : esc(r.title || "Untitled role")}</b> at ${esc(r.company || "a company")}<small>${esc(String(r.created_at || '').slice(0, 10))} · ${esc(r.status || '')}</small></div></li>`).join('')}</ul></section>` : '';
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board resumes">
<div class="bh1"><div><h1>Résumés</h1><p class="sub">Your ${plural(library.tracks.length, 'résumé')}, the skills you've said you have, and every copy you've sent.</p></div><a class="cb" href="/resumes/build">Build a résumé</a></div>
${tracks}${claimed}${sentList}${old}${copilot.problem ? `<p class="rnote">Older Resume Copilot copies: ${esc(copilot.problem)}</p>` : ''}</div>`;
  return layout({ title: 'Résumés', active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: library.claimed.length ? JS : '' });
}

const JS = `document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-unclaim]'); if (!b) return;
  b.disabled = true;
  try { await post('/api/tune/claim', { text: b.dataset.unclaim, have: false }); }
  catch (err) { toast('Not saved: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: 'Taken back: it is no longer added to tuned résumés.' });
  location.reload();
});`;

const CSS = `
.resumes .rgrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:14px; margin-bottom:14px; }
.resumes .rcard, .resumes .card { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; min-width:0; }
.resumes .card { margin-top:14px; }
.resumes .rbtns { display:flex; gap:8px; flex-wrap:wrap; }
.resumes .rcard > header { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; }
.resumes .rcard h2 { display:inline; font:700 18px/1.3 var(--sans); margin:0 10px 0 0; color:#101114; }
.resumes .rst { font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:6px; padding:2px 7px; vertical-align:3px; }
.resumes .rst.ok { background:#E6F6EE; color:#0B5A3C; } .resumes .rst.draft { background:#F5EAD3; color:#6B4500; }
.resumes .rnote { margin:8px 0 0; font-size:13.5px; color:#5A5F6B; overflow-wrap:anywhere; }
.resumes .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 6px; }
.resumes .rread { margin-top:12px; } .resumes .rread > summary { cursor:pointer; min-height:44px; display:flex; align-items:center; font:600 14px var(--sans); color:#101114; }
.resumes .rpaper { margin-top:8px; border:1px solid #E6E8ED; border-radius:12px; padding:18px; font:14px/1.5 var(--sans); color:#101114; background:#FBFBFC; }
.resumes .rpaper p { margin:2px 0; } .resumes .rpaper ul { margin:4px 0 8px; padding-left:18px; } .resumes .rpaper li { margin:2px 0; }
.resumes .rname { font:700 18px var(--sans); } .resumes .rhead { color:#393D47; } .resumes .rcontact { font-size:13px; color:#5A5F6B; }
.resumes .rpaper h4 { margin:14px 0 4px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; border-bottom:1px solid #E6E8ED; padding-bottom:3px; }
.resumes .rrh { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; } .resumes .rrh span { font-size:13px; color:#5A5F6B; }
.resumes .rsec { font-weight:600; font-size:13px; color:#393D47; }
.resumes .rclaims, .resumes .rsent { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:8px; }
.resumes .rclaims li, .resumes .rsent li { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; border-top:1px solid #EEF0F3; padding-top:8px; min-width:0; }
.resumes .rclaims span { font-weight:600; color:#101114; overflow-wrap:anywhere; flex:1 1 200px; } .resumes .rclaims small, .resumes .rsent small { display:block; color:#5A5F6B; font-size:12.5px; }
.resumes .rsent div { flex:1 1 240px; min-width:0; overflow-wrap:anywhere; } .resumes .rsent a { color:#101114; }
.resumes .ob:focus-visible, .resumes .cb:focus-visible, .resumes summary:focus-visible, .resumes a:focus-visible { outline:2px solid #101114; outline-offset:2px; }
`;
