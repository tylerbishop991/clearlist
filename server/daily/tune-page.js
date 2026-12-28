// Tune résumé (hidden: not in the nav; /tune, or "Tune résumé" on a job's page). Signal style, like
// Applications. Pick a base résumé, check the job description (prefilled from the job, or pasted),
// see each change before and after, approve or refuse new pairings once, see the gaps (never added),
// download the copy, then mark it used. Every value goes through esc(); no style attributes (CSP).
import { esc, pageLayout as layout, plural } from './render.js';
import { DOCX_PREVIEW_CSS, DOCX_PREVIEW_JS } from './docx-preview.js';

const IMPORTANCE = { required: 'Required', preferred: 'Preferred', mentioned: 'Mentioned' };
const SECTION = { skills: 'Skills', 'technical skills': 'Skills', summary: 'Summary', profile: 'Summary', experience: 'Experience', 'work experience': 'Experience', 'professional experience': 'Experience', projects: 'Projects', certifications: 'Certifications' };
const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The after line with the new words marked. */
function marked(after, jobSays, youSay) {
  const m = after.match(new RegExp(`${escRe(jobSays)} \\(${escRe(youSay)}\\)`, 'i'));
  if (!m) return esc(after);
  return `${esc(after.slice(0, m.index))}<mark>${esc(m[0])}</mark>${esc(after.slice(m.index + m[0].length))}`;
}
const pairBtns = (p, approve = true) => `<div class="tbtns">${approve ? `<button class="cb sm" type="button" data-pair="approved" data-job="${esc(p.jobSays)}" data-resume="${esc(p.youSay)}">Approve</button>` : ''}<button class="ob sm" type="button" data-pair="declined" data-job="${esc(p.jobSays)}" data-resume="${esc(p.youSay)}">Never use</button></div>`;
const says = (p) => (p.youSay == null ? `Job says <b>${esc(p.jobSays)}</b>` : `Job says <b>${esc(p.jobSays)}</b>, you say <b>${esc(p.youSay)}</b>`);

/**
 * The short form for Today's résumé hub: the safety check, each change as "job's words (yours)",
 * how many pairings wait for approval, and the gaps. Download and the rest stay on the card and the job page.
 */
export function renderTuneBrief({ base, report }) {
  const c = report.checks;
  const check = c.ok ? '<p class="rhok">Safety check passed: only these words change.</p>' : '<p class="rhbad" role="alert">Safety check failed: download is off. Open the job to see why.</p>';
  const changes = report.applied.length
    ? `<ul class="rhchg">${report.applied.map((a) => `<li><span>${esc(SECTION[a.section] || a.section)}</span>${a.kind === 'claimed' ? `Added <b>${esc(a.jobSays)}</b>: you said you have it` : `${esc(a.youSay)} → <b>${esc(a.jobSays)} (${esc(a.youSay)})</b>`}</li>`).join('')}</ul>`
    : '<p class="rhnote">No wording changes: the copy is your base résumé as it is.</p>';
  const pending = report.pending.length ? `<p class="rhnote">${plural(report.pending.length, 'pairing')} waiting for your one-time approval on the job page.</p>` : '';
  const gaps = report.gaps.length ? `<p class="rhk">Gaps, not added · ${report.gaps.length}</p><p class="rhnote">Have one? Add it in Résumés as a fact, in your own words: then every version can use it.</p><div class="rhgaps">${report.gaps.map((g) => `<a class="tgap ${esc(g.importance)}" href="/resumes/add-skill?term=${encodeURIComponent(g.jobSays)}&amp;back=%2F" title="I have this">${esc(g.jobSays)} +</a>`).join('')}</div>` : '';
  return `<p class="rhk">Tuned ${esc(base.name)} · ${plural(report.applied.length, 'change')}</p>${changes}${check}${pending}${gaps}`;
}

