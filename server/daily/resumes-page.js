// Résumés: your versions, each a page you can open beside your original; your original résumé and
// your details beside them; the skills you said you have; every copy you sent (rebuilt exactly on
// download); and Resume Copilot's older copies at the end. Every value goes through esc(); no style
// attributes (CSP): widths are SVG attributes.
import { esc, safeUrl, pageLayout as layout, plural } from './render.js';
import { aiCallText, aiMode } from '../resume/llm.js';
import { runCard, RUN_JS, RUN_CSS } from './run-status.js';
import { resultsLine } from './results.js';
import { findTools } from '../resume/checks.js';

/** The skill an old claim names (a known tool), or null when it is a whole posting sentence. */
const toolIn = (text) => findTools(String(text || ''))[0]?.canon || null;

/** What a finished run used: a bill for an API, local $0.00 inference, or a share of a signed-in plan. */
export const costNote = (run) => (run.billing === 'local' ? ' Ran locally ($0.00, no API charge).' : run.billing === 'plan' ? ` Ran on your signed-in AI plan (about $${Number(run.spent || 0).toFixed(2)} of usage, no API charge).` : run.billing === 'console' ? ` Ran through Claude Code on a Console account: billed about $${Number(run.spent || 0).toFixed(2)}.` : ` Cost $${Number(run.spent || 0).toFixed(2)}.`);

const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const ICON = {
  doc: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12m0 0l-5-5m5 5l5-5M5 20h14"/></svg>',
  cols: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  up: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m0 0l-5 5m5-5l5 5M5 20h14"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>',
};

/** One résumé as it reads: name and headline, summary, roles and their bullets, named projects, education, skills. */
export function paper(m) {
  const fmtItem = (s) => {
    const str = String(s || '');
    const colon = str.match(/^([^:]{2,36}:)(\s+.+)$/);
    if (colon && m.projectGroups?.length) return `<b>${esc(colon[1])}</b>${esc(colon[2])}`;
    const dash = str.match(/^([^—–]{3,75})(\s+[—–]\s+.+)$/);
    if (dash && m.projectGroups?.length && !/^\w+\s+(?:across|into|using|with|for|on|in)\b/i.test(str)) return `<b>${esc(dash[1])}</b>${esc(dash[2])}`;
    return esc(str);
  };
  const list = (xs) => (xs.length ? `<ul>${xs.map((b) => `<li>${fmtItem(b)}</li>`).join('')}</ul>` : '');
  const exec = Boolean(m.projectGroups?.length);
  const roles = m.roles.map((r) => `<div class="rrole"><p class="rrh"><span><b>${esc(r.title)}</b>${exec ? ' — ' : ', '}${esc(r.employer)}${!exec && r.location ? ` · ${esc(r.location)}` : ''}</span><span>${esc(exec && r.location ? r.location : r.dates)}</span></p>${exec ? `<p class="rdates">${esc(r.dates)}</p>` : ''}${list(r.bullets)}${r.sections.map((s) => `<p class="rsec">${esc(s.label)}</p>${list(s.bullets)}`).join('')}</div>`).join('');
  const projectsHtml = exec
    ? `<h4>Projects</h4>${m.projectGroups.map((g) => `<div class="rrole">${g.title ? `<p class="rrh"><span><b>${esc(g.title)}</b></span><span>${esc(g.stack || '')}</span></p>` : ''}${list(g.bullets)}</div>`).join('')}`
    : (m.projects.length ? `<h4>Projects</h4>${list(m.projects)}` : '');
  return `<div class="rpaper${exec ? ' exec' : ''}"><p class="rname">${esc(m.header.name)}</p>${m.header.headline ? `<p class="rhead">${esc(m.header.headline)}</p>` : ''}${m.header.contact.length ? `<p class="rcontact">${m.header.contact.map(esc).join(exec ? ' | ' : ' · ')}</p>` : ''}${m.header.availability ? `<p class="rcontact">${esc(m.header.availability)}</p>` : ''}
${m.summary.length ? `<h4>Summary</h4><p>${esc(m.summary.join(' '))}</p>` : ''}
${roles ? `<h4>Experience</h4>${roles}` : ''}${projectsHtml}
${m.education.length ? `<h4>Education</h4>${m.education.map((e) => `<p class="rrh"><span><b>${esc(e.credential)}</b>, ${esc(e.school)}</span><span>${esc(e.dates)}</span></p>`).join('')}` : ''}
${m.certifications.length ? `<h4>Certifications</h4>${list(m.certifications)}` : ''}${m.skills.length ? `<h4>Skills</h4>${m.skills.map((s) => `<p>${fmtItem(s)}</p>`).join('')}` : ''}</div>`;
}

