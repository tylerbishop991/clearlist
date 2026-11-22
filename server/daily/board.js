// Jobs, the clean board: a calm list of every open job (Wellfound-like rows) beside a personal
// panel that explains, for this person, why jobs did not reach Today: experience, place, age or
// ghost signs, role, score. Each reason is a filter on the list.
import { esc, safeUrl, monogram, pageLayout as layout, daysAgo, places, plural, shorten, SVG, evidence, reasonText } from './render.js';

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
const bandWord = (n) => (n >= 80 ? ['strong', 'Strong match'] : n >= 65 ? ['good', 'Good match'] : ['fair', 'Fair match']);
const DECIDED = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const ago = (d) => (d == null ? '' : d === 0 ? 'today' : `${d}d ago`);

/** One row of the list. The link opens the job page; on wide screens the script shows it in the pane instead. */
function item(r, i, now) {
  const mg = monogram(r.company);
  const n = Math.round(Number(r.score) || 0);
  const posted = daysAgo(r.posted_at || r.first_seen_at, now);
  const sub = [esc(PLACE[r.loc_class] || places(r.location)), r.summary?.pay ? `<span class="pay">${esc(r.summary.pay)}</span>` : '', posted != null ? esc(ago(posted)) : ''].filter(Boolean).join('<i aria-hidden="true">·</i>');
  return `<li class="ji${i === 0 ? ' sel' : ''}"><a class="jl" href="/job/${esc(encodeURIComponent(r.dedupe_key))}" data-i="${i}"${i === 0 ? ' aria-current="true"' : ''}>
<span class="lg h${mg.hue}" aria-hidden="true">${esc(mg.letters)}</span>
<span class="jm"><span class="jt">${esc(r.title)}</span><span class="jc">${esc(r.company)}<i aria-hidden="true">·</i>${sub}</span>
<span class="tgs"><span class="tg you" data-tag="${i}"${r.action ? '' : ' hidden'}>${r.action ? DECIDED[r.action] || '' : ''}</span>${r.ghost.length ? '<span class="tg ghost">Possible ghost</span>' : ''}${r.status !== 'shown' ? `<span class="tg">${esc(WHY_LABEL[r.why[0]] || 'Filtered')}</span>` : ''}</span></span>
<span class="ms ${bandWord(n)[0]}"><b>${n}</b><small>match</small></span></a></li>`;
}

