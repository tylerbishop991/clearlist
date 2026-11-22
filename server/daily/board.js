// Jobs, the clean board: a calm list of every open job (Wellfound-like rows) beside a personal
// panel that explains, for this person, why jobs did not reach Today: experience, place, age or
// ghost signs, role, score. Each reason is a filter on the list.
import { esc, safeUrl, monogram, pageLayout as layout, daysAgo, places, plural } from './render.js';

export const WHY = [
  ['experience', 'Experience asked', 'They want more years or a more senior title than you set.', (r) => /^(Years asked|Seniority):/i.test(r)],
  ['location', 'Location', 'Not in DFW or remote in the US.', (r) => /^location:/.test(r)],
  ['old', 'Posted too long ago', 'Older than your limit; often stale or ghost listings.', (r) => /^posted \d+ days ago$/.test(r)],
  ['role', 'Not your kind of role', 'The title or role family is outside your targets.', (r) => /^(title:|role family )/.test(r)],
  ['score', 'Match below your line', 'They pass every rule but score under your show line.', (r) => /^score \d+ is below \d+$/.test(r)],
  ['other', 'Other rules', 'Agencies, deal-breakers and your other switches.', () => true],
];
const WHY_IDS = new Set(WHY.map((w) => w[0]));
const GHOST_DAYS = 60;
const PAGE = 40;

/** The reasons a hidden job was held back, as WHY ids (a job can have several). */
export function whyOf(row) {
  if (row.status === 'shown') return [];
  const out = new Set();
  for (const r of row.reasons || []) {
    const hit = WHY.find(([, , , test]) => test(String(r)));
    if (hit) out.add(hit[0]);
  }
  if (!out.size) out.add('other');
  return [...out];
}

/** Why a job may be a ghost listing (open long ago, reposted under new ids, or reopened), or []. */
export function ghostSigns(row, now) {
  const out = [];
  const age = daysAgo(row.posted_at, now);
  if (age != null && age >= GHOST_DAYS) out.push(`posted ${age} days ago`);
  if (row.copies > 1) out.push(`reposted ${row.copies - 1}×`);
  if (row.reopened) out.push('closed, then reopened');
  return out;
}

export function boardQuery(params) {
  const q = Object.fromEntries(params);
  return {
    tab: ['for-you', 'filtered', 'all'].includes(q.tab) ? q.tab : 'for-you',
    why: WHY_IDS.has(q.why) ? q.why : (q.why === 'ghost' ? 'ghost' : ''),
    q: String(q.q || '').trim().slice(0, 120),
    shown: Math.max(PAGE, Math.min(2000, Math.floor(Number(q.shown)) || PAGE)),
  };
}

/** Everything the page shows, from the board rows. Pure: easy to test. */
export function boardModel(rows, query, now) {
  const all = rows.map((r) => ({ ...r, why: whyOf(r), ghost: ghostSigns(r, now) }));
  const hidden = all.filter((r) => r.status !== 'shown');
  // Per reason: every job it held back, and the jobs it alone held back (loosen it and they come back).
  const reasons = WHY.map(([id, label, hint]) => {
    const hit = hidden.filter((r) => r.why.includes(id));
    return { id, label, hint, n: hit.length, only: hit.filter((r) => r.why.length === 1).length };
  }).filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
  const ghosts = all.filter((r) => r.ghost.length).length;
  const needle = query.q.toLowerCase();
  let list = query.tab === 'for-you' ? all.filter((r) => r.status === 'shown') : query.tab === 'filtered' ? hidden : all;
  if (query.why === 'ghost') list = list.filter((r) => r.ghost.length);
  else if (query.why) list = list.filter((r) => r.why.includes(query.why));
  if (needle) list = list.filter((r) => `${r.title} ${r.company} ${r.location}`.toLowerCase().includes(needle));
  return {
    total: all.length, shownN: all.filter((r) => r.status === 'shown').length, hiddenN: hidden.length,
    reasons, ghosts, list: list.slice(0, query.shown), matching: list.length,
  };
}

const PLACE = { dfw: 'DFW', remote_us: 'Remote, US', texas: 'Texas', us_other: 'Elsewhere in the US', remote_other: 'Remote, outside the US', non_us: 'Outside the US', unknown: 'Place unclear' };
const WHY_LABEL = Object.fromEntries(WHY.map(([id, label]) => [id, label]));
const link = (query, over) => {
  const q = { ...query, ...over };
  const parts = [];
  if (q.tab && q.tab !== 'for-you') parts.push(`tab=${encodeURIComponent(q.tab)}`);
  if (q.why) parts.push(`why=${encodeURIComponent(q.why)}`);
  if (q.q) parts.push(`q=${encodeURIComponent(q.q)}`);
  if (q.shown && q.shown > PAGE) parts.push(`shown=${q.shown}`);
  return `/jobs${parts.length ? `?${parts.join('&')}` : ''}`;
};