/** The results for one base and job text: changes, approvals waiting, gaps and the actions. */
export function renderTuneResult({ base, report, job }) {
  const c = report.checks;
  const check = c.ok ? '<p class="tcheck ok"><b>Safety check passed.</b> Only the words below changed: no new hidden, white or tiny text, and no unexpected words.</p>'
    : `<p class="tcheck bad" role="alert"><b>Safety check failed.</b> ${esc([...c.problems, ...c.unexpectedWords.map((w) => `unexpected word "${w}"`)].join('; '))}. Download is off.</p>`;
  const changes = report.applied.length ? `<ol class="tchanges">${report.applied.map((a) => a.kind === 'claimed' ? `<li><div class="tch"><span class="tsec">${esc(SECTION[a.section] || a.section)}</span>Added <b>${esc(a.jobSays)}</b>: you said you have it</div>
<p class="tb"><small>Before</small>${esc(a.before)}</p><p class="ta"><small>After</small>${esc(a.after)}</p><div class="tbtns"><button class="ob sm" type="button" data-claim="${esc(a.claim || a.jobSays)}" data-have="no">I don't have it</button></div></li>`
  : `<li><div class="tch"><span class="tsec">${esc(SECTION[a.section] || a.section)}</span>${says(a)} → <b>${esc(a.jobSays)} (${esc(a.youSay)})</b></div>
<p class="tb"><small>Before</small>${esc(a.before)}</p><p class="ta"><small>After</small>${marked(a.after, a.jobSays, a.youSay)}</p>${pairBtns(a, false)}</li>`).join('')}</ol>`
    : '<p class="tnone">No wording changes. The copy would be the same as your base résumé.</p>';
  const pending = report.pending.length ? `<section class="card tcard" aria-labelledby="t-pend"><h2 id="t-pend" class="cardh">Waiting for your one-time approval · ${report.pending.length}</h2>
<p class="tnote">Approve a pairing once and it is used for every job that asks for it. Nothing here is in the copy yet.</p>
<ul class="tlist">${report.pending.map((p) => `<li><div><span class="tsec">${esc(IMPORTANCE[p.importance])}</span>${says(p)}<small>${p.kind === 'implied' ? `${esc(p.term)}: your résumé shows it through ${esc(p.youSay)}` : `${esc(p.term)}: the same skill under another name`}</small></div>${pairBtns(p)}</li>`).join('')}</ul></section>` : '';
  const hand = report.needsHandEdit.length ? `<section class="card tcard" aria-labelledby="t-hand"><h2 id="t-hand" class="cardh">Approved but not placed · ${report.needsHandEdit.length}</h2>
<ul class="tlist">${report.needsHandEdit.map((s) => `<li><div>${says(s)}<small>${esc(s.why)}</small></div></li>`).join('')}</ul></section>` : '';
  const declined = report.declined.length ? `<section class="card tcard" aria-labelledby="t-dec"><h2 id="t-dec" class="cardh">Never used · ${report.declined.length}</h2>
<ul class="tlist">${report.declined.map((p) => `<li><div>${says(p)}</div><div class="tbtns"><button class="ob sm" type="button" data-pair="approved" data-job="${esc(p.jobSays)}" data-resume="${esc(p.youSay)}">Approve instead</button></div></li>`).join('')}</ul></section>` : '';
  const gaps = `<section class="card tcard" aria-labelledby="t-gaps"><h2 id="t-gaps" class="cardh">Gaps · not added · ${report.gaps.length}</h2>
${report.gaps.length ? `<p class="tnote">Nothing on this résumé supports these, so they stay off it. If you do have one, add it in Résumés as a fact in your own words: then every version can use it.</p><div class="tchips">${report.gaps.map((g) => `<a class="tgap ${esc(g.importance)}" href="/resumes/add-skill?term=${encodeURIComponent(g.jobSays)}${job ? `&amp;back=${encodeURIComponent(`/job/${encodeURIComponent(job.key)}`)}` : ''}" title="I have this">${esc(g.jobSays)}<small>${esc(IMPORTANCE[g.importance])} · I have this</small></a>`).join('')}</div>` : '<p class="tnote">None: the résumé supports every skill this job names.</p>'}
${report.already.length ? `<p class="tnote">Already in the job's words: ${esc(report.already.join(', '))}.</p>` : ''}</section>`;
  const app = job?.application;
  const usedNote = !job ? 'Pasted text: Mark as used keeps the record; copy its Résumé sent line into the application yourself.'
    : app ? `Mark as used fills Résumé sent on your application${app.resume ? ` (now "${esc(app.resume)}")` : ''}.`
      : 'No application for this job yet. Mark it Applied first, and Mark as used fills its Résumé sent; otherwise it keeps the record only.';
  const actions = `<section class="card tcard tact" aria-labelledby="t-act" data-dp-root><h2 id="t-act" class="cardh">Your copy</h2>