/** The detail pane for one job: what it is, why it fits you, what to watch, what they ask, and the actions. */
function pane(r, i, now) {
  const s = r.summary || { skills: [], mustHave: [], flags: [] };
  const mg = monogram(r.company);
  const n = Math.round(Number(r.score) || 0);
  const [cls, word] = bandWord(n);
  const posted = daysAgo(r.posted_at || r.first_seen_at, now);
  const url = r.url ? esc(safeUrl(r.url)) : '';
  const evs = (r.shown_because || []).map(evidence);
  const mine = (r.shown_because || []).join(' ').toLowerCase();
  const has = (k) => String(k).toLowerCase().split('/').some((p) => p.trim().length > 1 && mine.includes(p.trim()));
  const warns = [...(r.watch_out || []), ...(s.flags || []), ...(r.ghost.length ? [`Possible ghost listing: ${r.ghost.join(', ')}`] : [])];
  const facts = [
    s.pay ? `<span class="f pay">${esc(s.pay)}</span>` : '<span class="f">Pay not listed</span>',
    `<span class="f">${esc(s.setup || PLACE[r.loc_class] || 'Setup not listed')}</span>`,
    s.years ? `<span class="f">${esc(s.years)}+ years</span>` : '',
    s.degree ? `<span class="f">Degree ${esc(s.degree)}</span>` : '',
    posted != null ? `<span class="f">Posted ${esc(ago(posted))}</span>` : '',
  ].filter(Boolean).join('');
  const shown = r.status === 'shown';
  const key = esc(r.dedupe_key);
  const acts = shown ? `<div class="acts" role="group" aria-label="Decide">
${url ? `<a class="cb" href="${url}" target="_blank" rel="noopener noreferrer">Apply on their site ↗</a>` : ''}
<button type="button" class="ob" data-act="applied" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'applied'}">I applied</button>
<button type="button" class="ob save" data-act="${r.action === 'saved' ? 'cleared' : 'saved'}" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'saved'}">${r.action === 'saved' ? 'Saved' : 'Save'}</button>
<button type="button" class="ob quiet" data-act="not_for_me" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'not_for_me'}">Not for me</button></div>`
    : `<div class="acts">${url ? `<a class="cb" href="${url}" target="_blank" rel="noopener noreferrer">View posting ↗</a>` : ''}</div>`;
  return `<article class="pane" id="pane-${i}" aria-labelledby="pt-${i}"${i === 0 ? '' : ' hidden'}>
<header class="ph"><span class="lg big h${mg.hue}" aria-hidden="true">${esc(mg.letters)}</span><div class="pt"><h2 id="pt-${i}">${esc(r.title)}</h2>
<p class="pco">${r.employer_slug ? `<a href="/company/${esc(encodeURIComponent(r.employer_slug))}">${esc(r.company)}</a>` : esc(r.company)} · ${esc(places(r.location))}</p></div>
<div class="score2 ${cls}"><b>${n}</b><span>${word}</span></div></header>
<div class="facts2">${facts}</div>
${acts}
${!shown ? `<section class="ps"><h3>Why it did not reach your Today</h3><ul class="plainl">${(r.reasons || []).slice(0, 4).map((x) => `<li>${esc(reasonText(x))}</li>`).join('')}</ul></section>` : ''}
${evs.length ? `<section class="ps"><h3>Why you match</h3><ul class="evl">${evs.map((e) => `<li>${SVG.check}<span>${e.label ? `<b>${esc(e.label)}</b> ` : ''}${esc(e.ev)}</span></li>`).join('')}</ul></section>` : ''}
${warns.length ? `<section class="ps"><h3>Heads up</h3><ul class="warnl">${warns.map((w) => `<li>${esc(shorten(w))}</li>`).join('')}</ul></section>` : ''}
${s.mustHave.length ? `<section class="ps"><h3>They ask for</h3><ul class="askl">${s.mustHave.slice(0, 6).map((m) => `<li>${esc(shorten(m))}</li>`).join('')}</ul></section>` : ''}
${s.skills.length ? `<section class="ps"><h3>Skills in the posting</h3><div class="chips2">${s.skills.map((k) => `<span class="ch${has(k) ? ' have' : ''}">${has(k) ? '✓ ' : ''}${esc(k)}</span>`).join('')}</div><p class="tiny">Ticked skills are on your profile.</p></section>` : ''}
<p class="full"><a href="/job/${key}">Full posting, history and company →</a></p>
</article>`;
}

export function renderJobsBoard({ status, nav, now, nonce, model, query }) {
  const m = model;
  const top = m.reasons.slice(0, 2).map((r) => `${esc(r.label.toLowerCase())} (${r.n})`).join(' and ');
  const tab = (id, label, n) => `<a class="tab${query.tab === id ? ' on' : ''}" href="${link(query, { tab: id, why: '', shown: 0 })}"${query.tab === id ? ' aria-current="page"' : ''}>${label} <span>${n}</span></a>`;
  const whyChips = query.tab !== 'for-you' ? `<div class="whyrow">${m.reasons.map((r) => `<a class="wc${query.why === r.id ? ' on' : ''}" href="${link(query, { why: query.why === r.id ? '' : r.id, shown: 0 })}"${query.why === r.id ? ' aria-current="true"' : ''}>${esc(r.label)} <span>${r.n}</span></a>`).join('')}<a class="wc${query.why === 'ghost' ? ' on' : ''}" href="${link(query, { why: query.why === 'ghost' ? '' : 'ghost', shown: 0 })}"${query.why === 'ghost' ? ' aria-current="true"' : ''}>Possible ghost <span>${m.ghosts}</span></a></div>` : '';
  const intro = query.tab === 'for-you'
    ? `<p class="sub">${m.shownN ? `${plural(m.shownN, 'job')} matched your profile today.` : 'Nothing matched today.'} <a href="${link(query, { tab: 'filtered', shown: 0 })}">${m.hiddenN} more were filtered out</a>${top ? `, mostly ${top}` : ''}.</p>`
    : '<p class="sub">Every open job, and for the ones that did not make your list, the reason.</p>';
  const body = `<div class="board">
<header class="bh1"><div><h1>Jobs</h1>${intro}</div>
<form class="bsearch" method="get" action="/jobs" role="search"><input type="hidden" name="tab" value="${esc(query.tab)}">${query.why ? `<input type="hidden" name="why" value="${esc(query.why)}">` : ''}<label class="sr" for="bq">Search jobs</label><input id="bq" type="search" name="q" value="${esc(query.q)}" placeholder="Search title, company or place"><button class="cb" type="submit">Search</button></form></header>
<nav class="tabs2" aria-label="Which jobs">${tab('for-you', 'For you', m.shownN)}${tab('all', 'All open', m.total)}${tab('filtered', 'Filtered out', m.hiddenN)}</nav>
${whyChips}
${m.list.length ? `<div class="md"><div class="lcol"><ol class="jlist">${m.list.map((r, i) => item(r, i, now)).join('')}</ol>
${m.matching > m.list.length ? `<a class="cb more" href="${link(query, { shown: query.shown + PAGE })}">Show ${Math.min(PAGE, m.matching - m.list.length)} more</a>` : ''}</div>
<div class="dcol">${m.list.map((r, i) => pane(r, i, now)).join('')}</div></div>` : `<p class="empty2">No jobs here${query.q ? ` match “${esc(query.q)}”` : ''}.</p>`}
</div>`;
  return layout({ title: 'Jobs', active: '/jobs', status, nav, now, body, nonce, theme: 'clean', script: m.list.length ? BOARD_JS : '' });
}

