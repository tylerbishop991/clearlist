// The Sharpen part of a version page: a button, the red flags a recruiter would pass on, the sections the
// critic skipped, each rewrite beside the line it replaces (accept or reject), the questions about results,
// and the keyword list for a pasted posting. Every value goes through esc(); no style attributes (CSP).
import { esc, plural } from './render.js';
import { aiCallText } from '../resume/llm.js';

const TYPE = { vague: 'Vague', duty: 'A duty, not a result', generic: 'Generic', 'no-result': 'No result', jargon: 'Jargon', buried: 'Point is buried' };
const STATUS = { 'on-page': ['On the page', 'ksok'], 'not-on-page': ['Backed by your notes, not on the page', 'kswarn'], gap: ['Not in your notes: never claim it', 'ksgap'] };

const keywordBlock = (t, sv) => {
  const k = sv?.keywords;
  const rows = k ? k.rows.map((r) => `<li class="${STATUS[r.status][1]}"><b>${esc(r.term)}</b><span>${esc(r.level === 'must' ? 'required' : 'nice to have')} · ${esc(STATUS[r.status][0])}</span></li>`).join('') : '';
  return `<div class="vsk-kw"><h3 class="vsk-h">Keyword match</h3><p class="vnote">Paste a job posting. Plain code reads it (no AI) and lists the tools it asks for against this page. Words your notes don't back are never added.</p>
<form data-sharpen-posting="${esc(t.id)}"><label class="vsr" for="v-sk-post">Job posting</label><textarea id="v-sk-post" name="text" rows="4" maxlength="60000" placeholder="Paste the posting here">${esc(sv?.posting || '')}</textarea><div class="vbtns"><button class="ob sm" type="submit">Check keywords</button></div></form>
${k ? (k.total ? `<p class="vnote"><b class="num">${k.onPage}</b> of ${k.total} asked-for tools are on this page (${k.coverage}%).</p><ul class="vsk-kws">${rows}</ul>` : '<p class="vnote">No tools or skills found in that posting.</p>') : ''}</div>`;
};

const flagCard = (f, sv) => {
  const prop = sv.proposals.filter((p) => p.lineId === f.lineId);
  const state = f.state === 'dismissed' ? '<span class="vsk-tag">Dismissed: not flagged again</span>' : f.state === 'no-rewrite' ? `<span class="vsk-tag">No rewrite passed the checks${f.reason ? `: ${esc(f.reason)}` : ''}</span>` : '';
  return `<li class="vsk-flag${f.state === 'dismissed' ? ' off' : ''}"><div class="vsk-top"><span class="vsk-type">${esc(TYPE[f.type] || f.type)}</span><span class="vsk-sec">${esc(f.section)}</span></div>
<blockquote class="vsk-quote">${esc(f.quote)}</blockquote><p class="vsk-why">${esc(f.why)}</p>${state}
${f.state === 'open' || f.state === 'no-rewrite' ? `<div class="vbtns"><button type="button" class="ob sm" data-sharpen-flag="${esc(f.id)}" data-track="${esc(f.track)}">Dismiss this flag</button></div>` : ''}${prop.map((p) => proposalCard(p, sv, f.track)).join('')}</li>`;
};

const proposalCard = (p, sv, trackId) => {
  const gap = p.gapId ? sv.gaps.find((g) => g.id === p.gapId) : null;
  const decided = p.state === 'open' ? `<div class="vbtns"><button type="button" class="cb sm" data-sharpen-decide="accept" data-proposal="${esc(p.id)}" data-track="${esc(trackId)}">Accept</button><button type="button" class="ob sm" data-sharpen-decide="reject" data-proposal="${esc(p.id)}" data-track="${esc(trackId)}">Reject</button></div>`
    : `<p class="vnote">${p.state === 'accepted' ? `Accepted as ${esc(p.newLineId || 'a new line')}: it replaces the line above on this version, and joins your approved lines. Approve the page again.` : 'Rejected: that wording is not proposed again.'}</p>`;
  return `<div class="vsk-prop ${esc(p.state)}"><p class="vsk-lab">Was</p><p class="vsk-was">${esc(p.from)}</p><p class="vsk-lab">Rewrite${p.shape?.y ? '' : ' (no result in your notes)'}</p><p class="vsk-now">${esc(p.text)}</p>
${p.flags?.length ? `<p class="vnote">${p.flags.map(esc).join('; ')}.</p>` : ''}${decided}${gap ? gapCard(gap, trackId) : ''}</div>`;
};