/** A thin progress bar (SVG, so no style attribute): how much of a version you have decided. */
const bar = (done, total) => {
  const pct = total ? Math.round((100 * done) / total) : 0;
  return `<svg class="rbar" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label="${done} of ${total} lines decided"><rect width="100" height="6" rx="3" class="rbar-bg"/><rect width="${pct}" height="6" rx="3" class="rbar-fg"/></svg>`;
};

function versionCard(t, prog, g, rv, res) {
  const href = `/resumes/version/${esc(encodeURIComponent(t.id))}`;
  const p = prog || { total: 0, todo: 0 };
  const decided = p.total - p.todo;
  const status = t.ok ? '<span class="rst ok">Final</span>' : '<span class="rst draft">In review</span>';
  const w = p.words || 0;
  const length = w && w < 450 ? `<p class="rshort">Fills ${w < 240 ? 'under half' : 'part'} of a page (about ${w} words). Open it to rewrite it as a full page.</p>` : '';
  const meta = t.ok ? 'Approved: used for every job it fits.' : p.todo ? `${plural(p.todo, 'line')} to decide, then approve the page.` : `Ready to approve: ${esc(t.problems[0] || 'open it to approve the page')}.`;
  return `<article class="rv${t.ok ? ' ok' : ''}" aria-labelledby="r-${esc(t.id)}">
<a class="rthumb" href="${href}" tabindex="-1" aria-hidden="true">${t.model ? paper(t.model) : ''}</a>
<div class="rvbody"><header><h2 id="r-${esc(t.id)}">${esc(t.name)}</h2>${status}</header>
${t.targets.length ? `<p class="rchips">${t.targets.slice(0, 4).map((x) => `<span>${esc(x)}</span>`).join('')}${t.targets.length > 4 ? `<span>+${t.targets.length - 4}</span>` : ''}</p>` : ''}
<div class="rprog">${bar(decided, p.total)}<span class="num">${decided}/${p.total}</span></div><p class="rmeta">${meta}</p>${length}${t.ok || res?.sent ? `<p class="rresults${res && res.sent ? '' : ' none'}"><b>Results</b> ${esc(resultsLine(res))}${res && res.sent ? ' <a href="/applications">Applications</a>' : ''}</p>` : ''}${rv ? `<p class="rgrade">Writing: <b class="num">${rv.total}/${rv.max}</b> on the career-center rubric${rv.stale ? ' (page changed since)' : ''} <a href="${href}#writing">See why</a></p>` : ''}${g && g.postings && g.coverage != null ? `<p class="rgrade"><b class="num">${g.coverage}%</b> shown of what ${plural(g.postings, 'matching posting')} ${g.postings === 1 ? 'requires' : 'require'}${g.gaps.length ? `; top gap: ${esc(g.gaps[0].term)}` : ''} <a href="${href}#postings">Details</a></p>` : ''}
<div class="rbtns"><a class="cb" href="${href}">${ICON.cols}Side by side</a>${t.model ? `<a class="ob icon" href="/resumes/preview/${esc(encodeURIComponent(t.id))}" aria-label="Preview ${esc(t.name)} full page">${ICON.eye}<span>Preview</span></a>` : ''}${t.ok ? `<a class="ob icon" href="/resumes/base/${esc(encodeURIComponent(t.id))}" aria-label="Download ${esc(t.name)} as Word">${ICON.down}<span>.docx</span></a>` : ''}</div></div></article>`;
}

/** Versions the writer suggested from your facts: each written on its own when you pick it. */
function suggestionsBlock(suggested, canSuggest) {
  if (suggested.length) {
    return `<div class="rsugg"><p class="rmeta"><b>Suggested from your facts.</b> Each one you write is ${aiMode() === 'api' ? 'one AI call (up to $2.50)' : 'one run of the résumé agent on your plan'}, one at a time.</p><ul>${suggested.map((s) => `<li><b>${esc(s.name)}</b><p class="rchips">${s.targets.map((x) => `<span>${esc(x)}</span>`).join('')}</p>${s.why ? `<p class="rwhy">${esc(s.why)}</p>` : ''}<div class="rbtns"><button type="button" class="cb sm" data-write-sugg="${esc(s.name)}" data-targets="${esc(JSON.stringify(s.targets))}">Write this version</button><button type="button" class="ob sm" data-drop-sugg="${esc(s.name)}">Not this one</button></div></li>`).join('')}</ul></div>`;
  }
  return canSuggest ? `<div class="rsugg"><p class="rmeta">Not sure which versions to make? The writer can suggest them from your confirmed facts: ${esc(aiCallText())}, and nothing is written until you pick.</p><div class="rbtns"><button type="button" class="cb" data-suggest>Suggest versions</button></div></div>` : '';
}