<p class="tnote">${esc(base.name)} [${esc(base.sha.slice(0, 6))}] + ${plural(report.applied.length, 'wording change')}. The base file never changes; the copy is kept for 7 days or until you mark it used.</p>
<div class="tbtns"><button class="cb" type="button" data-download${c.ok ? '' : ' disabled'}>${job ? 'Tailor and download' : 'Download tuned copy'}</button><button class="ob" type="button" data-preview${c.ok ? '' : ' disabled'} aria-expanded="false">Preview page</button><button class="ob" type="button" data-used disabled>Mark as used</button><span class="dp-meter" data-dp-meter hidden></span></div>
<div class="tprev" data-preview-box hidden></div>
<p class="tnote" data-usednote>${usedNote} Download first.</p></section>`;
  return `${check}<section class="card tcard" aria-labelledby="t-chg"><h2 id="t-chg" class="cardh">Changes · ${report.applied.length}</h2>${changes}</section>${pending}${hand}${declined}${gaps}${actions}`;
}

export function renderTune({ status, nav, now, nonce, model }) {
  const { bases, problem, job, baseId, text, result, error, sent } = model;
  const opts = bases.map((b) => `<option value="${esc(b.id)}" data-name="${esc(b.name)}"${b.id === baseId ? ' selected' : ''}>${esc(b.name)} · ${esc(b.sha.slice(0, 6))}</option>`).join('');
  const lede = job ? `For <a href="/job/${esc(encodeURIComponent(job.key))}">${esc(job.title)}</a> at ${esc(job.company)}. Skills you already show, written the way this job writes them. Nothing new is ever added.`
    : 'Skills you already show, written the way a job writes them. Nothing new is ever added. Paste a job description, or open this from a job\'s page.';
  const form = bases.length ? `<form class="card tform" data-tune${job ? ` data-job="${esc(job.key)}"` : ''}>
<label class="fld" for="t-base"><span>Base résumé</span><select id="t-base" name="base">${opts}</select></label>
<label class="fld" for="t-text"><span>Job description${job ? ' (from the posting; edit or paste over it if it is cut short)' : ''}</span><textarea id="t-text" name="text" rows="${job ? 8 : 12}" maxlength="60000" required>${esc(text || '')}</textarea></label>
<div class="tbtns"><button class="cb" type="submit">Tune</button></div></form>` : '';
  const sentList = sent.length ? `<section class="card tcard" aria-labelledby="t-sent"><h2 id="t-sent" class="cardh">Sent copies · ${sent.length}</h2><ul class="tlist">${sent.slice(0, 20).map((r) => `<li><div><b>${esc(r.label)}</b><small>${esc(shortDay(r.at))}${r.title ? ` · ${r.jobKey ? `<a href="/job/${esc(encodeURIComponent(r.jobKey))}">${esc(r.title)}</a>` : esc(r.title)}` : ''}${r.company ? ` at ${esc(r.company)}` : ''}</small></div><div class="tbtns"><a class="ob sm" href="/tune/preview/${esc(r.id)}">Preview</a><a class="ob sm" href="/tune/rebuild/${esc(r.id)}">Rebuild copy</a></div></li>`).join('')}</ul></section>` : '';
  const body = `<style nonce="${nonce}">${TUNE_CSS}</style><div class="board tune tunebox">