const gapCard = (g, trackId) => {
  if (g.status === 'unknown') return '<p class="vnote">You said you don\'t know: the line stays without a result.</p>';
  if (g.status === 'answered') return `<p class="vnote">Your answer is saved as an estimate in your notes: “${esc(g.answer)}”. It becomes a fact only after you read your notes and confirm it. The line stays without a number until then.</p>`;
  return `<form class="vsk-gap" data-sharpen-gap="${esc(g.id)}" data-track="${esc(trackId)}"><p class="vsk-ask">${esc(g.ask)}</p>
<label class="vsr" for="v-gap-${esc(g.id)}">Your answer</label><textarea id="v-gap-${esc(g.id)}" name="text" rows="2" maxlength="600" required></textarea>
<div class="vbtns"><button class="cb sm" type="submit">Save my answer as an estimate</button><button class="ob sm" type="button" data-sharpen-unknown="${esc(g.id)}">I don't know</button></div></form>`;
};

/** @param {{id:string,name:string}} t  @param {object|null} sv  sharpen.view()  @param {object|null} review  the saved grade */
export function sharpenSection(t, sv, review = null) {
  const btn = `<button type="button" class="${sv && sv.status !== 'new' ? 'ob' : 'cb'} sm" data-sharpen="${esc(t.id)}">${sv && sv.status !== 'new' ? 'Sharpen again' : 'Sharpen this page'}</button>`;
  const intro = '<p class="vnote">A critic reads this page like a recruiter and flags up to three lines to pass on. A rewriter then offers each one in “did X, measured by Y, by doing Z” form, from your confirmed notes only. Nothing changes on the page until you accept a rewrite. There is no score.</p>';
  if (!sv || sv.status === 'new') return `<section class="vgroup vsharp" id="sharpen" aria-labelledby="v-sharp"><h2 id="v-sharp" class="vgh">Sharpen</h2>${intro}<div class="vbtns">${btn}</div>${keywordBlock(t, sv)}</section>`;
  const flags = sv.flags.map((f) => ({ ...f, track: t.id }));
  const head = sv.status === 'clean' ? '<p class="vsk-clean"><b>No red flags.</b> A recruiter would not pass on any line, so nothing was rewritten and nothing else was run.</p>'
    : `<p class="vnote"><b class="num">${flags.length}</b> red ${flags.length === 1 ? 'flag' : 'flags'}${sv.open ? `, ${plural(sv.open, 'rewrite')} waiting for you` : ''}.</p>`;
  const stale = sv.stale ? '<p class="vprob">The page has changed since this look. Sharpen again to see where it stands.</p>' : '';
  const skipped = sv.skipped.length ? `<h3 class="vsk-h">Sections the critic skipped</h3><ul class="vsk-skips">${sv.skipped.map((s) => `<li><b>${esc(s.section)}</b> <span>${esc(s.reason)}</span>${s.lineIds.length ? ` <button type="button" class="ob sm" data-sharpen-lines="${esc(s.lineIds.slice(0, 6).join(','))}" data-track="${esc(t.id)}">Tighten ${s.lineIds.length === 1 ? 'this line' : 'these lines'}</button>` : ''}</li>`).join('')}</ul>` : '';
  const loose = sv.proposals.filter((p) => !sv.flags.some((f) => f.lineId === p.lineId));
  const regrade = sv.canRegrade && (!review || review.stale) ? `<div class="vsk-regrade"><p class="vnote">You have decided every rewrite. The existing reviewer can grade the page once more.</p><button type="button" class="ob sm" data-review="${esc(t.id)}">Grade the page again</button></div>` : '';
  return `<section class="vgroup vsharp" id="sharpen" aria-labelledby="v-sharp"><h2 id="v-sharp" class="vgh">Sharpen</h2>${intro}<div class="vbtns">${btn}</div>${stale}${head}
${flags.length ? `<ol class="vsk-flags">${flags.map((f) => flagCard(f, sv)).join('')}</ol>` : ''}
${loose.length ? `<h3 class="vsk-h">Rewrites you asked for</h3>${loose.map((p) => proposalCard(p, sv, t.id)).join('')}` : ''}${skipped}${regrade}${keywordBlock(t, sv)}</section>`;
}