function newVersionCard(run, suggested = [], canSuggest = false) {
  return `<article class="rv rnew" id="new" aria-labelledby="r-new"><div class="rvbody"><header><h2 id="r-new"><span class="rplus">${ICON.plus}</span>New version</h2></header>
${suggestionsBlock(suggested, canSuggest)}<p class="rmeta">${suggested.length || canSuggest ? '<b>Or name your own.</b> ' : ''}Name it and say which job titles it's for. ${aiMode() === 'api' ? 'One AI call (up to $2.50)' : 'One run of the résumé agent on your Claude plan'} writes the whole résumé from what you confirmed; then you go through it beside your original.</p>
<form class="rform" data-version><label for="r-vname">Name</label><input id="r-vname" name="name" maxlength="60" placeholder="App Support" autocomplete="off">
<label for="r-vt">Job titles, one per line</label><textarea id="r-vt" name="targets" rows="2" maxlength="500" placeholder="Application Support Analyst&#10;Production Support Analyst"></textarea>
<div class="rbtns"><button class="cb" type="submit">Write this version</button></div></form></div></article>`;
}

function uploadForm(replace) {
  return `<form class="rform" data-upload><label class="rdrop" for="r-file"><span class="ricon">${ICON.up}</span><b data-drop-label>${replace ? 'Choose a new Word file' : 'Choose your Word file'}</b><small>or drop it here (.docx)</small><input id="r-file" name="file" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"></label>
<label for="r-paste">Or paste it</label><textarea id="r-paste" name="text" rows="4" maxlength="60000" placeholder="Paste your résumé here"></textarea>
<p class="rnote">Saving it starts ${esc(aiCallText())} to read it into facts you confirm: its whole text, contact lines included, and any notes you added go to the résumé agent. Your name and contact lines are also read here on your computer, for Your details.</p>
<div class="rbtns"><button class="cb" type="submit">${replace ? 'Replace and read it' : 'Save and read it'}</button></div></form>`;
}

function originalCard(orig, toConfirm, readAny) {
  if (!orig) {
    return `<section class="card rorig rempty" aria-labelledby="r-orig"><h2 id="r-orig" class="cardh">Your original résumé</h2>
<p class="rlead">Start here. Upload or paste your résumé once. Each version is written from it, and shown beside it so you can see every change.</p>${uploadForm(false)}</section>`;
  }
  const lines = orig.lines.length;
  const steps = [[true, 'Uploaded', plural(lines, 'line')], [readAny && !toConfirm, 'What we read', !readAny ? 'not read yet' : toConfirm ? `${toConfirm} to confirm` : 'all decided']];
  return `<section class="card rorig" aria-labelledby="r-orig"><h2 id="r-orig" class="cardh">Your original résumé</h2>
<div class="rfile"><span class="ricon">${ICON.doc}</span><div><b>${esc(orig.file)}</b><small>${esc(orig.file)}, ${plural(lines, 'line')}. Every version below is shown beside it.</small></div></div>
<ol class="rsteps">${steps.map(([ok, t, s]) => `<li class="${ok ? 'ok' : 'todo'}"><span class="rdot">${ok ? ICON.check : ''}</span><span>${t}</span><small>${esc(s)}</small></li>`).join('')}</ol>
<div class="rbtns"><a class="${toConfirm ? 'cb' : 'ob'}" href="/resumes/original">What we read${toConfirm ? ` · ${toConfirm} to confirm` : ''}</a><button class="ob" type="button" data-read>Read it again</button><button class="ob" type="button" data-toggle="r-replace" aria-expanded="false">Replace</button></div>
<div id="r-replace" hidden>${uploadForm(true)}</div></section>`;
}

function detailsCard(identity) {
  const name = identity?.name || '', contact = identity?.contact || [];
  return `<section class="card rme" aria-labelledby="r-you"><h2 id="r-you" class="cardh">Your details</h2>
<div class="rid"><b>${name ? esc(name) : 'No name yet'}</b>${contact.length ? `<small>${contact.map(esc).join(' · ')}</small>` : '<small>No contact lines yet</small>'}</div>
<button class="ob sm" type="button" data-toggle="r-idform" aria-expanded="false">Edit</button>
<form class="rform" data-identity id="r-idform" hidden><label for="r-name">Name</label><input id="r-name" name="name" maxlength="80" value="${esc(name)}" autocomplete="name">
<label for="r-contact">Contact, one per line (city, email, phone, LinkedIn)</label><textarea id="r-contact" name="contact" rows="3" maxlength="800">${esc(contact.join('\n'))}</textarea>
<label for="r-avail">Work authorization or relocation (optional, printed under your contact line)</label><input id="r-avail" name="availability" maxlength="120" placeholder="For example: US citizen · Open to relocation" value="${esc(identity?.availability || '')}">
<div class="rbtns"><button class="cb" type="submit">Save</button></div></form></section>`;
}

