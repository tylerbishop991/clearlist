// Résumé versions beside your original (Résumés tab). Two pages:
//   /resumes/original      your uploaded résumé as a page on the left; what was read from it on the
//                          right: the jobs and facts to confirm (each quoted word for word).
//   /resumes/version/<id>  one version beside your original, row by row and grouped as the page is:
//                          Same, Reworded, Adds words (marked) or New claim, filterable, plus what this
//                          version leaves out and the whole page. Accept, reject, edit, undo; approve.
// Every value goes through esc(); no style attributes (CSP): sizes are SVG attributes.
import { esc, pageLayout as layout, plural } from './render.js';
import { paper, costNote } from './resumes-page.js';
import { runCard, RUN_JS, RUN_CSS } from './run-status.js';
import { aiCallText, aiMode } from '../resume/llm.js';
import { sharpenSection, sharpenJs, SHARPEN_CSS } from './sharpen-section.js';
import { docxPreview, DOCX_PREVIEW_CSS, DOCX_PREVIEW_JS } from './docx-preview.js';
import { buildDocx } from '../tune/build.js';

const KIND = { headline: 'Header line', summary: 'Summary', bullet: 'Bullet', skills: 'Skills line' };
// Same: word for word. Reworded: only your original's words. Adds words: built on your original, with
// words it doesn't say (marked: check each). New claim: nothing in your original behind it.
const LABEL = { same: ['Same words', 'vsame'], reworded: ['Your words, reworded', 'vrew'], adds: ['Adds words', 'vadd'], new: ['Not in your notes', 'vnew'] };
// After a rewrite, each line is compared with the line it replaced instead.
const CHANGE = { unchanged: ['Unchanged', 'vsame'], rewritten: ['Rewritten', 'vrew'], new: ['New line', 'vnew'] };

/** The checks in plain words: "fix" ones stop a plain Accept, "look" ones are worth a glance. */
export function plainChecks(errors = [], flags = []) {
  const fix = [], look = [], notTools = [];
  const say = (m) => {
    let x;
    if ((x = m.match(/^"(.+?)" claims more ownership than .*?\(at most "(.+?)"-level verbs\)/))) return [`"${x[1]}" may sound like more than you did. Your notes back verbs like "${x[2]}".`];
    if ((x = m.match(/^"?(.+?)"? is not in the cited facts$/))) return [`"${x[1]}" isn't in the notes this line is based on. Keep it only if it's true.`];
    if ((x = m.match(/^"?(.+?)"? is not in any confirmed fact$/))) return [`"${x[1]}" isn't in any note you confirmed.`];
    if ((x = m.match(/^"(.+?)" is not a tool: check/))) { notTools.push(x[1]); return null; }
    if ((x = m.match(/^"(.+?)" is not a tool any confirmed fact names/))) return [`"${x[1]}" isn't a tool any of your confirmed notes name.`];
    if ((x = m.match(/^starts with "(.+?)"/))) return [`Starts with "${x[1]}": make sure it doesn't claim more than you did.`];
    if ((x = m.match(/^"(.+?)" adds no information/))) return [`"${x[1]}" adds nothing; you could cut it.`];
    if (/^rests on three or more facts$/.test(m)) return null;
    if (/^rests on four or more facts$/.test(m)) return ['Combines four or more notes: it may be two tasks in one line.'];
    return [m.charAt(0).toUpperCase() + m.slice(1) + '.'];
  };
  for (const e of errors) { const s = say(e); if (s) fix.push(...s); }
  for (const f of flags) { const s = say(f); if (s) look.push(...s); }
  if (notTools.length) look.push(`Not tool names: ${notTools.join(', ')}. Fine on a skills line if true; Edit to drop them.`);
  return { fix, look };
}

/** One side of a word diff, with each run of changed words in a single tag. */
function runs(diff, skip, mark, tag) {
  const out = [];
  for (const x of diff) {
    if (x.op === skip) continue;
    const last = out[out.length - 1];
    if (last && last.on === (x.op === mark)) last.ws.push(x.w); else out.push({ on: x.op === mark, ws: [x.w] });
  }
  return out.map((g) => (g.on ? `<${tag}>${esc(g.ws.join(' '))}</${tag}>` : esc(g.ws.join(' ')))).join(' ');
}
const afterText = (r) => (r.diff ? runs(r.diff, 'del', 'add', 'ins') : words(r.words));
/** The replaced line with its removed words struck through. */
const beforeText = (r) => runs(r.diff, 'add', 'del', 'del');