// Wide screens: the list selects into the pane (arrow keys too); decisions post and update in place.
export const BOARD_JS = `(() => {
const md = document.querySelector('.md'); if (!md) return;
const wide = () => matchMedia('(min-width: 961px)').matches;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const items = [...md.querySelectorAll('.ji')], panes = [...md.querySelectorAll('.pane')];
let cur = 0;
function pick(i, focus) {
  if (i < 0 || i >= items.length || i === cur) return;
  items[cur].classList.remove('sel'); items[cur].querySelector('a').removeAttribute('aria-current');
  panes[cur].hidden = true;
  cur = i;
  items[i].classList.add('sel'); items[i].querySelector('a').setAttribute('aria-current', 'true');
  panes[i].hidden = false;
  if (!reduce) panes[i].animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.23,1,0.32,1)' });
  if (focus) items[i].querySelector('a').focus();
  items[i].scrollIntoView({ block: 'nearest' });
}
md.addEventListener('click', (e) => {
  const a = e.target.closest('a.jl'); if (!a || !wide() || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); pick(+a.dataset.i);
});
md.addEventListener('keydown', (e) => {
  if (!wide() || !e.target.closest('.jlist')) return;
  if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); pick(cur + 1, true); }
  if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); pick(cur - 1, true); }
});
const LABEL = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const DONE = { applied: 'Marked applied. It is in Applications now.', saved: 'Saved for later.', not_for_me: 'Passed. It moves to your Done list.' };
md.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b || b.disabled) return;
  const act = b.dataset.act, key = b.dataset.key, i = +b.dataset.i;
  const group = [...b.parentElement.querySelectorAll('button[data-act]')];
  // Pressing the decision that is already on clears it.
  const send = b.getAttribute('aria-pressed') === 'true' && act !== 'cleared' ? 'cleared' : act;
  for (const x of group) x.disabled = true;
  try {
    await post('/api/action', { key, action: send });
    const now = send === 'cleared' ? null : send;
    for (const x of group) {
      if (x.classList.contains('save')) { const on = now === 'saved'; x.dataset.act = on ? 'cleared' : 'saved'; x.textContent = on ? 'Saved' : 'Save'; x.setAttribute('aria-pressed', String(on)); }
      else x.setAttribute('aria-pressed', String(x.dataset.act === now));
    }
    const tag = md.querySelector('[data-tag="' + i + '"]');
    if (tag) { tag.textContent = now ? LABEL[now] : ''; tag.hidden = !now; }
    toast(now ? DONE[now] : 'Cleared.');
  } catch (err) { toast('Not saved: ' + err.message); }
  finally { for (const x of group) x.disabled = false; }
});
})();`;