<div class="bh1"><div><h1>Tune résumé</h1><p class="sub">${lede}</p></div></div>
${problem ? `<p class="tcheck bad" role="alert">${esc(problem)}</p>` : ''}${form}
<div id="t-result" aria-live="polite">${error ? `<p class="tcheck bad" role="alert">${esc(error)}</p>` : ''}${result ? renderTuneResult(result) : ''}</div>
${sentList}</div>`;
  return layout({ title: 'Tune résumé', active: '/tune', status, nav, now, body, nonce, theme: 'clean', script: TUNE_JS });
}

const VERDICT = { apply: 'Good fit', 'apply with gaps': 'Fits, with gaps', skip: 'Probably a stretch', 'no track': 'No close fit' };

/**
 * The job page's Résumé panel: which base résumé fits (the résumé agent's track matcher), a switch
 * to another base, and that base tuned for this posting inline: changes, approvals, gaps,
 * download and Mark as used. Pasting a fuller description stays on /tune.
 */
export function renderResumePanel(panel) {
  const head = '<div class="label">Résumé for this job</div>';
  if (!panel) return `<section class="sec tunebox" id="resume">${head}<p class="muted">Résumés are not available right now. <a href="/resumes">See existing résumés</a>.</p></section>`;
  const { rec, bases, baseId, job, result, error, problem } = panel;
  if (!bases.length) return `<section class="sec tunebox" id="resume">${head}<p class="muted">${esc(problem || 'No final résumés yet.')} <a href="/resumes">See existing résumés</a>.</p></section>`;
  // A recommendation only when the matcher says the job fits; otherwise the nearest base, said plainly.
  const fits = /^apply/.test(rec?.verdict || '');
  const best = fits ? rec.best : null;
  const why = rec?.why?.length ? `<small>${esc(rec.why[0])}</small>` : '';
  const pick = best ? `<p class="tpick"><span class="tverdict ${esc(rec.verdict.replace(/ /g, '-'))}">${esc(VERDICT[rec.verdict])}</span>Use <b>${esc(best.name)}</b>${why}</p>`
    : `<p class="tpick">${rec?.verdict ? `<span class="tverdict ${esc(rec.verdict.replace(/ /g, '-'))}">${esc(VERDICT[rec.verdict] || rec.verdict)}</span>` : ''}None of your résumés is a close fit for this job${rec?.best ? `; the nearest is <b>${esc(rec.best.name)}</b>` : ''}.${why}</p>`;
  const paste = `/tune?job=${encodeURIComponent(job.key)}&base=${encodeURIComponent(baseId || '')}`;
  if (!job.description.trim()) return `<section class="sec tunebox" id="resume">${head}${pick}<p class="tnote">This posting has no description saved, so it can't be tuned here. <a href="${esc(paste)}">Paste the description</a>.</p></section>`;
  const opts = bases.map((b) => `<option value="${esc(b.id)}" data-name="${esc(b.name)}"${b.id === baseId ? ' selected' : ''}>${esc(b.name)}${best && b.id === best.id ? ' (best fit)' : ''}</option>`).join('');
  // autocomplete="off": a reload must not restore another base over the server-rendered result.
  const form = `<form class="tform tinline" data-tune data-auto data-job="${esc(job.key)}" autocomplete="off"><label class="fld" for="t-base"><span>Base résumé</span><select id="t-base" name="base">${opts}</select></label><textarea name="text" hidden>${esc(job.description || '')}</textarea></form>`;
  const body = `<div id="t-result" aria-live="polite">${error ? `<p class="tcheck bad" role="alert">${esc(error)}</p>` : ''}${result ? renderTuneResult(result) : ''}</div><p class="tnote tpaste">Posting cut short? <a href="${esc(paste)}" data-paste>Paste the full description</a>.</p>`;
  return `<section class="sec tunebox" id="resume">${head}${pick}${form}${body}</section>`;
}