const NONE = {
  headline: (src) => `Written from your job titles and the focus of your ${src}, not from one line.`,
  skills: () => 'Collected from the tools named across the notes you confirmed, not from one line.',
};
function leftSide(r, src) {
  if (r.change) {
    if (r.change === 'unchanged') return `<p class="vlh">Before the rewrite</p><p class="vnone">${ICON.ok}Same line as before.</p>`;
    if (r.before) return `<p class="vlh">Before the rewrite</p><p class="vbefore">${beforeText(r)}</p>`;
    const src2 = r.from.length ? `<p class="vlh vlh-r">Written from your ${src}</p><ul class="vsrc">${r.from.slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
    return `<p class="vlh">Before the rewrite</p><p class="vnone">${ICON.plus}New line: the earlier version had nothing like it.</p>${src2}`;
  }
  if (!r.from.length) return `<p class="vlh">From your ${src}</p><p class="vnone">${ICON.info}${esc(NONE[r.kind]?.(src) || `Nothing in your ${src} says this. Check it's true before you accept it.`)}</p>`;
  const items = r.from.map((t) => `<li>${esc(t)}</li>`);
  return `<p class="vlh">From your ${src} · ${plural(r.from.length, 'line')}</p><ul class="vsrc">${items.slice(0, 3).join('')}</ul>${items.length > 3 ? `<details class="vmoresrc"><summary>${items.length - 3} more</summary><ul class="vsrc">${items.slice(3).join('')}</ul></details>` : ''}`;
}
const ICON = {
  ok: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  no: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  edit: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  undo: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  info: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.5"/></svg>',
  plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  warn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/></svg>',
  arrow: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-5-5l5 5-5 5"/></svg>',
};
const words = (ws) => ws.map((x) => (x.added ? `<mark title="Not in your original">${esc(x.w)}</mark>` : esc(x.w))).join('');
const runLine = (run) => runCard(run, run && run.state !== 'running' ? costNote(run) : '');

/** A ring showing how much is decided (SVG attributes only). */
function ring(done, total) {
  const r = 26, c = 2 * Math.PI * r, part = total ? done / total : 0;
  return `<svg class="vring" width="60" height="60" viewBox="0 0 64 64" role="img" aria-label="${done} of ${total} decided"><circle cx="32" cy="32" r="${r}" class="vring-bg"/><circle cx="32" cy="32" r="${r}" class="vring-fg" stroke-dasharray="${(c * part).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/><text x="32" y="36" text-anchor="middle" class="vring-t">${total ? Math.round(part * 100) : 0}%</text></svg>`;
}

function originalDoc(orig) {
  if (!orig) return '<p class="vnote">No original yet. Upload it on the Résumés tab.</p>';
  if (orig.missing) return `<p class="vprob">The file ${esc(orig.file)} is missing; upload your résumé again.</p>`;
  return `<div class="vdoc">${orig.lines.map((o) => (o.heading ? `<h4>${esc(o.text)}</h4>` : `<p>${esc(o.text)}</p>`)).join('')}</div>`;
}

// ---------- What was read from your original ----------
export function renderOriginal({ status, nav, now, nonce, model }) {
  const { state, original, problem } = model;
  const roles = state?.roles || [], facts = state?.facts || [];
  const rolesTodo = roles.filter((r) => (r.status || 'proposed') === 'proposed');
  const factsTodo = facts.filter((f) => f.status === 'proposed');
  const total = roles.length + facts.length, todo = rolesTodo.length + factsTodo.length;
  const btn = (id, d, label, cls, icon) => `<button type="button" class="${cls}" data-fact="${esc(id)}" data-decision="${d}">${icon}${label}</button>`;
  const pill = (s) => `<span class="vpill ${esc(s)}">${esc(s === 'proposed' ? 'to confirm' : s)}</span>`;
  const decide = (id, s) => `<div class="vseg">${s !== 'confirmed' ? btn(id, 'confirmed', 'Confirm', 'vok', ICON.ok) : ''}${s !== 'rejected' ? btn(id, 'rejected', 'Reject', 'vno', ICON.no) : ''}</div>`;
  // Dates in month and year (what parsers and recruiters read), and dated sections that show growth inside one job.
  const month = (v) => (/^\d{4}-\d{2}$/.test(v || '') ? v : '');
  const noMonth = (r) => (r.start && !month(r.start)) || (r.end && !month(r.end)) || (!r.start && r.kind !== 'education');
  const secRow = (s, i) => `<div class="vsecrow"><input name="label" aria-label="Section ${i + 1} label" maxlength="80" placeholder="For example: SRE coverage alongside QA" value="${esc(s.label || '')}"><input type="month" name="start" aria-label="Section ${i + 1} start" value="${esc(month(s.start))}"><input type="month" name="end" aria-label="Section ${i + 1} end" value="${esc(month(s.end))}"><input type="hidden" name="id" value="${esc(s.id || '')}"></div>`;
  const roleEdit = (r) => `<details class="vjedit"${noMonth(r) ? ' open' : ''}><summary>${noMonth(r) ? 'Add the month to these dates' : 'Dates and sections'}</summary><form data-roleform="${esc(r.id)}" class="vjform">
<div class="vjdates"><label>Start<input type="month" name="start" value="${esc(month(r.start))}"${r.kind === 'education' ? '' : ' required'}></label><label>End (blank if current)<input type="month" name="end" value="${esc(month(r.end))}"></label></div>
${r.kind === 'education' ? '' : `<p class="vjhelp">Sections show growth inside this job, with their own dates (extra duties you took on). Only what really happened: never a promotion you didn't get.</p><div class="vsecs"><div class="vsecrow vsechead" aria-hidden="true"><span>Section</span><span>From</span><span>To</span></div>${[...(r.sections || []), {}].map(secRow).join('')}</div>`}
<button class="cb sm" type="submit" aria-label="Save the dates for ${esc(r.title)}">Save dates</button></form></details>`;
  const roleCard = (r) => { const s = r.status || 'proposed'; return `<li class="vjob ${esc(s)}"><div><p class="vjt">${pill(s)}<b>${esc(r.title)}</b></p><p class="vjm">${esc(r.employer)}${r.location ? ` · ${esc(r.location)}` : ''}</p><p class="vjd num">${esc(r.start || '?')} – ${esc(r.end || 'now')}${r.kind === 'education' ? ' · education' : ''}</p>${(r.sections || []).map((x) => `<p class="vjsec">${esc(x.label)}${x.start ? ` · ${esc(x.start)} – ${esc(x.end || 'now')}` : ''}</p>`).join('')}</div>${decide(`role:${r.id}`, s)}${roleEdit(r)}</li>`; };
  const factRow = (f) => `<li class="vfact ${esc(f.status)}"><div><p class="vft">${pill(f.status)}${esc(f.claim)}</p><blockquote>${esc(f.quote)}</blockquote>${f.problems.length ? `<p class="vprob">${esc(f.problems.join('; '))}</p>` : ''}</div>${decide(f.id, f.status)}</li>`;
  const grouped = (list) => { const g = new Map(); for (const f of list) { const k = f.where || 'Other'; if (!g.has(k)) g.set(k, []); g.get(k).push(f); } return [...g].map(([k, fs]) => `<p class="vgrp">${esc(k)}</p><ul class="vfacts">${fs.map(factRow).join('')}</ul>`).join(''); };
  const decided = facts.filter((x) => x.status !== 'proposed');
  // A finished read with nothing left to confirm has said all it had to: no stale banner.
  const doneRead = state?.run?.kind === 'propose' && state.run.state === 'done' && !rolesTodo.length && !factsTodo.length && (roles.length + facts.length > 0) && !/to decide/.test(state.run.message || '');
  const read = state ? `${doneRead ? '' : runLine(state.run)}
<div class="vbar"><div class="vbarl">${ring(total - todo, total)}<div><b>${todo ? `${plural(todo, 'item')} to confirm` : 'Everything read is decided'}</b><small>Versions are written only from what you confirm.</small></div></div>
<div class="vbtns">${factsTodo.length ? '<button type="button" class="cb" data-confirm-all>Confirm the facts whose quotes match word for word</button>' : ''}<button type="button" class="ob" data-run-start="propose">Read it again</button></div></div>
<h3 class="vh3">Jobs and schooling <small>${rolesTodo.length ? `${rolesTodo.length} to confirm: employer, title and dates go on the page as they are` : 'all decided'}</small></h3>
${roles.length ? `<ul class="vjobs">${roles.map(roleCard).join('')}</ul>` : '<p class="vnote">Nothing read yet. Press <b>Read it again</b>.</p>'}
<h3 class="vh3">Facts, each quoted from your résumé <small>${factsTodo.length ? `${factsTodo.length} to confirm` : 'all decided'}</small></h3>
${grouped(factsTodo)}${decided.length ? (factsTodo.length ? `<button type="button" class="ob sm vmore" data-toggle="v-decided" aria-expanded="false">Show ${plural(decided.length, 'decided fact')}</button><div id="v-decided" hidden>${grouped(decided)}</div>` : grouped(decided)) : ''}` : `<p class="vprob">${esc(problem || 'The résumé bank could not be read.')}</p>`;
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board vers">
<p class="crumbs"><a href="/resumes">Résumés</a> / <span>What we read</span></p>
<div class="vhero"><div><h1>What we read</h1><p class="sub">Your résumé on the left; what Clearlist read from it on the right. Confirm what's right.</p></div></div>
<div class="vsplit"><section class="vpane" aria-labelledby="v-o"><h2 id="v-o" class="cardh">Your original${original?.file ? ` · ${esc(original.file)}` : ''}</h2>${originalDoc(original)}</section>
<section class="card" aria-labelledby="v-r"><h2 id="v-r" class="cardh">What we read</h2>${read}</section></div></div>`;
  return layout({ title: 'What we read', active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS });
}

// ---------- One version beside your original ----------
function row(r, src) {
  const [label0, cls] = r.change ? CHANGE[r.change] : LABEL[r.label];
  const label = r.label === 'new' && !r.change ? `Not in your ${src}` : label0;
  const chk = plainChecks(r.errors, r.flags);
  const todo = r.status === 'proposed' || Boolean(r.stale);
  const state = r.stale ? 'needs a new look' : r.status === 'approved' ? 'accepted' : r.status === 'rejected' ? 'rejected' : 'to decide';
  const acts = todo || r.status === 'rejected'
    ? `<div class="vseg"><button type="button" class="vok" data-line="${esc(r.id)}" data-decision="approved"${r.errors.length ? ' data-force' : ''}>${ICON.ok}${r.errors.length ? 'Accept anyway' : 'Accept'}</button>${r.status !== 'rejected' ? `<button type="button" class="vno" data-line="${esc(r.id)}" data-decision="rejected">${ICON.no}Reject</button>` : ''}<button type="button" data-reword="${esc(r.id)}">${ICON.edit}Edit</button></div>${r.status === 'rejected' ? `<button type="button" class="vlink" data-line="${esc(r.id)}" data-decision="proposed">${ICON.undo}Undo</button>` : ''}`
    : `<div class="vseg"><button type="button" data-reword="${esc(r.id)}">${ICON.edit}Edit</button><button type="button" class="vno" data-line="${esc(r.id)}" data-decision="rejected">${ICON.no}Reject</button></div><button type="button" class="vlink" data-line="${esc(r.id)}" data-decision="proposed">${ICON.undo}Undo</button>`;
  return `<li class="vrow ${esc(r.status)}${todo ? ' todo' : ''} l-${esc(r.change || r.label)}" id="row-${esc(r.id)}" data-line-id="${esc(r.id)}" data-label="${esc(r.change || r.label)}"${r.label === 'same' ? ' data-same' : ''}${todo ? ' data-todo' : ''}${r.errors.length ? ' data-errors' : ''}>
<div class="vl">${leftSide(r, src)}</div>
<span class="varrow" aria-hidden="true">${ICON.arrow}</span>
<div class="vr"><p class="vk"><span class="vtag ${cls}">${label}</span><span class="vstate">${esc(state)}</span><span class="vkind">${esc(KIND[r.kind] || r.kind)}${r.facts > 1 ? ` · from ${r.facts} notes` : ''}</span></p>
${r.change === 'rewritten' ? '<p class="vlh vlh-r">After</p>' : ''}<p class="vtext">${afterText(r)}</p>${r.diff && r.words.some((x) => x.added) ? `<p class="vunsup">Not in your ${src}: ${esc([...new Set(r.words.filter((x) => x.added).map((x) => x.w.trim().replace(/[.,;:]+$/, '')))].join(', '))}</p>` : ''}
${chk.fix.length ? `<div class="vcheck fix"><p>${ICON.warn}Check before accepting</p><ul>${chk.fix.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}${chk.look.length || r.stale ? `<div class="vcheck look"><p>${ICON.info}Worth a look</p><ul>${[...chk.look, ...(r.stale ? [r.stale] : [])].map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
<form class="vedit" data-rewordform="${esc(r.id)}" hidden><label for="rw-${esc(r.id)}">Your wording</label><textarea id="rw-${esc(r.id)}" name="text" rows="2" maxlength="400">${esc(r.words.map((x) => x.w).join(''))}</textarea><div class="vbtns"><button class="cb sm" type="submit">Save my wording</button><button class="ob sm" type="button" data-reword="${esc(r.id)}">Cancel</button></div></form>
<div class="vacts">${acts}</div></div></li>`;
}

/** How much of one page this version fills, as a bar (SVG attributes only) and in words. */
function fill(t) {
  const w = t.words || 0, p = t.page || { min: 320, target: 380, max: 430 };
  const L = t.pageLines || 55;
  const pct = t.lines != null ? Math.min(100, Math.round((100 * t.lines) / L)) : Math.min(100, Math.round((100 * w) / p.target));
  const long = t.lines != null ? t.lines > L : w > p.max;
  const short = !long && (t.lines != null ? t.lines < L * 0.75 : w < p.min);
  const say = short ? (pct < 40 ? 'Under half a page' : pct < 75 ? 'About half to three quarters of a page' : 'Almost a full page') : long ? 'Over one page' : 'A full page';
  return `<div class="vfill${short || long ? ' warn' : ''}"><div><b>${say}</b><small class="num">about ${w} words${t.lines != null ? ` · about ${t.lines} of ${L} printed lines` : ''}</small></div><svg class="vfillbar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="${pct}% of a page"><rect width="100" height="8" rx="4" class="vfb-bg"/><rect width="${pct}" height="8" rx="4" class="vfb-fg"/></svg>${short || long ? `<button type="button" class="cb sm" data-rewrite="${esc(t.id)}">${long ? 'Rewrite to fit one page' : 'Rewrite to fill the page'} (${aiMode() === 'api' ? 'AI, up to $2.50' : 'résumé agent, on your plan'})</button>` : `<button type="button" class="ob sm" data-rewrite="${esc(t.id)}">Rewrite this version</button>`}</div>`;
}

const GROUP = (r) => (r.kind === 'headline' ? 'Header' : r.kind === 'summary' ? 'Summary' : r.kind === 'skills' ? 'Skills' : r.where || 'Experience');

/** The reviewer's grade of the writing, criterion by criterion, with the page lines behind each score. */
function writingGrade(t, rv) {
  const btn = (label) => `<button type="button" class="${rv ? 'ob' : 'cb'} sm" data-review="${esc(t.id)}">${label}</button>`;
  const src = '<p class="vnote">A separate reviewer agent grades; it never edits the page. Layout is checked elsewhere. The rubric is merged from these published career-center rubrics:</p><ul class="vsrcs"><li><a href="https://web.tusculum.edu/about/wp-content/uploads/2021/03/SLO3-Employment-Readiness-Resume-CV-Assignment-Rubric.pdf" target="_blank" rel="noopener noreferrer">Tusculum University</a></li><li><a href="https://www.unomaha.edu/career-services/career-resources/resume-rubric-nace-202389.pdf" target="_blank" rel="noopener noreferrer">NACE, via University of Nebraska Omaha</a></li><li><a href="https://www.wpi.edu/sites/default/files/inline-image/Offices/Career-Development-Center/Resume%20Rubric%2011_20_18.pdf" target="_blank" rel="noopener noreferrer">WPI Career Development Center</a></li></ul>';
  if (!rv) return `<section class="vgroup vwrite" id="writing" aria-labelledby="v-write"><h2 id="v-write" class="vgh">Writing grade</h2><p class="vnote">Not graded yet. The reviewer scores the language and content on 9 career-center criteria and quotes the lines behind each score.</p><div class="vbtns">${btn(`Grade the writing (${aiMode() === 'api' ? 'AI, up to $2.50' : 'reviewer agent, on your plan'})`)}</div>${src}</section>`;
  const dots = (n) => `<span class="vdots" role="img" aria-label="${n == null ? 'not graded' : `${n} of 4`}">${[1, 2, 3, 4].map((i) => `<i class="${n != null && i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
  const rows = rv.criteria.map((c) => `<li class="vcrit vs${c.score || 0}"><div class="vcrith"><b>${esc(c.name)}</b>${dots(c.score)}</div><p>${esc(c.reason)}</p>${c.evidence.length ? `<ul class="vquotes">${c.evidence.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}${c.fix ? `<p class="vfix"><b>To raise it:</b> ${esc(c.fix)}</p>` : ''}</li>`).join('');
  return `<section class="vgroup vwrite" id="writing" aria-labelledby="v-write"><h2 id="v-write" class="vgh">Writing grade</h2>
<div class="vwtop"><div class="vpscore"><b class="num">${rv.total}<small>/${rv.max}</small></b><small>career-center rubric, graded <time data-run-time datetime="${esc(rv.at)}">${esc(rv.at.slice(0, 10))}</time></small></div><div><p>${esc(rv.overall)}</p>${rv.stale ? '<p class="vflag">The page, its titles or your education changed since this grade. Grade it again to see where it stands now.</p>' : ''}${rv.drafts ? `<p class="vnote">It graded the page with ${plural(rv.drafts, 'line')} you hadn't accepted yet.</p>` : ''}${rv.dropped ? `<p class="vnote">${plural(rv.dropped, 'quote')} the reviewer gave were not on the page and were left out.</p>` : ''}<p class="vnote">A 4 on Results needs real numbers. Don't add any you can't back up: a true 3 is better than a padded 4.</p><div class="vbtns">${btn('Grade again')}</div></div></div>
<ol class="vcrits">${rows}</ol>${src}</section>`;
}

/** How this version does against the real open postings the matcher gives it (server/resume/grade.js). */
function postingsGrade(g, all, roles = [], trackId = '') {
  if (!all) return `<section class="vgroup vpost" id="postings" aria-labelledby="v-post"><h2 id="v-post" class="vgh">Against real job postings</h2><p class="vnote">Checking this version against the open postings in your job list. Refresh in a few seconds to see it.</p></section>`;
  if (!g || !g.postings) return `<section class="vgroup vpost" id="postings" aria-labelledby="v-post"><h2 id="v-post" class="vgh">Against real job postings</h2><p class="vnote">None of the ${all.graded} open entry and mid-level postings in your job list matched this version best, so there is nothing to grade it on yet.</p></section>`;
  const chips = (xs) => xs.map((x) => `<li><span>${esc(x.term)}</span><b class="num">${x.postings}</b></li>`).join('');
  if (g.coverage == null) return `<section class="vgroup vpost" id="postings" aria-labelledby="v-post"><h2 id="v-post" class="vgh">Against real job postings</h2><p class="vnote">The ${plural(g.postings, 'posting')} this version matches best state no required skills Clearlist can read, so there is no coverage to show.</p></section>`;
  const w = Math.max(0, Math.min(100, g.coverage || 0));
  return `<section class="vgroup vpost" id="postings" aria-labelledby="v-post"><h2 id="v-post" class="vgh">Against real job postings</h2>
<div class="vpgrid"><div class="vpscore"><b class="num">${g.coverage}%</b><small>of the required skills in ${plural(g.postings, 'posting')} this version matches best are shown on it${g.have != null && g.have > g.coverage ? ` (you have ${g.have}%: the rest are left off this page)` : ''}</small><svg class="vfillbar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="${w}% covered"><rect width="100" height="8" rx="4" class="vfb-bg"/><rect width="${w}" height="8" rx="4" class="vfb-fg"/></svg></div>
<div><p class="vplab">Skills they require that your confirmed notes don't have <small>(postings asking)</small></p>${g.gaps.length ? `<ul class="vpchips gap">${g.gaps.map((x) => `<li><button type="button" class="vgapbtn" data-skill="${esc(x.term)}" aria-expanded="false" aria-controls="v-skillform"><span>${esc(x.term)}</span><b class="num">${x.postings}</b><em>I've used this</em></button></li>`).join('')}</ul>
<form class="vskill" id="v-skillform" data-skillform hidden><p class="vplab">What did you do with <span data-skillname></span>? <small>In your own words, as you'd say it in an interview. It becomes a fact the writer can use.</small></p>
<label for="v-skilltext" class="vsr">What you did</label><textarea id="v-skilltext" name="text" rows="2" maxlength="300" required placeholder="For example: Wrote small scripts with it to restart services and search logs on test servers"></textarea>
<p class="vstarters"><span>Start with:</span><button type="button" data-starter="Used % to ">Used <span data-skillname></span> to…</button><button type="button" data-starter="Set up % to ">Set up <span data-skillname></span> to…</button><button type="button" data-starter="Wrote % scripts to ">Wrote <span data-skillname></span> scripts to…</button></p>
<div class="vskillrow"><label>Where<select name="roleId" required>${roles.length ? '' : '<option value="">Confirm a job or school on What we read first</option>'}${roles.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}, ${esc(r.employer)}</option>`).join('')}</select></label><label>How often<select name="often" required><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="occasionally" selected>Occasionally</option><option value="a few times">A few times</option></select></label></div>
<div class="vbtns"><button class="cb sm" type="submit">Add it as a fact</button><button class="ob sm" type="button" data-skillcancel>Cancel</button></div><p class="vnote">Only add what you've really done: an interviewer may ask about it.</p></form>` : '<p class="vnote">None: you have every required skill these postings name.</p>'}</div>
${g.leftOut.length ? `<div><p class="vplab">Skills you have that this version leaves out <small>(postings asking)</small></p><ul class="vpchips out">${g.leftOut.map((x) => `<li><button type="button" class="vgapbtn" data-show-skill="${esc(x.term)}" data-track="${esc(trackId)}"><span>${esc(x.term)}</span><b class="num">${x.postings}</b><em>Add to Skills line</em></button></li>`).join('')}</ul><p class="vnote">Your confirmed facts back these. Adding one puts it on this version's Skills line as a new line to approve: no AI run.</p></div>` : ''}
<div><p class="vplab">The postings it was graded on, by title</p><ul class="vpchips">${chips(g.titles)}</ul></div></div>
<p class="vnote">Graded against ${all.graded} open entry and mid-level postings in your job list (${all.skippedSenior} senior, lead and manager postings left out). This shows what employers ask for; it doesn't predict callbacks.</p></section>`;
}

export function renderVersion({ status, nav, now, nonce, model }) {
  const { cmp, run } = model;
  const t = cmp.track;
  const todo = cmp.rows.filter((r) => r.status === 'proposed' || r.stale).length;
  const counts = { same: 0, reworded: 0, adds: 0, new: 0, unchanged: 0, rewritten: 0 };
  for (const r of cmp.rows) { counts[r.label]++; if (r.change) counts[r.change === 'new' ? 'fresh' : r.change] = (counts[r.change === 'new' ? 'fresh' : r.change] || 0) + 1; }
  const src = cmp.original?.notes ? 'notes' : 'original';
  const removed = cmp.removed || [];
  const approve = t.ok ? '<span class="vdone">Approved: used for jobs</span>'
    : t.todo.length ? `<button type="button" class="cb" disabled aria-describedby="v-why">Approve this version</button><span class="vwhy" id="v-why">${esc(t.todo[0])}${t.todo.length > 1 ? ` (+${t.todo.length - 1} more)` : ''}</span>`
      : `<button type="button" class="cb" data-page="${esc(t.id)}">Approve this version</button>`;
  const groups = [];
  for (const r of cmp.rows) { const g = GROUP(r); if (!groups.length || groups[groups.length - 1][0] !== g) groups.push([g, []]); groups[groups.length - 1][1].push(r); }
  const chip = (key, label, n, cls = '') => `<button type="button" class="vchip ${cls}" data-filter="${key}" aria-pressed="${key === 'all'}">${label}<span class="num">${n}</span></button>`;
  const execPreview = t.model?.projectGroups?.length ? docxPreview(buildDocx(t.model), { scope: 'dpv' }) : null;
  const body = `<style nonce="${nonce}">${CSS}${execPreview ? `${DOCX_PREVIEW_CSS}${execPreview.css}` : ''}</style><div class="board vers" data-track="${esc(t.id)}">
<p class="crumbs"><a href="/resumes">Résumés</a> / <span>${esc(t.name)}</span></p>
<div class="vhero"><div><h1>${esc(t.name)} <span class="vpill ${t.ok ? 'confirmed' : 'proposed'}">${t.ok ? 'Final' : 'In review'}</span></h1>
<p class="vchips">${t.targets.map((x) => `<span>${esc(x)}</span>`).join('') || '<span>No titles yet</span>'}</p>${fill(t)}</div>
<div class="vprogress">${ring(cmp.rows.length - todo, cmp.rows.length)}<div><b><span data-left>${todo}</span> to decide</b><small>of ${plural(cmp.rows.length, 'line')}</small></div><div class="vapprove">${approve}</div></div></div>
${runLine(run)}${!cmp.original ? '<p class="vprob vbanner">Upload your original résumé on the Résumés tab to see this version beside it. Until then the left side is empty.</p>'
    : cmp.original.notes && !cmp.rewritten ? `<p class="vinfo">Compared with the notes your facts were read from (${esc(cmp.original.file)}). Upload your résumé on the Résumés tab to compare with it instead.</p>` : ''}
${cmp.rewritten ? `<div class="vsum"><b>What this rewrite changed</b><span><i class="d-rew"></i>${plural(counts.rewritten || 0, 'line')} reworded</span><span><i class="d-new"></i>${plural(counts.fresh || 0, 'new line')}</span><span><i class="d-same"></i>${plural(counts.unchanged || 0, 'line')} unchanged</span>${removed.length ? `<a href="#v-removed"><i class="d-out"></i>${plural(removed.length, 'line')} taken out</a>` : ''}</div>` : ''}
<div class="vtools"><div class="vfilters" role="group" aria-label="Show">${chip('all', 'All', cmp.rows.length)}${chip('todo', 'To decide', todo, 'c-todo')}${cmp.rewritten ? `${chip('rewritten', 'Rewritten', counts.rewritten || 0, 'c-rew')}${chip('new', 'New line', counts.fresh || 0, 'c-new')}${chip('unchanged', 'Unchanged', counts.unchanged || 0, 'c-same')}` : `${chip('same', 'Same words', counts.same, 'c-same')}${chip('reworded', 'Reworded', counts.reworded, 'c-rew')}${chip('adds', 'Adds words', counts.adds, 'c-add')}${chip('new', `Not in your ${src}`, counts.new, 'c-new')}`}</div>
<div class="vbtns"><a class="ob sm" href="/resumes/preview/${esc(encodeURIComponent(t.id))}">Page preview</a><button type="button" class="ob sm" data-next>Next to decide <kbd>n</kbd></button><button type="button" class="ob sm" data-safe>Accept all “Same words”</button></div></div>
<p class="vlegend">${cmp.rewritten ? `<span><del>struck</del> taken out</span><span><ins>green</ins> added in the rewrite</span><span><mark>highlighted</mark> (new lines) not in your ${src}: check it is true</span>` : `<span><mark>highlighted</mark> words aren't in the ${src} beside it: check each is true</span>`}<span class="vlg-fix">${ICON.warn}Check before accepting</span><span class="vlg-look">${ICON.info}Worth a look</span></p>
${groups.map(([g, rs]) => `<section class="vgroup" aria-label="${esc(g)}"><h2 class="vgh">${esc(g)}</h2><ol class="vrows" data-rows>${rs.map((r) => row(r, src)).join('')}</ol></section>`).join('')}
${removed.length ? `<section class="vgroup vleftg" aria-labelledby="v-removed"><h2 id="v-removed" class="vgh">Taken out in the rewrite · ${removed.length}</h2><p class="vnote">These lines were in the version before the rewrite and nothing in the new one replaces them.</p><ul class="vleft">${removed.map((o) => `<li><p>${esc(o.text)}</p><span>${esc(KIND[o.kind] || o.kind)}</span></li>`).join('')}</ul></section>` : ''}
<p class="vkeys"><kbd>j</kbd> <kbd>k</kbd> move · <kbd>a</kbd> accept · <kbd>r</kbd> reject · <kbd>e</kbd> edit · <kbd>u</kbd> undo · <kbd>n</kbd> next to decide</p>
${cmp.left.length ? `<section class="vgroup vleftg" aria-labelledby="v-left"><h2 id="v-left" class="vgh">Left out of this version · ${cmp.left.length}</h2><ul class="vleft">${cmp.left.map((o) => `<li><p>${esc(o.text)}</p><span>${esc(o.section)}</span></li>`).join('')}</ul></section>` : ''}
${writingGrade(t, model.review)}
${sharpenSection(t, model.sharpen || null, model.review || null)}
${postingsGrade(model.grade?.tracks?.[t.id], model.grade, model.roles || [], t.id)}
${t.model ? (execPreview
  ? `<section class="vgroup dp-print-keep" aria-labelledby="v-page" data-dp-root><div class="vpagehead"><h2 id="v-page" class="vgh">The whole page (8.5" × 11" .docx preview)</h2><div class="vbtns"><span class="dp-meter" data-dp-meter>Measuring page…</span><button type="button" class="ob sm" data-dp-guides aria-pressed="false">Margin guides</button><a class="ob sm" href="/resumes/preview/${esc(encodeURIComponent(t.id))}">Full-screen preview</a></div></div>${execPreview.html}</section>`
  : `<section class="vgroup" aria-labelledby="v-page"><h2 id="v-page" class="vgh">The whole page</h2><div class="vsheet">${paper(t.model)}</div></section>`) : ''}</div>`;
  return layout({ title: t.name, active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: JS + sharpenJs() + (execPreview ? DOCX_PREVIEW_JS : '') });
}

const JS = `const root = document.querySelector('.vers');
const done = (msg) => { store.set('clearlist.toast', { msg }); location.reload(); };
async function send(url, body, msg, btn) {
  if (btn) btn.disabled = true;
  try { const r = await post(url, body); done(typeof msg === 'function' ? msg(r) : msg); }
  catch (err) { toast('Not saved: ' + err.message); if (btn) btn.disabled = false; }
}
const rows = [...root.querySelectorAll('.vrow')];
let at = Math.max(0, rows.findIndex((r) => r.hasAttribute('data-todo')));
const shown = (r) => !r.hidden && !r.closest('.vgroup[hidden]');
function mark(i, scroll) {
  if (!rows.length) return;
  at = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach((r, k) => r.classList.toggle('cur', k === at));
  if (scroll) rows[at].scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
mark(at, false);
function step(d) { for (let i = at + d; i >= 0 && i < rows.length; i += d) if (shown(rows[i])) return mark(i, true); }
function nextTodo() { for (let k = 1; k <= rows.length; k++) { const i = (at + k) % rows.length; if (rows[i].hasAttribute('data-todo') && shown(rows[i])) return mark(i, true); } toast('Nothing left to decide'); }
// Filter chips: show one kind of change (or the ones still to decide); the choice survives a reload.
function filter(key) {
  for (const c of root.querySelectorAll('[data-filter]')) c.setAttribute('aria-pressed', String(c.dataset.filter === key));
  for (const r of rows) r.hidden = !(key === 'all' || (key === 'todo' ? r.hasAttribute('data-todo') : r.dataset.label === key));
  for (const g of root.querySelectorAll('.vgroup')) { const rs = g.querySelectorAll('.vrow'); if (rs.length) g.hidden = ![...rs].some((r) => !r.hidden); }
  store.set('clearlist.vfilter', key);
}
const savedFilter = store.get('clearlist.vfilter');
if (savedFilter && root.querySelector('[data-filter="' + savedFilter + '"]')) filter(savedFilter);
// A line decision is saved, then the page is drawn again from the server (the version's checks,
// what's left out and the approve button all depend on it); you come back to the same line.
async function decide(btn) {
  const row = btn.closest('.vrow');
  if (btn.hasAttribute('data-force') && !confirm('This line has problems listed under it. Accept it as written anyway?')) return;
  row.querySelectorAll('.vacts button').forEach((b) => { b.disabled = true; });
  row.classList.add('busy');
  try { await post('/api/resume/line', { id: btn.dataset.line, decision: btn.dataset.decision, force: btn.hasAttribute('data-force') }); }
  catch (err) { toast('Not saved: ' + err.message); row.classList.remove('busy'); row.querySelectorAll('.vacts button').forEach((b) => { b.disabled = false; }); return; }
  store.set('clearlist.vrow', row.dataset.lineId);
  store.set('clearlist.vnext', btn.dataset.decision !== 'proposed');
  const f = root.querySelector('[data-filter][aria-pressed="true"]');
  store.set('clearlist.vfilter', f ? f.dataset.filter : 'all');
  location.reload();
}
const back = store.get('clearlist.vrow'), advance = store.get('clearlist.vnext');
if (back) { const i = rows.findIndex((r) => r.dataset.lineId === back); if (i >= 0) { mark(i, true); if (advance) nextTodo(); } }
root.addEventListener('click', async (e) => {
  const tg = e.target.closest('button[data-toggle]');
  if (tg) { const el = document.getElementById(tg.dataset.toggle); el.hidden = !el.hidden; tg.setAttribute('aria-expanded', String(!el.hidden)); tg.textContent = tg.textContent.replace(/^(Show|Hide)/, el.hidden ? 'Show' : 'Hide'); return; }
  const fl = e.target.closest('button[data-filter]'); if (fl) return filter(fl.dataset.filter);
  const l = e.target.closest('button[data-line]'); if (l) return decide(l);
  const r = e.target.closest('button[data-reword]');
  if (r) { const f = root.querySelector('form[data-rewordform="' + r.dataset.reword + '"]'); f.hidden = !f.hidden; if (!f.hidden) f.querySelector('textarea').focus(); return; }
  if (e.target.closest('button[data-next]')) return nextTodo();
  const sf = e.target.closest('button[data-safe]');
  if (sf) {
    const same = rows.filter((x) => x.hasAttribute('data-todo') && x.hasAttribute('data-same') && !x.hasAttribute('data-errors'));
    if (!same.length) return toast('No undecided Same lines');
    sf.disabled = true;
    let n = 0;
    try { for (const x of same) { await post('/api/resume/line', { id: x.dataset.lineId, decision: 'approved' }); n++; } }
    catch (err) { return done('Accepted ' + n + ' of ' + same.length + '; stopped at one that needs a look: ' + err.message); }
    return done('Accepted ' + n + ' line(s) that match your original word for word');
  }
  const ss = e.target.closest('button[data-show-skill]'); if (ss) return send('/api/resume/show-skill', { track: ss.dataset.track, term: ss.dataset.showSkill }, 'Added to the Skills line: approve the new line to put it on the page', ss);
  const p = e.target.closest('button[data-page]'); if (p) return send('/api/resume/page', { track: p.dataset.page }, 'Approved: this version is used for jobs now', p);
  const fb = e.target.closest('button[data-fact]'); if (fb) return send('/api/resume/fact', { id: fb.dataset.fact, decision: fb.dataset.decision }, fb.dataset.decision === 'confirmed' ? 'Confirmed' : 'Rejected', fb);
  const ca = e.target.closest('button[data-confirm-all]');
  if (ca) return send('/api/resume/confirm-all', {}, (o) => 'Confirmed ' + o.facts + ' fact(s)' + (o.left.length ? '; ' + o.left.length + ' need a look' : '') + '. Confirm each job yourself.', ca);
  const sk = e.target.closest('button[data-skill]');
  if (sk) { const f = root.querySelector('[data-skillform]'); const open = f.hidden || f.dataset.term !== sk.dataset.skill; f.hidden = !open; f.dataset.term = sk.dataset.skill; f.querySelectorAll('[data-skillname]').forEach((n) => { n.textContent = sk.dataset.skill; }); root.querySelectorAll('button[data-skill]').forEach((b) => b.setAttribute('aria-expanded', String(open && b === sk))); if (open) f.querySelector('textarea').focus(); return; }
  const st = e.target.closest('button[data-starter]');
  if (st) { const f = root.querySelector('[data-skillform]'); const ta = f.querySelector('textarea'); ta.value = st.dataset.starter.replace('%', f.dataset.term || ''); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); return; }
  if (e.target.closest('[data-skillcancel]')) { const f = root.querySelector('[data-skillform]'); f.hidden = true; root.querySelectorAll('button[data-skill]').forEach((b) => b.setAttribute('aria-expanded', 'false')); return; }
  const rv = e.target.closest('button[data-review]');
  if (rv) { if (!confirm('This runs ${aiCallText()} to grade the writing. It changes nothing on the page. Go ahead?')) return; return send('/api/resume/run', { kind: 'review', track: rv.dataset.review }, 'Grading it now. This page updates when it is ready.', rv); }
  const rw = e.target.closest('button[data-rewrite]');
  if (rw) { if (!confirm('This runs ${aiCallText()} to rewrite this version with the résumé writer. Lines you approved are reused where they fit; you go through the rest here. Go ahead?')) return; return send('/api/resume/run', { kind: 'version', replace: rw.dataset.rewrite }, 'Rewriting it now. This page updates when it is ready.', rw); }
  const s = e.target.closest('button[data-run-start]');
  if (s) { if (!confirm('This runs ${aiCallText()}. Go ahead?')) return; return send('/api/resume/run', { kind: s.dataset.runStart }, 'Started. This page updates when it finishes.', s); }
});
document.addEventListener('keydown', (e) => {
  if (!rows.length || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
  const pick = (sel) => rows[at].querySelector(sel);
  if (e.key === 'j') { e.preventDefault(); step(1); }
  else if (e.key === 'k') { e.preventDefault(); step(-1); }
  else if (e.key === 'n') { e.preventDefault(); nextTodo(); }
  else if (e.key === 'a' && pick('button[data-decision="approved"]')) pick('button[data-decision="approved"]').click();
  else if (e.key === 'r' && pick('button[data-decision="rejected"]')) pick('button[data-decision="rejected"]').click();
  else if (e.key === 'u' && pick('button[data-decision="proposed"]')) pick('button[data-decision="proposed"]').click();
  else if (e.key === 'e' && pick('button[data-reword]')) { e.preventDefault(); pick('button[data-reword]').click(); }
});
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.matches('form[data-skillform]')) { e.preventDefault(); return send('/api/resume/skill', { term: f.dataset.term, text: f.elements.text.value, roleId: f.elements.roleId.value, often: f.elements.often.value }, (r) => r.existed ? r.tool + ' is already in your confirmed notes. Rewrite this version to use it.' : 'Added ' + r.tool + ' to your confirmed notes. The gap list updates in a moment; rewrite this version to use it.', f.querySelector('button[type=submit]')); }
  if (f.matches('form[data-roleform]')) {
    e.preventDefault();
    const sections = [...f.querySelectorAll('.vsecrow')].map((row) => ({ id: row.querySelector('[name=id]').value || undefined, label: row.querySelector('[name=label]').value, start: row.querySelector('[name=start]').value || null, end: row.querySelector('[name=end]').value || null })).filter((s) => s.id || s.label.trim());
    return send('/api/resume/role', { id: f.dataset.roleform, start: f.querySelector('.vjdates [name=start]').value || null, end: f.querySelector('.vjdates [name=end]').value || null, ...(f.querySelector('.vsecs') ? { sections } : {}) }, 'Dates saved', f.querySelector('button[type=submit]'));
  }
  if (f.matches('form[data-rewordform]')) { e.preventDefault(); store.set('clearlist.vrow', f.dataset.rewordform); return send('/api/resume/reword', { id: f.dataset.rewordform, text: f.text.value }, 'Saved your wording: accept it when you are happy', f.querySelector('button[type=submit]')); }
});
${RUN_JS}`;

const CSS = `${RUN_CSS}${SHARPEN_CSS}
.vers { --ink:#101114; --muted:#5A5F6B; --line:#E6E8ED; --soft:#F6F7F9; --ok:#0B5A3C; --okbg:#E6F6EE; --warn:#6B4500; --warnbg:#F5EAD3; --bad:#8A2B1D; --badbg:#FDE4E1; --blue:#1F3F8C; --bluebg:#E3ECFB; --shadow:0 1px 2px rgba(16,17,20,.04), 0 10px 28px -16px rgba(16,17,20,.18); }
.vers [hidden] { display:none !important; }
.vers .crumbs { font-size:13px; color:var(--muted); margin:0 0 8px; padding:0; } .vers .crumbs a { color:var(--ink); }
.vers .vhero { display:flex; justify-content:space-between; align-items:flex-end; gap:16px 24px; flex-wrap:wrap; }
.vers .vhero h1 { margin:0; display:flex; align-items:center; gap:12px; flex-wrap:wrap; text-wrap:balance; } .vers .vhero .sub { margin:8px 0 0; text-wrap:pretty; }
.vers .vchips { margin:8px 0 0; display:flex; gap:6px; flex-wrap:wrap; } .vers .vchips span { font:500 12.5px var(--sans); color:#393D47; background:#FFFFFF; border:1px solid var(--line); border-radius:999px; padding:3px 10px; }
.vers .vprogress { display:flex; align-items:center; gap:12px; flex-wrap:wrap; background:#FFFFFF; border:1px solid var(--line); border-radius:20px; padding:10px 16px 10px 10px; box-shadow:var(--shadow); }
.vers .vprogress b, .vers .vbarl b { display:block; font:700 16px var(--sans); color:var(--ink); font-variant-numeric:tabular-nums; } .vers .vprogress small, .vers .vbarl small { display:block; font-size:12.5px; color:var(--muted); }
.vers .vapprove { display:grid; gap:4px; justify-items:start; } .vers .vwhy { font-size:12px; color:var(--muted); max-width:260px; text-wrap:pretty; } .vers .vdone { font:600 14px var(--sans); color:var(--ok); }
.vers .vfill { margin-top:12px; display:grid; grid-template-columns:auto minmax(120px, 220px) auto; align-items:center; gap:8px 14px; } .vers .vfill b { display:block; font:700 14px var(--sans); color:var(--ink); } .vers .vfill small { display:block; font-size:12.5px; color:var(--muted); }
.vers .vfillbar { width:100%; height:8px; } .vers .vfb-bg { fill:#EEF0F3; } .vers .vfb-fg { fill:var(--ok); } .vers .vfill.warn .vfb-fg { fill:#C98A1B; } .vers .vfill.warn b { color:var(--warn); }
@media (max-width:700px) { .vers .vfill { grid-template-columns:minmax(0,1fr); } }
.vers .vring { flex:none; } .vers .vring-bg { fill:none; stroke:#EEF0F3; stroke-width:6; } .vers .vring-fg { fill:none; stroke:var(--ok); stroke-width:6; stroke-linecap:round; } .vers .vring-t { font:700 11px var(--sans); fill:var(--ink); font-variant-numeric:tabular-nums; }
.vers .vpill { display:inline-block; font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:999px; padding:3px 9px; vertical-align:middle; background:#EEF0F3; color:#393D47; }
.vers .vpill.confirmed, .vers .vpill.approved { background:var(--okbg); color:var(--ok); } .vers .vpill.proposed { background:var(--warnbg); color:var(--warn); } .vers .vpill.rejected { background:var(--badbg); color:var(--bad); }
.vers .vwtop { display:grid; grid-template-columns:minmax(140px, 200px) minmax(0,1fr); gap:16px 24px; align-items:start; } .vers .vwtop p { margin:0 0 8px; text-wrap:pretty; } @media (max-width:700px) { .vers .vwtop { grid-template-columns:minmax(0,1fr); } }
.vers .vpscore > b small { font-size:16px; color:var(--muted); font-weight:600; }
.vers .vcrits { margin:16px 0 0; padding:0; list-style:none; display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:10px; } @media (max-width:800px) { .vers .vcrits { grid-template-columns:minmax(0,1fr); } } .vers .vcrits > li { width:auto; max-width:none; margin:0; }
.vers .vcrit { padding:12px 14px; border:1px solid var(--line); border-radius:14px; background:#FFFFFF; display:grid; gap:6px; align-content:start; font-size:13.5px; } .vers .vcrit p { margin:0; text-wrap:pretty; }
.vers .vcrith { display:flex; justify-content:space-between; gap:10px; align-items:center; } .vers .vcrith b { font-size:14px; }
.vers .vdots { display:inline-flex; gap:3px; flex:none; } .vers .vdots i { width:10px; height:10px; border-radius:3px; background:#E3E6EB; } .vers .vs4 .vdots i.on, .vers .vs3 .vdots i.on { background:#1FA873; } .vers .vs2 .vdots i.on { background:#C98A1B; } .vers .vs1 .vdots i.on { background:#B42318; }
.vers .vquotes { margin:0; padding:0 0 0 10px; border-left:2px solid var(--line); list-style:none; display:grid; gap:3px; color:#393D47; font-size:13px; } .vers .vquotes li::before { content:'\u201C'; } .vers .vquotes li::after { content:'\u201D'; }
.vers .vsrcs { margin:6px 0 0; padding-left:18px; display:grid; gap:6px; font-size:13px; } .vers .vsrcs a { display:inline-block; padding:3px 0; }
.vers .vfix { color:var(--ink); } .vers .vwrite .vnote { margin:10px 0 0; }
.vers .vpgrid { display:grid; grid-template-columns:minmax(180px, 240px) minmax(0,1fr); gap:16px 28px; align-items:start; } @media (max-width:700px) { .vers .vpgrid { grid-template-columns:minmax(0,1fr); } }
.vers .vpscore { display:grid; gap:6px; } .vers .vpscore > b { font:700 34px var(--sans); color:var(--ink); line-height:1; } .vers .vpscore small { font-size:13px; color:var(--muted); text-wrap:pretty; }
.vers .vplab { margin:0 0 6px; font-weight:600; font-size:13.5px; } .vers .vplab small { font-weight:400; color:var(--muted); }
.vers .vpchips { margin:0; padding:0; list-style:none; display:flex; flex-wrap:wrap; gap:6px; } .vers .vpchips li { display:inline-flex; gap:6px; align-items:center; padding:4px 10px; border-radius:999px; background:#EEF0F3; font-size:13px; } .vers .vpchips b { font-size:12px; color:var(--muted); }
.vers .vpchips.gap li { background:var(--warnbg); color:var(--warn); } .vers .vpchips.out li { background:var(--okbg); color:var(--ok); }
.vers .vpost .vnote { margin:6px 0 0; }
.vers .vpchips.gap li, .vers .vpchips.out li { padding:0; background:none; } .vers .vgapbtn { display:inline-flex; gap:6px; align-items:center; padding:5px 10px; min-height:32px; border-radius:999px; border:1px solid #E8D3A8; background:var(--warnbg); color:var(--warn); font:inherit; font-size:13px; cursor:pointer; }
.vers .vgapbtn em { font-style:normal; font-weight:600; color:var(--blue); } .vers .vgapbtn[aria-expanded="true"] { border-color:var(--blue); } @media (max-width:700px) { .vers .vgapbtn { min-height:44px; } }
.vers .vskill { margin-top:10px; padding:12px 14px; border:1px solid var(--line); border-radius:14px; background:#FFFFFF; display:grid; gap:8px; } .vers .vskill textarea, .vers .vskill select { font:inherit; padding:7px 9px; border:1px solid var(--line); border-radius:9px; width:100%; box-sizing:border-box; }
.vers .vstarters { margin:0; display:flex; flex-wrap:wrap; gap:6px; align-items:center; font-size:12.5px; color:var(--muted); } .vers .vstarters button { font:inherit; font-size:13px; padding:5px 10px; min-height:32px; border-radius:999px; border:1px solid var(--line); background:var(--soft); color:var(--ink); cursor:pointer; } @media (max-width:700px) { .vers .vstarters button { min-height:44px; } }
.vers .vskillrow { display:flex; gap:10px; flex-wrap:wrap; } .vers .vskillrow label { display:grid; gap:4px; font-size:12.5px; color:var(--muted); flex:1 1 200px; min-width:0; } .vers .vsr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); } .vers .vpgrid > div:last-child { grid-column:1 / -1; }
.vers .vrun { margin:14px 0 0; padding:10px 14px; border-radius:12px; background:#EEF0F3; color:var(--ink); font-size:14px; } .vers .vrun.failed { background:var(--badbg); color:var(--bad); } .vers .vrun.done { background:var(--okbg); color:var(--ok); }
.vers .vinfo { margin:14px 0 0; padding:10px 14px; border-radius:12px; background:var(--bluebg); color:var(--blue); font-size:13.5px; overflow-wrap:anywhere; }
.vers .vbanner { margin-top:14px; padding:10px 14px; border-radius:12px; background:var(--badbg); }
.vers .vtools { position:sticky; top:60px; z-index:4; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-top:18px; padding:10px 0; background:var(--desk, #F5F6F8); }
.vers .vfilters { display:flex; gap:6px; flex-wrap:wrap; }
.vers .vchip { display:inline-flex; align-items:center; gap:8px; min-height:36px; padding:0 12px; border-radius:999px; border:1px solid var(--line); background:#FFFFFF; font:600 13px var(--sans); color:#393D47; cursor:pointer; transition-property:background-color, border-color, color; transition-duration:150ms; }
.vers .vchip .num { font:700 12px var(--mono); color:var(--muted); font-variant-numeric:tabular-nums; }
.vers .vchip[aria-pressed="true"] { background:var(--ink); border-color:var(--ink); color:#FFFFFF; } .vers .vchip[aria-pressed="true"] .num { color:#FFFFFF; }
.vers .vchip::before { content:""; width:8px; height:8px; border-radius:50%; background:#C9CDD5; } .vers .vchip[data-filter="all"]::before { display:none; }
.vers .c-todo::before { background:#101114; } .vers .c-same::before { background:#9AA0AB; } .vers .c-rew::before { background:var(--blue); } .vers .c-add::before { background:#C98A1B; } .vers .c-new::before { background:#C24A38; }
.vers .vbtns { display:flex; gap:8px; flex-wrap:wrap; align-items:center; } .vers .vbtns > * { max-width:100%; white-space:normal; text-align:left; } .vers .sm { min-height:36px; padding:0 12px; font-size:13px; }
.vers .cb, .vers .ob { display:inline-flex; align-items:center; gap:8px; transition-property:transform, background-color, border-color, box-shadow, opacity; transition-duration:150ms; transition-timing-function:ease-out; }
.vers .cb:active, .vers .ob:active, .vers .vseg button:active { transform:scale(.97); } .vers .cb[disabled] { opacity:.45; cursor:not-allowed; }
.vers .vhead { display:grid; grid-template-columns:minmax(0,1fr) 32px minmax(0,1.25fr); gap:10px; margin-top:6px; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:0 16px 0 20px; }
.vers .vgroup { margin-top:18px; } .vers .vgh { margin:0 0 8px; font:700 14px var(--sans); color:var(--ink); display:flex; align-items:center; gap:10px; } .vers .vgh::after { content:""; flex:1; height:1px; background:var(--line); }
.vers .vrows { list-style:none; margin:0; padding:0; display:grid; gap:10px; }
.vers .vrow { position:relative; display:grid; grid-template-columns:minmax(0,1fr) 32px minmax(0,1.25fr); gap:10px; align-items:start; background:#FFFFFF; border:1px solid var(--line); border-radius:18px; padding:14px 16px 14px 20px; box-shadow:var(--shadow); scroll-margin-top:160px; transition-property:border-color, box-shadow, opacity; transition-duration:150ms; }
.vers .vrow::before { content:""; position:absolute; left:0; top:14px; bottom:14px; width:4px; border-radius:0 4px 4px 0; background:#C9CDD5; }
.vers .l-reworded::before { background:var(--blue); } .vers .l-adds::before { background:#C98A1B; } .vers .l-new::before { background:#C24A38; } .vers .l-same::before { background:#9AA0AB; }
.vers .vrow.cur { border-color:var(--ink); box-shadow:0 0 0 3px rgba(16,17,20,.1), var(--shadow); }
.vers .vrow.approved:not(.todo) { background:#FBFDFC; } .vers .vrow.rejected { opacity:.7; } .vers .vrow.rejected .vtext { color:var(--muted); text-decoration:line-through; } .vers .vrow.busy { opacity:.6; }
.vers .vl { padding:10px 12px; border-radius:12px; background:var(--soft); font-size:13.5px; line-height:1.5; color:#393D47; overflow-wrap:anywhere; } .vers .vl p { margin:0; } .vers .vl p + p { margin-top:6px; } .vers .vnone { color:var(--muted); font-style:italic; }
.vers .varrow { display:grid; place-items:center; height:40px; color:#9AA0AB; }
.vers .vr { min-width:0; display:grid; gap:8px; } .vers .vr p { margin:0; }
.vers .vk { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:12.5px; color:var(--muted); }
.vers .vtag { font:600 11.5px var(--sans); border-radius:999px; padding:2px 9px; } .vers .vsame { background:#EEF0F3; color:#393D47; } .vers .vrew { background:var(--bluebg); color:var(--blue); } .vers .vadd { background:var(--warnbg); color:var(--warn); } .vers .vnew { background:var(--badbg); color:var(--bad); }
.vers .vstate { font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); } .vers .todo .vstate { color:var(--warn); } .vers .approved:not(.todo) .vstate { color:var(--ok); }
.vers .vlh { margin:0 0 6px; font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); } .vers .vlh-r { margin-top:12px; }
.vers .vsrc { margin:0; padding:0 0 0 16px; display:grid; gap:5px; } .vers .vsrc li { text-wrap:pretty; } .vers .vmoresrc { margin-top:6px; font-size:12.5px; color:var(--muted); } .vers .vmoresrc summary { cursor:pointer; font-weight:600; }
.vers .vl .vnone { display:flex; gap:8px; align-items:flex-start; font-style:normal; color:var(--muted); text-wrap:pretty; } .vers .vnone svg { flex:none; margin-top:2px; }
.vers .vbefore { margin:0; color:#5B606B; text-wrap:pretty; } .vers del { color:var(--bad); text-decoration-thickness:1.5px; background:#FCE8E8; border-radius:3px; padding:0 2px; }
.vers ins { text-decoration:none; background:#DDF3E4; color:#0E5A2B; border-radius:4px; padding:0 3px; box-shadow:inset 0 -2px 0 #7CC79A; }
.vers .vcheck { margin:10px 0 0; padding:9px 12px; border-radius:10px; font-size:13px; line-height:1.45; } .vers .vcheck p { margin:0 0 4px; display:flex; gap:6px; align-items:center; font-weight:700; } .vers .vcheck ul { margin:0; padding-left:18px; display:grid; gap:3px; } .vers .vcheck li { text-wrap:pretty; overflow-wrap:anywhere; }
.vers .vcheck.fix { background:#FDECEC; color:#8A1C1C; } .vers .vcheck.look { background:var(--soft); color:#4A4F59; }
.vers .vlegend { margin:10px 0 0; display:flex; flex-wrap:wrap; gap:6px 18px; font-size:12.5px; color:var(--muted); } .vers .vlegend span { display:inline-flex; gap:6px; align-items:center; } .vers .vlg-fix { color:#8A1C1C; } .vers .vlegend mark { background:#FFE6C2; color:#5C2B05; border-radius:4px; padding:0 3px; }
.vers .vsum { margin:14px 0 0; padding:12px 16px; border-radius:14px; background:var(--paper); border:1px solid var(--rule); display:flex; flex-wrap:wrap; gap:8px 20px; align-items:center; font-size:14px; } .vers .vsum b { margin-right:4px; } .vers .vsum span, .vers .vsum a { display:inline-flex; gap:7px; align-items:center; } .vers .vsum i { width:9px; height:9px; border-radius:50%; } .vers .d-rew { background:var(--blue); } .vers .d-new { background:var(--bad); } .vers .d-same { background:#C9CDD5; } .vers .d-out { background:#7A7F8A; }
.vers .vunsup { margin:6px 0 0; font-size:12.5px; color:#5C2B05; } .vers .vunsup::before { content:""; display:inline-block; width:8px; height:8px; margin-right:6px; border-radius:2px; background:#FFE6C2; box-shadow:inset 0 -2px 0 #E8A94A; }
.vers .vtext { font-size:15.5px; line-height:1.55; color:var(--ink); overflow-wrap:anywhere; text-wrap:pretty; } .vers .vtext mark { background:#FFE6C2; color:#5C2B05; border-radius:4px; padding:0 3px; box-shadow:inset 0 -2px 0 #E8A94A; }
.vers .vprob { margin:0; font-size:13px; color:var(--bad); font-weight:600; overflow-wrap:anywhere; } .vers .vflag { margin:0; font-size:13px; color:var(--warn); overflow-wrap:anywhere; }
.vers .vacts { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.vers .vseg { display:inline-flex; flex-wrap:wrap; border:1px solid var(--line); border-radius:12px; overflow:hidden; background:#FFFFFF; }
.vers .vseg button { display:inline-flex; align-items:center; gap:6px; min-height:38px; padding:0 14px; border:0; border-right:1px solid var(--line); background:transparent; font:600 13px var(--sans); color:var(--ink); cursor:pointer; transition-property:background-color, color, transform; transition-duration:150ms; }
.vers .vseg button:last-child { border-right:0; } .vers .vseg button:hover { background:var(--soft); }
.vers .vseg .vok { color:var(--ok); } .vers .vseg .vok:hover { background:var(--okbg); } .vers .vseg .vno { color:var(--bad); } .vers .vseg .vno:hover { background:var(--badbg); }
.vers .vlink { display:inline-flex; align-items:center; gap:6px; min-height:38px; padding:0 6px; border:0; background:none; font:600 13px var(--sans); color:var(--muted); cursor:pointer; } .vers .vlink:hover { color:var(--ink); }
.vers .vedit { display:grid; gap:8px; } .vers .vedit label { font:500 12.5px var(--sans); color:#393D47; }
.vers textarea { width:100%; box-sizing:border-box; min-height:44px; padding:9px 12px; border:1px solid #C9CDD5; border-radius:12px; font:14.5px/1.5 var(--sans); color:var(--ink); background:#FFFFFF; resize:vertical; } .vers textarea:focus { outline:2px solid var(--ink); outline-offset:1px; border-color:var(--ink); }
.vers .vkeys { margin:14px 0 0; font-size:12.5px; color:var(--muted); } .vers kbd { font:600 11px var(--mono); border:1px solid #D9DCE2; border-bottom-width:2px; border-radius:5px; padding:0 5px; background:#FFFFFF; color:var(--ink); }
.vers .vleft { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
.vers .vleft li { display:flex; justify-content:space-between; gap:12px; align-items:baseline; padding:10px 14px; border:1.5px dashed #D3D7DE; border-radius:14px; font-size:14px; color:#393D47; } .vers .vleft p { margin:0; overflow-wrap:anywhere; }
.vers .vleft span { flex:none; font:500 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
.vers .vsheet { background:#FFFFFF; border:1px solid var(--line); border-radius:6px; box-shadow:0 2px 6px rgba(16,17,20,.06), 0 24px 48px -24px rgba(16,17,20,.25); padding:36px 44px; max-width:820px; margin:0 auto; }
.vers .vpagehead { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
.vers .vpagehead .vgh { margin:0; }
.vers .vsheet .rpaper { border:0; padding:0; background:transparent; font:14px/1.5 var(--sans); color:var(--ink); } .vers .vsheet p { margin:2px 0; } .vers .vsheet ul { margin:4px 0 8px; padding-left:18px; }
.vers .vsheet .rname { font:700 22px var(--sans); } .vers .vsheet .rhead { color:#393D47; } .vers .vsheet .rcontact { font-size:13px; color:var(--muted); }
.vers .vsheet h4 { margin:16px 0 6px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); border-bottom:1px solid var(--line); padding-bottom:4px; }
.vers .vsheet .rrh { display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; } .vers .vsheet .rrh span:last-child { font-size:13px; color:var(--muted); }
.vers .rpaper.exec { font-family:Arial,Helvetica,sans-serif; line-height:1.45; color:#222222; }
.vers .rpaper.exec .rname { text-align:center; color:#1F3864; font:700 24px/1.2 Arial,Helvetica,sans-serif; margin:0 0 4px; }
.vers .rpaper.exec .rhead { text-align:center; color:#222222; font:700 14px/1.3 Arial,Helvetica,sans-serif; margin:0 0 3px; }
.vers .rpaper.exec .rcontact { text-align:center; color:#555555; font:400 12.5px/1.3 Arial,Helvetica,sans-serif; margin:0 0 12px; }
.vers .rpaper.exec h4 { color:#1F3864; font:700 13.5px/1.3 Arial,Helvetica,sans-serif; letter-spacing:.03em; border-bottom:1.5px solid #1F3864; margin:15px 0 7px; padding-bottom:3px; }
.vers .rpaper.exec .rrole { margin:10px 0 8px; }
.vers .rpaper.exec .rdates { font-style:italic; font-size:12.5px; color:#555555; margin:1px 0 5px; }
.vers .rpaper.exec ul { margin:4px 0 10px; padding-left:18px; } .vers .rpaper.exec li { margin:4px 0; }
.vers .card { background:#FFFFFF; border:1px solid var(--line); border-radius:20px; padding:18px 20px; min-width:0; box-shadow:var(--shadow); }
.vers .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin:0 0 10px; overflow-wrap:anywhere; }
.vers .vnote { margin:6px 0 0; font-size:13.5px; color:var(--muted); }
.vers .vsplit { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.15fr); gap:18px; margin-top:18px; align-items:start; }
.vers .vpane { position:sticky; top:76px; }
.vers .vdoc { background:#FFFFFF; border:1px solid var(--line); border-radius:6px; box-shadow:0 2px 6px rgba(16,17,20,.06), 0 24px 48px -24px rgba(16,17,20,.25); padding:28px 32px; font:14px/1.55 var(--sans); color:var(--ink); max-height:calc(100vh - 140px); overflow:auto; overflow-wrap:anywhere; }
.vers .vdoc p { margin:2px 0; } .vers .vdoc h4 { margin:14px 0 6px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); border-bottom:1px solid var(--line); padding-bottom:4px; }
.vers .vbar { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; padding:12px; border-radius:16px; background:var(--soft); }
.vers .vbarl { display:flex; align-items:center; gap:12px; }
.vers .vh3 { margin:20px 0 8px; font:700 14px var(--sans); color:var(--ink); } .vers .vh3 small { display:block; margin-top:2px; font:500 12.5px var(--sans); color:var(--muted); }
.vers .vgrp { margin:14px 0 6px; font:600 12px var(--mono); letter-spacing:.04em; color:var(--muted); }
.vers .vjobs, .vers .vfacts { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
.vers .vjob, .vers .vfact { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; padding:12px 14px; border:1px solid var(--line); border-radius:14px; background:#FFFFFF; }
.vers .vjob > div:first-child, .vers .vfact > div:first-child { flex:1 1 240px; min-width:0; display:grid; gap:4px; }
.vers .vjsec { font-size:13px; color:#393D47; } .vers .vjedit { flex:1 0 100%; min-width:0; font-size:13.5px; } .vers .vjedit summary { cursor:pointer; font-weight:600; color:var(--blue); width:max-content; min-height:28px; display:flex; align-items:center; }
.vers .vjform { display:grid; gap:10px; margin-top:10px; min-width:0; } .vers .vjform .cb { justify-self:start; } .vers .vjdates { display:flex; gap:12px; flex-wrap:wrap; } .vers .vjdates label { display:grid; gap:4px; font-size:12.5px; color:var(--muted); flex:1 1 160px; min-width:0; }
.vers .vjform input { width:100%; box-sizing:border-box; font:inherit; padding:7px 9px; border:1px solid var(--line); border-radius:9px; background:#FFFFFF; min-width:0; } .vers .vjhelp { font-size:12.5px; color:var(--muted); text-wrap:pretty; }
.vers .vsecs { display:grid; gap:6px; } .vers .vsechead span { font-size:12px; color:var(--muted); } @media (max-width:700px) { .vers .vsechead { display:none; } } .vers .vsecrow { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,150px) minmax(0,150px); gap:6px; } @media (max-width:700px) { .vers .vsecrow { grid-template-columns:1fr 1fr; } .vers .vsecrow input[name=label] { grid-column:1 / -1; } }
.vers .vjob p, .vers .vfact p { margin:0; } .vers .vjt { display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:15px; } .vers .vjm { font-size:13.5px; color:#393D47; } .vers .vjd { font:500 12.5px var(--mono); color:var(--muted); }
.vers .vft { display:flex; align-items:baseline; gap:8px; flex-wrap:wrap; font-size:14.5px; color:var(--ink); }
.vers .vfact blockquote { margin:0; padding:2px 0 2px 10px; border-left:3px solid var(--line); font-size:13px; color:var(--muted); overflow-wrap:anywhere; }
.vers .vjob.rejected, .vers .vfact.rejected { opacity:.65; } .vers .vmore { margin-top:12px; }
.vers button:focus-visible, .vers a:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
@media (max-width:900px) { .vers .vsplit { grid-template-columns:minmax(0,1fr); } .vers .vpane { position:static; } .vers .vdoc { max-height:none; }
  .vers .vrow { grid-template-columns:minmax(0,1fr); } .vers .varrow { display:none; } .vers .vhead { display:none; } .vers .vtools { position:static; } .vers .vsheet { padding:24px 20px; } }
@media (max-width:600px) { .vers .sm, .vers .vchip, .vers .vseg button, .vers .vlink { min-height:44px; } .vers .vprogress { width:100%; box-sizing:border-box; } }
@media (prefers-reduced-motion: reduce) { .vers .cb, .vers .ob, .vers .vseg button, .vers .vrow { transition:none; } }
`;