function row(r, now) {
  const mg = monogram(r.company);
  const posted = daysAgo(r.posted_at || r.first_seen_at, now);
  const facts = [esc(PLACE[r.loc_class] || places(r.location)), r.pay ? `<span class="pay">${esc(r.pay)}</span>` : '', posted != null ? (posted === 0 ? 'posted today' : `${posted}d ago`) : ''].filter(Boolean).join('<i aria-hidden="true">·</i>');
  const tags = [
    r.status === 'shown' ? '<span class="tg ok">On your Today</span>' : r.why.map((w) => `<span class="tg">${esc(WHY_LABEL[w])}</span>`).join(''),
    r.ghost.length ? `<span class="tg ghost" title="${esc(r.ghost.join(', '))}">Possible ghost · ${esc(r.ghost[0])}</span>` : '',
    r.action ? `<span class="tg you">${r.action === 'applied' ? 'Applied' : r.action === 'saved' ? 'Saved' : 'Passed'}</span>` : '',
  ].join('');
  return `<li class="jr"><span class="lg h${mg.hue}" aria-hidden="true">${esc(mg.letters)}</span>
<div class="jm"><a class="jt" href="/job/${esc(encodeURIComponent(r.dedupe_key))}">${esc(r.title)}</a>
<div class="jc">${r.employer_slug ? `<a href="/company/${esc(encodeURIComponent(r.employer_slug))}">${esc(r.company)}</a>` : esc(r.company)}<i aria-hidden="true">·</i>${facts}</div>
<div class="tgs">${tags}</div></div>
<div class="js"><span class="mscore" title="Match score">${Math.round(Number(r.score) || 0)}<small>match</small></span>
${r.url ? `<a class="cb" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">Apply</a>` : ''}</div></li>`;
}

export function renderJobsBoard({ status, nav, now, nonce, model, query }) {
  const m = model;
  const max = Math.max(1, ...m.reasons.map((r) => r.n));
  const tab = (id, label, n) => `<a class="tab${query.tab === id ? ' on' : ''}" href="${link(query, { tab: id, shown: 0 })}"${query.tab === id ? ' aria-current="page"' : ''}>${label} <span>${n}</span></a>`;
  const panel = `<aside class="why" aria-labelledby="why-h"><div class="card">
<h2 id="why-h">Why you see ${m.shownN} of ${m.total}</h2>
<p class="lede2">${plural(m.hiddenN, 'open job')} didn't reach your Today. Here is what held them back. Tap a reason to see those jobs.</p>
<ol class="bars">${m.reasons.map((r) => `<li><a href="${link(query, { tab: 'filtered', why: r.id, shown: 0 })}"${query.why === r.id ? ' aria-current="true" class="on"' : ''}>
<span class="bl"><b>${esc(r.label)}</b><span class="bn">${r.n}</span></span>
<span class="track" aria-hidden="true"><span class="fill w${Math.max(1, Math.round(r.n / max * 20))}"></span><span class="fill only w${Math.max(r.only ? 1 : 0, Math.round(r.only / max * 20))}"></span></span>
<span class="bh">${r.only ? `${r.only} only for this reason` : 'always with another reason'} · ${esc(r.hint)}</span></a></li>`).join('')}</ol>
<p class="key"><span><span class="sw only"></span> this reason alone</span><span><span class="sw"></span> along with other reasons</span></p></div>
<div class="card ghostc"><h2>Possible ghost jobs</h2><p><b class="gn">${m.ghosts}</b> open postings look stale: posted ${GHOST_DAYS}+ days ago, reposted under new ids, or reopened after closing.</p>
<a class="cb ghostb" href="${link(query, { tab: 'all', why: 'ghost', shown: 0 })}">Show them</a></div></aside>`;
  const filterNote = query.why ? `<p class="fnote">Showing <b>${query.why === 'ghost' ? 'possible ghost jobs' : esc(WHY_LABEL[query.why]).toLowerCase()}</b> · ${m.matching} jobs <a href="${link(query, { why: '', shown: 0 })}">Clear</a></p>` : '';
  const body = `<div class="board">
<header class="bh1"><div><h1>Jobs</h1><p>${m.total} open roles from ${'DFW employers and remote US companies'}, scored against your profile.</p></div>
<form class="bsearch" method="get" action="/jobs" role="search"><input type="hidden" name="tab" value="${esc(query.tab)}">${query.why ? `<input type="hidden" name="why" value="${esc(query.why)}">` : ''}<label class="sr" for="bq">Search jobs</label><input id="bq" type="search" name="q" value="${esc(query.q)}" placeholder="Search title, company or place"><button class="cb" type="submit">Search</button></form></header>
<div class="bcols"><main class="blist">
<nav class="tabs2" aria-label="Which jobs">${tab('for-you', 'For you', m.shownN)}${tab('filtered', 'Filtered out', m.hiddenN)}${tab('all', 'All open', m.total)}</nav>
${filterNote}
${m.list.length ? `<ol class="jrows">${m.list.map((r) => row(r, now)).join('')}</ol>` : `<p class="empty2">No jobs here${query.q ? ` match “${esc(query.q)}”` : ''}.</p>`}
${m.matching > m.list.length ? `<a class="cb more" href="${link(query, { shown: query.shown + PAGE })}">Show ${Math.min(PAGE, m.matching - m.list.length)} more of ${m.matching - m.list.length}</a>` : ''}
</main>${panel}</div></div>`;
  return layout({ title: 'Jobs', active: '/jobs', status, nav, now, body, nonce, theme: 'clean' });
}