export const TUNE_JS = `const tform = document.querySelector('form[data-tune]'), out = document.getElementById('t-result');
let copyId = null;
const req = () => ({ base: tform.base.value, text: tform.text.value, job: tform.dataset.job || null });
let tuning = false;
async function retune(msg) {
  // The job page has no Tune button: guard re-entry instead of disabling the focused select.
  if (tuning) return;
  tuning = true;
  const b = tform.querySelector('button[type=submit]'); if (b) b.disabled = true;
  out.setAttribute('aria-busy', 'true');
  try { const r = await post('/api/tune', req()); out.innerHTML = r.html; copyId = null; if (msg) toast(msg); }
  catch (err) { toast('Not tuned: ' + err.message); }
  finally { tuning = false; if (b) b.disabled = false; out.removeAttribute('aria-busy'); }
}
if (tform) tform.addEventListener('submit', (e) => { e.preventDefault(); retune(); });
if (tform && tform.dataset.auto != null) tform.base.addEventListener('change', () => {
  const paste = document.querySelector('a[data-paste]');
  if (paste) { const u = new URL(paste.href); u.searchParams.set('base', tform.base.value); paste.href = u.pathname + u.search; }
  retune('Tuned with ' + tform.base.selectedOptions[0].dataset.name);
});
if (out) out.addEventListener('click', async (e) => {
  const pair = e.target.closest('[data-pair]');
  if (pair) {
    pair.disabled = true;
    try { await post('/api/tune/pairing', { job: pair.dataset.job, resume: pair.dataset.resume, decision: pair.dataset.pair }); }
    catch (err) { toast('Not saved: ' + err.message); pair.disabled = false; return; }
    return retune(pair.dataset.pair === 'approved' ? 'Approved: used from now on' : 'Never used again');
  }
  const prevBtn = e.target.closest('[data-preview]');
  if (prevBtn) {
    const box = out.querySelector('[data-preview-box]');
    const meter = out.querySelector('[data-dp-meter]');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; if (meter) meter.hidden = true; prevBtn.setAttribute('aria-expanded', 'false'); prevBtn.textContent = 'Preview page'; return; }
    prevBtn.disabled = true;
    try {
      const r = await post('/api/tune/preview', req());
      const st = document.querySelector('style');
      if (st) {
        const mark = '/*dp-live*/';
        const baseCss = st.textContent.includes(mark) ? st.textContent.slice(0, st.textContent.indexOf(mark)) : st.textContent;
        st.textContent = baseCss + mark + '\\n' + r.css;
      }
      box.innerHTML = r.html;
      box.hidden = false;
      if (meter) meter.hidden = false;
      prevBtn.setAttribute('aria-expanded', 'true');
      prevBtn.textContent = 'Hide preview';
      measureDocxSheets();
    } catch (err) { toast('Preview failed: ' + err.message); }
    finally { prevBtn.disabled = false; }
    return;
  }
  if (e.target.closest('[data-download]')) {
    const b = e.target.closest('[data-download]'); b.disabled = true;
    // For a job, the same one path as Today: tailored, or your page as approved if the agent can't answer.
    const q = req();
    try {
      const r = q.job ? await post('/api/tune/tailor', { base: q.base, job: q.job, text: q.text }) : await post('/api/tune/save', q);
      copyId = r.id; location.href = '/tune/file/' + r.id; out.querySelector('[data-used]').disabled = false;
      // What the downloaded copy is, kept on the page (the changes above are for your page before tailoring).
      if (q.job) {
        const old = out.querySelector('.ttailored'); if (old) old.remove();
        const box = document.createElement('div'); box.className = 'tnote ttailored'; box.setAttribute('role', 'status');
        const h = document.createElement('p');
        h.textContent = r.fallback ? 'Downloaded your page as approved, not tailored: ' + r.fallback + '.' : r.tailored ? 'Downloaded, tailored for this job: ' + r.moved + ' moved' + (r.swapped.length ? ', ' + r.swapped.length + ' swapped in from your other versions' : '') + '.' : 'Downloaded: your page already fits this posting, so its order is kept.';
        box.append(h);
        if (r.tailored && r.changes.length) { const ul = document.createElement('ul'); for (const c of r.changes.slice(0, 8)) { const li = document.createElement('li'); li.textContent = c; ul.append(li); } box.append(ul); }
        const used = out.querySelector('[data-usednote]'); if (used) used.before(box); else out.append(box);
      } else toast('Downloaded ' + r.fileName);
    }
    catch (err) { toast('Not saved: ' + err.message); }
    finally { b.disabled = false; }
    return;
  }
  if (e.target.closest('[data-used]') && copyId) {
    const b = e.target.closest('[data-used]'); b.disabled = true;
    try { const r = await post('/api/tune/used', { id: copyId }); store.set('clearlist.toast', { msg: r.filled ? 'Résumé sent: ' + r.label : 'Recorded: ' + r.label }); location.reload(); }
    catch (err) { toast('Not saved: ' + err.message); b.disabled = false; }
  }
});
${DOCX_PREVIEW_JS}`;