export const SHARPEN_CSS = `
.vers .vsharp .vbtns { margin:8px 0; } .vers .vsk-h { margin:16px 0 6px; font:700 13.5px var(--sans); }
.vers .vsk-flags { margin:10px 0 0; padding:0; list-style:none; display:grid; gap:12px; }
.vers .vsk-flag { border:1px solid var(--line); border-left:4px solid #C0392B; border-radius:14px; padding:12px 14px; background:#FFFFFF; display:grid; gap:6px; } .vers .vsk-flag.off { border-left-color:#B8BCC6; opacity:.7; }
.vers .vsk-top { display:flex; justify-content:space-between; gap:8px; font:600 11.5px var(--mono); letter-spacing:.05em; text-transform:uppercase; } .vers .vsk-type { color:var(--bad); } .vers .vsk-sec { color:var(--muted); }
.vers .vsk-quote { margin:0; padding:0 0 0 10px; border-left:2px solid var(--line); font-size:14px; } .vers .vsk-why { margin:0; font-size:13.5px; color:#393D47; } .vers .vsk-tag { font-size:12.5px; color:var(--muted); }
.vers .vsk-prop { margin-top:6px; border-top:1px dashed var(--line); padding-top:8px; display:grid; gap:4px; } .vers .vsk-prop p { margin:0; }
.vers .vsk-lab { font:600 11px var(--mono); letter-spacing:.05em; text-transform:uppercase; color:var(--muted); } .vers .vsk-was { text-decoration:line-through; color:var(--muted); font-size:13.5px; } .vers .vsk-now { font-size:14.5px; background:var(--okbg); border-radius:8px; padding:6px 8px; }
.vers .vsk-prop.rejected .vsk-now, .vers .vsk-prop.accepted .vsk-was { opacity:.6; }
.vers .vsk-gap { margin-top:6px; display:grid; gap:6px; } .vers .vsk-gap textarea, .vers .vsharp textarea { width:100%; box-sizing:border-box; } .vers .vsk-ask { font-weight:600; font-size:13.5px; }
.vers .vsk-skips { margin:0; padding:0; list-style:none; display:grid; gap:6px; font-size:13.5px; } .vers .vsk-skips span { color:var(--muted); }
.vers .vsk-clean { margin:8px 0; color:var(--ok); }
.vers .vsk-kws { margin:8px 0 0; padding:0; list-style:none; display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:6px; } .vers .vsk-kws li { display:grid; gap:2px; padding:8px 10px; border:1px solid var(--line); border-radius:10px; background:#FFFFFF; font-size:13px; } .vers .vsk-kws li span { color:var(--muted); font-size:12px; }
.vers .vsk-kws .ksok { border-left:4px solid #1FA873; } .vers .vsk-kws .kswarn { border-left:4px solid #C98A1B; } .vers .vsk-kws .ksgap { border-left:4px solid #B8BCC6; }
`;

/** Page script for the Sharpen part: uses the version page's send(), post() and toast(). */
export const sharpenJs = () => `
document.addEventListener('click', async (e) => {
  const s = e.target.closest('button[data-sharpen]');
  if (s) { if (!confirm('This runs ${aiCallText()} twice: a critic reads the page, then a rewriter offers new wording for the lines it flags. Nothing changes on the page until you accept a rewrite. Go ahead?')) return; return send('/api/resume/run', { kind: 'sharpen', track: s.dataset.sharpen }, 'Sharpening now. This page updates when it is done.', s); }
  const l = e.target.closest('button[data-sharpen-lines]');
  if (l) { if (!confirm('This runs ${aiCallText()} to tighten these lines. Nothing changes until you accept. Go ahead?')) return; return send('/api/resume/run', { kind: 'sharpen', track: l.dataset.track, lineIds: l.dataset.sharpenLines.split(',') }, 'Working on it. This page updates when it is done.', l); }
  const d = e.target.closest('button[data-sharpen-decide]');
  if (d) return send('/api/resume/sharpen-decide', { track: d.dataset.track, proposal: d.dataset.proposal, decision: d.dataset.sharpenDecide }, (r) => d.dataset.sharpenDecide === 'accept' ? 'Accepted. Approve the page again to use it.' : 'Rejected', d);
  const f = e.target.closest('button[data-sharpen-flag]');
  if (f) return send('/api/resume/sharpen-decide', { track: f.dataset.track, flag: f.dataset.sharpenFlag, decision: 'dismiss' }, 'Dismissed: it will not be flagged again', f);
  const u = e.target.closest('button[data-sharpen-unknown]');
  if (u) { const form = u.closest('form'); return send('/api/resume/sharpen-answer', { track: form.dataset.track, gap: form.dataset.sharpenGap, text: "I don't know" }, 'Noted: the line stays without a result', u); }
});
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.matches('form[data-sharpen-gap]')) { e.preventDefault(); return send('/api/resume/sharpen-answer', { track: f.dataset.track, gap: f.dataset.sharpenGap, text: f.elements.text.value }, 'Saved as an estimate in your notes. It is a fact only after you confirm it.'); }
  if (f.matches('form[data-sharpen-posting]')) { e.preventDefault(); return send('/api/resume/sharpen-posting', { track: f.dataset.sharpenPosting, text: f.elements.text.value }, 'Keywords checked'); }
});
`;