export function renderResumes({ status, nav, now, nonce, model }) {
  const { library = { tracks: [], claimed: [], problem: null }, sent = [], copilot = { rows: [], problem: null }, progress = {} } = model;
  const tracks = library.tracks;
  const finals = tracks.filter((t) => t.ok).length;
  const todo = tracks.reduce((n, t) => n + (progress[t.id]?.todo || 0), 0);
  const stats = [[`${finals}/${tracks.length}`, 'versions final', finals === tracks.length && tracks.length ? 'ok' : ''], [String(todo), 'lines to decide', todo ? 'warn' : 'ok'],
    [String(sent.length), 'copies sent', '']];
  const gapsLink = tracks.length ? `<p class="rnote"><a class="cb" href="/resumes/match">Match your postings</a> Answer the gap questions, decide posting wording, and show what you have on each version, in that order, with each version's match now and what it could be.</p>` : '';
  const grid = `<div class="rgrid">${tracks.map((t) => versionCard(t, progress[t.id], model.grade?.tracks?.[t.id], model.reviews?.[t.id], model.results?.byVersion?.[t.id])).join('')}${newVersionCard(model.run, model.suggested || [], Boolean(model.canSuggest))}</div>${library.problem && !tracks.length ? `<p class="rnote">${esc(library.problem)}</p>` : ''}`;
  // Old "I have this" claims: no longer added to copies. Each becomes a fact in your own words, or goes.
  const claimed = library.claimed.length ? `<section class="card" aria-labelledby="r-claims"><h2 id="r-claims" class="cardh">Skills you said you have, to settle · ${library.claimed.length}</h2>
<p class="rnote">These were added to tuned copies before. Now a skill reaches your résumé only as a fact in your own words: add each skill you really used and isn't already in your facts, and drop the rest.</p><ul class="rclaims">${library.claimed.map((c) => `<li><span>${esc(c.text)}</span><small>${esc(c.date || '')}</small>${toolIn(c.text) ? `<a class="cb sm" href="/resumes/add-skill?term=${encodeURIComponent(toolIn(c.text))}&amp;claim=${encodeURIComponent(c.text)}">Add ${esc(toolIn(c.text))} as a fact</a>` : '<small>a posting line, not a skill: drop it, or add the skill it names</small>'}<button type="button" class="ob" data-unclaim="${esc(c.text)}">Drop</button></li>`).join('')}</ul></section>` : '';
  const sentList = `<section class="card" aria-labelledby="r-sent"><h2 id="r-sent" class="cardh">Copies you sent · ${sent.length}</h2>
${sent.length > 50 ? '<p class="rnote">Showing the newest 50.</p>' : ''}${sent.length ? `<ul class="rsent">${sent.slice(0, 50).map((r) => `<li><div><b>${esc(r.title || 'Pasted job')}</b>${r.company ? ` at ${esc(r.company)}` : ''}<small>${esc(shortDay(r.at))} · ${esc(r.label)}</small></div><a class="ob" href="/tune/rebuild/${esc(r.id)}">Download</a><a class="ob" href="/tune/preview/${esc(r.id)}">Preview</a></li>`).join('')}</ul>`
    : '<p class="rnote">None yet. Download a tuned résumé from a job and mark it used (or press I applied on Today right after).</p>'}</section>`;
  const old = copilot.rows.length ? `<section class="card rold" aria-labelledby="r-old"><h2 id="r-old" class="cardh">Older: Resume Copilot copies · ${copilot.rows.length}</h2><button class="ob sm" type="button" data-toggle="r-oldlist" aria-expanded="false">Show them</button><div id="r-oldlist" hidden>${copilot.rows.length > 20 ? '<p class="rnote">Showing the newest 20.</p>' : ''}<ul class="rsent">${copilot.rows.slice(0, 20).map((r) => `<li><div><b>${r.url ? `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title || 'Untitled role')}</a>` : esc(r.title || 'Untitled role')}</b> at ${esc(r.company || 'a company')}<small>${esc(String(r.created_at || '').slice(0, 10))} · ${esc(r.status || '')}</small></div></li>`).join('')}</ul></div></section>` : '';
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board resumes">
<div class="rhero"><div><h1>Résumés</h1><p class="sub">Your versions, each one beside your original. Open one to go through it line by line.</p></div><a class="cb" href="#new" data-focus-new>${ICON.plus}New version</a></div>
<dl class="rstats">${stats.map(([n, l, c]) => `<div class="${c}"><dt>${esc(l)}</dt><dd class="num">${esc(n)}</dd></div>`).join('')}</dl>
${model.run && model.run.kind === 'propose' && model.run.state === 'done' && !model.toConfirm && model.readAny && !/to decide/.test(model.run.message || '') ? '' : runCard(model.run, model.run && model.run.state !== 'running' ? costNote(model.run) : '')}
<div class="rlayout"><div class="rmain"><h2 class="rsech">Your versions</h2>${grid}${gapsLink}${claimed}${sentList}${old}${copilot.problem ? `<p class="rnote">Older Resume Copilot copies: ${esc(copilot.problem)}</p>` : ''}</div>
<aside class="raside" aria-label="Your original and your details">${originalCard(model.original, model.toConfirm || 0, model.readAny !== false)}${detailsCard(model.identity)}</aside></div></div>`;
  return layout({ title: 'Résumés', active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS });
}

const JS = `const lines = (v) => v.split('\\n').map((x) => x.trim()).filter(Boolean);
document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (!f.matches('form[data-upload], form[data-version], form[data-identity]')) return;
  e.preventDefault();
  const btn = f.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    if (f.matches('form[data-identity]')) {
      await post('/api/resume/identity', { name: f.elements.name.value, contact: lines(f.elements.contact.value), availability: f.elements.availability ? f.elements.availability.value : undefined });
      store.set('clearlist.toast', { msg: 'Saved' });
    } else if (f.matches('form[data-version]')) {
      await post('/api/resume/run', { kind: 'version', name: f.elements.name.value, targets: lines(f.elements.targets.value) });
      store.set('clearlist.toast', { msg: 'Writing it now. This page updates when it is ready.' });
    } else {
      const file = f.elements.file.files[0];
      let body = { text: f.elements.text.value };
      if (file) {
        if (file.size > 1500000) throw new Error('that file is over 1.5 MB; paste the text instead');
        const buf = new Uint8Array(await file.arrayBuffer());
        let bin = ''; for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
        body = { docx: btoa(bin) };
      }
      const r = await post('/api/resume/upload', body);
      // One consent, shown on the form: saving starts the read.
      const filled = r.filled ? ' Check Your details: your name was filled in from the top.' : '';
      try { await post('/api/resume/run', { kind: 'propose' }); store.set('clearlist.toast', { msg: 'Saved and reading it now.' + filled }); }
      catch (err) { store.set('clearlist.toast', { msg: 'Saved. Press Read it again: reading did not start (' + err.message + ').' }); }
    }
    location.reload();
  } catch (err) { toast('Not saved: ' + err.message); btn.disabled = false; }
});
// Drop a Word file on the upload box; the chosen file's name shows in it.
for (const drop of document.querySelectorAll('.rdrop')) {
  const input = drop.querySelector('input[type=file]'), label = drop.querySelector('[data-drop-label]');
  const show = () => { if (input.files[0]) { label.textContent = input.files[0].name; drop.classList.add('has'); } };
  input.addEventListener('change', show);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) { input.files = e.dataTransfer.files; show(); } });
}
document.addEventListener('click', async (e) => {
  const tg = e.target.closest('button[data-toggle]');
  if (tg) { const el = document.getElementById(tg.dataset.toggle); el.hidden = !el.hidden; tg.setAttribute('aria-expanded', String(!el.hidden)); if (!el.hidden) { const first = el.querySelector('input, textarea'); if (first) first.focus(); } return; }
  if (e.target.closest('[data-focus-new]')) { const n = document.getElementById('r-vname'); if (n) setTimeout(() => n.focus(), 0); return; }
  const sg = e.target.closest('button[data-suggest],button[data-write-sugg],button[data-drop-sugg]');
  if (sg) {
    sg.disabled = true;
    try {
      if (sg.hasAttribute('data-suggest')) { await post('/api/resume/run', { kind: 'suggest' }); store.set('clearlist.toast', { msg: 'Choosing versions now. This page updates when it is done.' }); }
      else if (sg.hasAttribute('data-write-sugg')) { await post('/api/resume/run', { kind: 'version', name: sg.dataset.writeSugg, targets: JSON.parse(sg.dataset.targets) }); store.set('clearlist.toast', { msg: 'Writing it now. This page updates when it is ready.' }); }
      else { await post('/api/resume/suggestion', { name: sg.dataset.dropSugg }); }
      location.reload();
    } catch (err) { toast('Not started: ' + err.message); sg.disabled = false; }
    return;
  }
  const rd = e.target.closest('button[data-read]');
  if (rd) {
    if (!confirm('This runs ${aiCallText()} to read your résumé into facts you confirm. Go ahead?')) return;
    rd.disabled = true;
    try { await post('/api/resume/run', { kind: 'propose' }); store.set('clearlist.toast', { msg: 'Reading it now. This page updates when it is done.' }); location.reload(); }
    catch (err) { toast('Not started: ' + err.message); rd.disabled = false; }
    return;
  }
  const b = e.target.closest('button[data-unclaim]'); if (!b) return;
  b.disabled = true;
  try { await post('/api/tune/claim', { text: b.dataset.unclaim, have: false }); }
  catch (err) { toast('Not saved: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: 'Dropped.' });
  location.reload();
});
${RUN_JS}`;

const CSS = `${RUN_CSS}
.resumes { --ink:#101114; --muted:#5A5F6B; --line:#E6E8ED; --soft:#F6F7F9; --ok:#0B5A3C; --okbg:#E6F6EE; --warn:#6B4500; --warnbg:#F5EAD3; --shadow:0 1px 2px rgba(16,17,20,.04), 0 10px 28px -16px rgba(16,17,20,.18); }
.resumes .rhero { display:flex; justify-content:space-between; align-items:flex-end; gap:12px 20px; flex-wrap:wrap; }
.resumes .rhero h1 { margin:0; text-wrap:balance; } .resumes .rhero .sub { margin:8px 0 0; text-wrap:pretty; }
.resumes .cb, .resumes .ob { display:inline-flex; align-items:center; gap:8px; transition-property:transform, background-color, border-color, box-shadow; transition-duration:150ms; transition-timing-function:ease-out; }
.resumes .cb:active, .resumes .ob:active { transform:scale(.97); }
.resumes .sm { min-height:36px; padding:0 12px; font-size:13px; }
.resumes .rstats { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:12px; margin:18px 0 0; }
.resumes .rstats > div { background:#FFFFFF; border:1px solid var(--line); border-radius:18px; padding:14px 16px; box-shadow:var(--shadow); min-width:0; }
.resumes .rstats dt { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
.resumes .rstats dd { margin:6px 0 0; font:700 28px/1 var(--sans); color:var(--ink); font-variant-numeric:tabular-nums; }
.resumes .rstats .ok dd { color:var(--ok); } .resumes .rstats .warn dd { color:var(--warn); }
.resumes .rlayout { display:grid; grid-template-columns:minmax(0,1fr) 360px; gap:20px; margin-top:20px; align-items:start; }
.resumes .raside { position:sticky; top:76px; display:grid; gap:14px; }
.resumes .rsech { margin:0 0 10px; font:700 17px var(--sans); color:var(--ink); }
.resumes .rgrid { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:14px; }
.resumes .rv { display:flex; flex-direction:column; background:#FFFFFF; border:1px solid var(--line); border-radius:20px; overflow:hidden; box-shadow:var(--shadow); min-width:0; transition-property:transform, box-shadow; transition-duration:180ms; transition-timing-function:ease-out; }
.resumes .rv:hover { transform:translateY(-2px); box-shadow:0 1px 2px rgba(16,17,20,.05), 0 18px 36px -18px rgba(16,17,20,.28); }
.resumes .rthumb { display:block; position:relative; height:168px; overflow:hidden; background:var(--soft); border-bottom:1px solid var(--line); text-decoration:none; color:inherit; }
.resumes .rthumb .rpaper { width:200%; transform:scale(.5); transform-origin:top left; margin:0; border:0; border-radius:0; padding:28px 32px; background:#FFFFFF; pointer-events:none; }
.resumes .rthumb::after { content:""; position:absolute; inset:auto 0 0 0; height:56px; background:linear-gradient(to bottom, rgba(255,255,255,0), #FFFFFF); }
.resumes .rvbody { display:flex; flex-direction:column; gap:10px; padding:16px 18px 18px; flex:1; }
.resumes .rvbody header { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.resumes .rv h2 { margin:0; font:700 18px/1.25 var(--sans); color:var(--ink); text-wrap:balance; display:flex; align-items:center; gap:8px; }
.resumes .rst { flex:none; font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:999px; padding:3px 9px; }
.resumes .rst.ok { background:var(--okbg); color:var(--ok); } .resumes .rst.draft { background:var(--warnbg); color:var(--warn); }
.resumes .rchips { margin:0; display:flex; flex-wrap:wrap; gap:6px; } .resumes .rchips span { font:500 12px var(--sans); color:#393D47; background:var(--soft); border:1px solid var(--line); border-radius:999px; padding:2px 9px; }
.resumes .rprog { display:flex; align-items:center; gap:10px; } .resumes .rbar { flex:1; height:6px; } .resumes .rbar-bg { fill:#EEF0F3; } .resumes .rbar-fg { fill:#101114; } .resumes .rv.ok .rbar-fg { fill:var(--ok); }
.resumes .rprog .num { font:600 12px var(--mono); color:var(--muted); font-variant-numeric:tabular-nums; }
.resumes .rshort { margin:0; padding:8px 10px; border-radius:10px; background:var(--warnbg); color:var(--warn); font-size:13px; font-weight:600; text-wrap:pretty; }
.resumes .rsugg { margin:0 0 12px; padding:0 0 12px; border-bottom:1px solid #E4E6EB; } .resumes .rsugg ul { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:10px; } .resumes .rsugg li { padding:10px 12px; border:1px solid #E4E6EB; border-radius:10px; } .resumes .rsugg .rwhy { margin:4px 0 8px; font-size:13px; color:#393D47; text-wrap:pretty; }
.resumes .rresults { margin:0; padding:8px 10px; border-radius:10px; background:#EEF5FF; color:#1F3F8C; font-size:13px; text-wrap:pretty; } .resumes .rresults b { margin-right:4px; } .resumes .rresults.none { background:var(--soft, #F6F7F9); color:#5A5F6B; } .resumes .rresults a { font-weight:600; }
.resumes .rgrade { margin:0; font-size:13px; color:#393D47; text-wrap:pretty; } .resumes .rgrade b { font:700 14px var(--sans); color:var(--ink); } .resumes .rgrade a { font-weight:600; }
.resumes .rmeta { margin:0; font-size:13.5px; color:var(--muted); text-wrap:pretty; }
.resumes .rbtns { display:flex; gap:8px; flex-wrap:wrap; margin-top:auto; padding-top:4px; }
.resumes .rnew { border-style:dashed; border-width:1.5px; box-shadow:none; background:#FBFBFC; } .resumes .rnew:hover { transform:none; box-shadow:none; }
.resumes .rplus { display:inline-grid; place-items:center; width:28px; height:28px; border-radius:9px; background:var(--ink); color:#FFFFFF; }
.resumes .rform { display:grid; gap:6px; margin-top:4px; } .resumes .rform label { font:500 12.5px var(--sans); color:#393D47; } .resumes [hidden] { display:none !important; }
.resumes input:not([type=file]), .resumes textarea { width:100%; box-sizing:border-box; min-height:44px; padding:9px 12px; border:1px solid #C9CDD5; border-radius:12px; font:14px/1.45 var(--sans); color:var(--ink); background:#FFFFFF; transition-property:border-color, box-shadow; transition-duration:150ms; }
.resumes textarea { resize:vertical; } .resumes input:focus, .resumes textarea:focus { outline:2px solid var(--ink); outline-offset:1px; border-color:var(--ink); }
.resumes .rrun { margin:0; padding:10px 12px; border-radius:12px; background:#EEF0F3; font-size:13.5px; color:var(--ink); } .resumes .rrun.done { background:var(--okbg); color:var(--ok); } .resumes .rrun.failed { background:#FDE4E1; color:#8A2B1D; } .resumes .rrun a { color:inherit; font-weight:600; }
.resumes .card { background:#FFFFFF; border:1px solid var(--line); border-radius:20px; padding:18px 20px; min-width:0; box-shadow:var(--shadow); }
.resumes .rmain > .card { margin-top:16px; }
.resumes .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin:0 0 10px; }
.resumes .rnote { margin:6px 0 0; font-size:13.5px; color:var(--muted); overflow-wrap:anywhere; text-wrap:pretty; }
.resumes .rlead { margin:0 0 12px; font-size:15px; color:var(--ink); text-wrap:pretty; }
.resumes .rempty { border:1.5px solid var(--ink); }
.resumes .rfile { display:flex; gap:12px; align-items:center; } .resumes .rfile b { display:block; font-size:14.5px; color:var(--ink); overflow-wrap:anywhere; } .resumes .rfile small { display:block; font-size:12.5px; color:var(--muted); }
.resumes .ricon { flex:none; display:inline-grid; place-items:center; width:40px; height:40px; border-radius:12px; background:var(--soft); color:var(--ink); }
.resumes .rsteps { list-style:none; margin:14px 0 4px; padding:0; display:grid; gap:8px; }
.resumes .rsteps li { display:grid; grid-template-columns:22px 1fr auto; align-items:center; gap:10px; font-size:14px; color:var(--ink); }
.resumes .rsteps small { font-size:12.5px; color:var(--muted); } .resumes .rsteps .todo small { color:var(--warn); font-weight:600; }
.resumes .rdot { display:inline-grid; place-items:center; width:22px; height:22px; border-radius:50%; border:2px solid #C9CDD5; color:#FFFFFF; box-sizing:border-box; }
.resumes .rsteps .ok .rdot { background:var(--ok); border-color:var(--ok); } .resumes .rsteps .todo .rdot { border-color:var(--warn); border-style:dashed; }
.resumes .rdrop { position:relative; display:grid; justify-items:center; gap:4px; padding:20px 16px; border:1.5px dashed #C9CDD5; border-radius:16px; background:var(--soft); text-align:center; cursor:pointer; transition-property:border-color, background-color; transition-duration:150ms; }
.resumes .rdrop:hover, .resumes .rdrop.over { border-color:var(--ink); background:#FFFFFF; } .resumes .rdrop.has { border-style:solid; border-color:var(--ok); }
.resumes .rdrop b { font:600 14px var(--sans); color:var(--ink); overflow-wrap:anywhere; } .resumes .rdrop small { font-size:12.5px; color:var(--muted); }
.resumes .rdrop input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; } .resumes .rdrop:focus-within { outline:2px solid var(--ink); outline-offset:2px; }
.resumes .rid b { display:block; font-size:15px; color:var(--ink); } .resumes .rid small { display:block; margin:2px 0 10px; font-size:13px; color:var(--muted); overflow-wrap:anywhere; }
.resumes .rpaper { border:1px solid var(--line); border-radius:12px; padding:18px; font:14px/1.5 var(--sans); color:var(--ink); background:#FBFBFC; }
.resumes .rpaper p { margin:2px 0; } .resumes .rpaper ul { margin:4px 0 8px; padding-left:18px; } .resumes .rpaper li { margin:2px 0; }
.resumes .rname { font:700 18px var(--sans); } .resumes .rhead { color:#393D47; } .resumes .rcontact { font-size:13px; color:var(--muted); }
.resumes .rpaper h4 { margin:14px 0 4px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); border-bottom:1px solid var(--line); padding-bottom:3px; }
.resumes .rrh { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; } .resumes .rrh span:last-child { font-size:13px; color:var(--muted); }
.resumes .rpaper.exec { font-family:Arial,Helvetica,sans-serif; padding:22px 26px; line-height:1.42; color:#222222; background:#FFFFFF; }
.resumes .rpaper.exec .rname { text-align:center; color:#1F3864; font:700 22px/1.2 Arial,Helvetica,sans-serif; margin:0 0 3px; }
.resumes .rpaper.exec .rhead { text-align:center; color:#222222; font:700 13.5px/1.3 Arial,Helvetica,sans-serif; margin:0 0 3px; }
.resumes .rpaper.exec .rcontact { text-align:center; color:#555555; font:400 12px/1.3 Arial,Helvetica,sans-serif; margin:0 0 10px; }
.resumes .rpaper.exec h4 { color:#1F3864; font:700 13px/1.3 Arial,Helvetica,sans-serif; letter-spacing:.03em; border-bottom:1.5px solid #1F3864; margin:13px 0 6px; padding-bottom:2px; }
.resumes .rpaper.exec .rrole { margin:8px 0 6px; }
.resumes .rpaper.exec .rdates { font-style:italic; font-size:12.5px; color:#555555; margin:1px 0 4px; }
.resumes .rpaper.exec ul { margin:3px 0 8px; padding-left:18px; } .resumes .rpaper.exec li { margin:3.5px 0; }
.resumes .rsec { font-weight:600; font-size:13px; color:#393D47; }
.resumes .rclaims, .resumes .rsent { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:8px; }
.resumes .rclaims li, .resumes .rsent li { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; border-top:1px solid #EEF0F3; padding-top:8px; min-width:0; }
.resumes .rclaims span { font-weight:600; color:var(--ink); overflow-wrap:anywhere; flex:1 1 200px; } .resumes .rclaims small, .resumes .rsent small { display:block; color:var(--muted); font-size:12.5px; }
.resumes .rsent div { flex:1 1 240px; min-width:0; overflow-wrap:anywhere; } .resumes .rsent a { color:var(--ink); }
.resumes .ob:focus-visible, .resumes .cb:focus-visible, .resumes a:focus-visible, .resumes button:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
@media (max-width:1100px) { .resumes .rlayout { grid-template-columns:minmax(0,1fr); } .resumes .raside { position:static; order:-1; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); } }
@media (max-width:700px) { .resumes .rstats { grid-template-columns:repeat(2, minmax(0,1fr)); } .resumes .rhero > .cb { width:100%; justify-content:center; } .resumes .sm { min-height:44px; } }
@media (prefers-reduced-motion: reduce) { .resumes .rv, .resumes .cb, .resumes .ob { transition:none; } .resumes .rv:hover { transform:none; } }
`;