export const TUNE_CSS = `${DOCX_PREVIEW_CSS}
.tprev { margin-top:14px; }
.tprev[hidden], .dp-meter[hidden] { display:none !important; }
.tune { max-width:980px; }
.tunebox .card { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; margin-top:14px; color:#101114; }
.tunebox .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 10px; }
.tform { display:grid; gap:12px; }
.tunebox .fld { display:grid; gap:4px; min-width:0; } .tunebox .fld span { font:500 12.5px var(--sans); color:#393D47; }
.tunebox select, .tunebox textarea { width:100%; min-width:0; box-sizing:border-box; min-height:40px; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px/1.45 var(--sans); color:#101114; background:#FFFFFF; }
.tunebox select { max-width:360px; } .tunebox textarea { resize:vertical; }
.tunebox select:focus, .tunebox textarea:focus, .tunebox a:focus-visible, .tunebox .cb:focus-visible, .tunebox .ob:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.tbtns { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
.tunebox .sm { min-height:36px; padding:0 12px; font-size:13px; text-decoration:none; }
.tunebox .cb[disabled], .tunebox .ob[disabled] { opacity:1; background:#E6E8ED; color:#4A4F5A; border-color:#E6E8ED; cursor:not-allowed; transform:none; }
.tcheck { margin:14px 0 0; padding:12px 16px; border-radius:14px; font-size:14px; }
.tcheck.ok { background:#E6F6EE; color:#0B5A3C; border:1px solid #BFE6D2; } .tcheck.bad { background:#FDE4E1; color:#8A2B1D; border:1px solid #F3B4AC; }
.tchanges { list-style:none; margin:0; padding:0; display:grid; gap:14px; }
.tchanges li { border-top:1px solid #EEF0F3; padding-top:12px; } .tchanges li:first-child { border-top:0; padding-top:0; }
.tch { font-size:14px; color:#393D47; overflow-wrap:anywhere; } .tch b { color:#101114; }
.tsec { display:inline-block; font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; background:#EEF0F3; color:#393D47; border-radius:6px; padding:2px 7px; margin-right:8px; }
.tb, .ta { margin:8px 0 0; font-size:14px; line-height:1.5; overflow-wrap:anywhere; padding:8px 12px; border-radius:10px; }
.tb { background:#F6F7F9; color:#393D47; } .ta { background:#F2F0FF; color:#101114; }
.tb small, .ta small { display:block; font:500 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:#5A5F6B; margin-bottom:2px; }
.ta mark { background:#DCD3FF; color:#101114; border-radius:4px; padding:0 2px; }
.tchanges .tbtns { margin-top:8px; }
.tnone, .tnote { margin:0; font-size:14px; color:#393D47; } .tnote + .tchips, .tchips + .tnote, .tact .tbtns + .tnote, .tact .tnote + .tbtns { margin-top:10px; }
.tlist { list-style:none; margin:0; padding:0; display:grid; gap:10px; }
.tnote + .tlist { margin-top:10px; }
.tlist li { display:flex; justify-content:space-between; align-items:center; gap:8px 16px; flex-wrap:wrap; font-size:14px; color:#393D47; min-width:0; }
.tlist li > div:first-child { min-width:0; flex:1 1 320px; overflow-wrap:anywhere; } .tlist b { color:#101114; } .tlist small { display:block; color:#5A5F6B; font-size:12.5px; margin-top:2px; }
.tlist a { color:#101114; }
.tchips { display:flex; gap:8px; flex-wrap:wrap; }
.tgap { display:inline-flex; align-items:baseline; gap:6px; font:600 13px var(--sans); border-radius:8px; padding:4px 10px; background:#EEF0F3; color:#101114; overflow-wrap:anywhere; }
.tgap small { font:500 11px var(--mono); color:#4A4F5A; } .tgap.required { background:#FFE6D0; } .tgap.required small { color:#7A3A06; }
button.tgap { border:1px solid transparent; min-height:32px; cursor:pointer; text-align:left; transition:border-color .16s var(--ease); } button.tgap:hover { border-color:#101114; } button.tgap:focus-visible { outline:2px solid #101114; outline-offset:2px; } button.tgap:disabled { opacity:.6; cursor:default; }
.tpick { margin:0 0 12px; font-size:15px; color:var(--ink); } .tpick small { display:block; font-size:13px; color:var(--muted); margin-top:2px; }
.tverdict { display:inline-block; font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:6px; padding:2px 7px; margin-right:8px; background:#EEF0F3; color:#393D47; }
.tverdict.apply { background:#E6F6EE; color:#0B5A3C; } .tverdict.apply-with-gaps { background:#F5EAD3; color:#6B4500; } .tverdict.skip, .tverdict.no-track { background:#FDE4E1; color:#8A2B1D; }
.tinline { margin-bottom:4px; } .tpaste { margin-top:12px; } #resume { scroll-margin-top:72px; }
@media (max-width:600px) {
  button.tgap { min-height:44px; }
  .tunebox .card { padding:14px; border-radius:16px; }
  .tunebox select, .tunebox textarea, .tunebox .sm { min-height:44px; } .tunebox select { max-width:none; }
}
`;
