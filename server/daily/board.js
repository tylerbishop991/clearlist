// Jobs list selection, filtering, and links. The wide detail uses the standalone listing renderer.
import { esc, pageLayout as layout, daysAgo, places, plural, resultsStatus } from './render.js';
import { renderListing, passDialog, sightingAge, sightingLabel, sourceName, laterSourceFailure, sourceAvailability, LISTING_ACTIONS_JS } from './listing-view.js';

export const WHY = [
  ['experience', 'Experience asked', 'They want more years or a more senior title than you set.', (r) => /^(Years asked|Seniority):/i.test(r)],
  ['location', 'Location', 'Not in DFW or remote in the US.', (r) => /^location:/.test(r)],
  ['old', 'Listing age', 'The stored listing age is above your limit.', (r) => /^posted \d+ days ago$/.test(r)],
  ['role', 'Not your kind of role', 'The title or role family is outside your targets.', (r) => /^(title:|role family )/.test(r)],
  ['score', 'Match below your line', 'They pass every rule but score under your show line.', (r) => /^score \d+ is below \d+$/.test(r)],
  ['other', 'Other rules', 'Agencies, deal-breakers and your other switches.', () => true],
];
const WHY_IDS = new Set(WHY.map((w) => w[0]));
const GHOST_DAYS = 60;
const PAGE = 40;

/** The reasons a hidden job was held back, as WHY ids (a job can have several). */
export function whyOf(row) {
  if (row.status !== 'hidden') return [];
  const out = new Set();
  for (const r of row.reasons || []) {
    const hit = WHY.find(([, , , test]) => test(String(r)));
    if (hit) out.add(hit[0]);
  }
  if (!out.size) out.add('other');
  return [...out];
}

/** Existing listing signals: an older source date, matching copies, or a recorded reopening. */
export function ghostSigns(row, now) {
  const out = [];
  const age = daysAgo(row.posted_at, now);
  if (age != null && age >= GHOST_DAYS) out.push(`source date is ${age} days old`);
  if (row.copies > 1) out.push(`${row.copies} matching listings`);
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
    fresh: q.fresh === 'recent' ? 'recent' : 'all',
    job: /^[a-zA-Z0-9_-]{1,128}$/.test(q.job || '') ? q.job : '',
  };
}

/** Everything the page shows, from the board rows. Pure: easy to test. */
export function boardModel(rows, query, now) {
  const all = rows.filter((r) => !sourceAvailability(r)).map((r) => ({ ...r, why: whyOf(r), ghost: ghostSigns(r, now) }));
  const hidden = all.filter((r) => r.status === 'hidden');
  // Per reason: every job it held back, and the jobs it alone held back (loosen it and they come back).
  const reasons = WHY.map(([id, label, hint]) => {
    const hit = hidden.filter((r) => r.why.includes(id));
    return { id, label, hint, n: hit.length, only: hit.filter((r) => r.why.length === 1).length };
  }).filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
  const ghosts = all.filter((r) => r.ghost.length).length;
  const needle = query.q.toLowerCase();
  const matched = all.filter((r) => r.status === 'shown' && r.source_fit_ready !== 0);
  const recent = matched.filter((r) => {
    const age = sightingAge(r.last_seen_at, now);
    return age !== null && age <= 48;
  });
  const shown = query.fresh === 'recent' ? recent : matched;
  let list = query.tab === 'for-you' ? shown : query.tab === 'filtered' ? hidden : all;
  if (query.why === 'ghost') list = list.filter((r) => r.ghost.length);
  else if (query.why) list = list.filter((r) => r.why.includes(query.why));
  if (needle) list = list.filter((r) => `${r.title} ${r.company} ${r.location}`.toLowerCase().includes(needle));
  return {
    total: all.length, shownN: shown.length, allMatches: matched.length, recentN: recent.length, hiddenN: hidden.length,
    reasons, ghosts, list: list.slice(0, query.shown), matching: list.length,
  };
}

const PLACE = { dfw: 'DFW', remote_us: 'Remote, US', texas: 'Texas', us_other: 'Elsewhere in the US', remote_other: 'Remote, outside the US', non_us: 'Outside the US', unknown: 'Place unclear' };
const WHY_LABEL = Object.fromEntries(WHY.map(([id, label]) => [id, label]));
function boardSearch(query, over) {
  const q = { ...query, ...over };
  const params = new URLSearchParams();
  if (q.tab && q.tab !== 'for-you') params.set('tab', q.tab);
  if (q.why) params.set('why', q.why);
  if (q.q) params.set('q', q.q);
  if (q.shown && q.shown > PAGE) params.set('shown', q.shown);
  if (q.fresh === 'recent') params.set('fresh', q.fresh);
  if (q.job) params.set('job', q.job);
  return params.size ? `?${params}` : '';
}
export const jobsLink = (query, over = {}) => `/jobs${boardSearch(query, over)}`;
const jobLink = (key, query) => `/job/${encodeURIComponent(key)}${boardSearch(query, { job: key })}`;
const DECIDED = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };

/** One row of the list. The link opens the job page; on wide screens the script shows it in the pane instead. */
function item(r, i, selected, query, now) {
  const action = r.decision?.action ?? r.action;
  const sub = [esc(PLACE[r.loc_class] || places(r.location)), r.summary?.pay ? `<span class="pay">${esc(r.summary.pay)}</span>` : ''].filter(Boolean).join('<i aria-hidden="true">·</i>');
  const source = `${sourceName(r)} · ${sourceAvailability(r) || sightingLabel(r, now)}`;
  const status = r.fitNeedsRecheck ? '<span class="tg fit-pending">Fit needs re-checking</span>'
    : r.status === 'hidden' ? `<span class="tg">${esc(WHY_LABEL[r.why[0]] || 'Filtered')}</span>`
    : r.credited_skills?.length ? `<span class="ms"><b>${Math.round(Number(r.score) || 0)}</b><small>fit</small></span>` : '';
  return `<li class="ji${i === selected ? ' sel' : ''}" data-job-key="${esc(r.dedupe_key)}"><a class="jl" href="${esc(jobLink(r.dedupe_key, query))}" data-i="${i}"${i === selected ? ' aria-current="true"' : ''}>
  <span class="jm"><span class="jt">${esc(r.title)}</span><span class="jc">${esc(r.company)}<i aria-hidden="true">·</i>${sub}</span>
  <span class="jc listing-age">${esc(source)}${laterSourceFailure(r, now) ? '<span class="fit-pending">· Check failed</span>' : ''}</span></span>
  <span class="listing-row-tail">${status}<span class="tg you" data-tag="${i}"${DECIDED[action] ? '' : ' hidden'}>${DECIDED[action] || ''}</span></span></a></li>`;
}

/** The detail pane for one job: what it is, why it fits you, what to watch, what they ask, and the actions. */
function pane(r, i, selected, profile, query, now) {
  const decision = { ...r.decision, ...r.actionCapabilities, action: r.decision?.action ?? r.action, latestActionId: r.decision?.id };
  return `<article class="pane listing-view" id="pane-${i}" aria-labelledby="pt-${i}"${i === selected ? '' : ' hidden'}>
  ${renderListing({ job: r, match: r, summary: r.summary || undefined, profile, now, fitNeedsRecheck: r.fitNeedsRecheck, decision, headingId: `pt-${i}` })}
  <p class="full"><a data-detail-link href="${esc(jobLink(r.dedupe_key, query))}">Full posting, history and company →</a></p></article>`;
}

function filterEditor(screening) {
  const { current, catalog } = screening;
  if (!current || !catalog) return '';
  const search = current.search || current;
  const locations = search.eligibleLocations || screening.locations || [];
  const families = search.targetFamilies || [];
  const breaks = search.dealBreakers || [];
  const years = current.rejectRules?.yearsAbove || screening.years;
  const seniority = current.rejectRules?.seniority || screening.seniority;
  if (!years || !seniority) return '';
  const options = (entries) => (entries || []).map((entry) => typeof entry === 'string' ? { id: entry, label: entry.replaceAll('_', ' ') } : entry);
  const familyOptions = options(catalog.families).sort((a, b) => (families.includes(a.id) ? families.indexOf(a.id) : Infinity) - (families.includes(b.id) ? families.indexOf(b.id) : Infinity));
  const check = (condition) => condition ? ' checked' : '';
  return `<dialog class="listing-dialog" id="jobs-filter-dialog" aria-labelledby="jobs-filter-title"><form id="jobs-filter-form" data-baseline="${esc(screening.baseline || '')}">
    <h2 id="jobs-filter-title">Edit filters</h2>
    <p>Preview the effect on jobs already collected. Source checks run separately.</p>
    <fieldset><legend>Location</legend><div class="listing-choices">${options(catalog.locations).map(({ id, label }) => `<label><input type="checkbox" name="location" value="${esc(id)}"${check(locations.includes(id))}>${esc(label)}</label>`).join('')}</div></fieldset>
    <details class="listing-disclosure"><summary>Target roles and deal-breakers</summary>
    <fieldset><legend>Role priority</legend><p>Checked roles count in the order shown.</p><div id="jobs-role-families" class="listing-role-options">
      ${familyOptions.map(({ id, label }) => `<div><label><input type="checkbox" name="family" value="${esc(id)}"${check(families.includes(id))}>${esc(label)}</label><button class="ob" type="button" data-family-up aria-label="Move ${esc(label)} up">↑</button><button class="ob" type="button" data-family-down aria-label="Move ${esc(label)} down">↓</button></div>`).join('')}</div></fieldset>
    <label for="jobs-deal-breakers">Deal-breakers (one phrase per line)</label><textarea id="jobs-deal-breakers" name="dealBreakers" rows="3">${esc(breaks.join('\n'))}</textarea></details>
    <div class="listing-filter-grid"><div><label for="jobs-filter-years">Maximum required years</label><input id="jobs-filter-years" type="number" name="years" min="0" max="40" value="${esc(years.max)}" required><label class="listing-filter-check"><input type="checkbox" name="yearsEnabled"${check(years.enabled)}>Use this experience limit</label></div>
    <div><label for="jobs-filter-score">Minimum fit score</label><input id="jobs-filter-score" type="number" name="score" min="0" max="100" value="${esc(current.showAt ?? screening.showAt)}" required></div></div>
    <label class="listing-filter-check"><input type="checkbox" name="seniority"${check(seniority.enabled)}>Exclude configured senior roles</label>
    <div class="listing-impact" id="jobs-filter-impact" role="status" aria-live="polite">Checking results…</div>
    <p data-filter-error role="alert" hidden></p><div class="listing-dialog-actions"><a class="listing-more-settings" href="/settings">More screening options</a><button class="ob" type="button" data-filter-close>Cancel</button><button class="cb" type="submit" disabled>Save filters</button></div>
  </form></dialog>`;
}

function filterSummary({ locations, seniority, years, showAt }) {
  const locationsText = locations?.map((id) => id === 'remote_us' ? 'Remote (US)' : Object.hasOwn(PLACE, id) ? PLACE[id] : id).join(', ');
  const levels = seniority?.levels?.map((level) => level.charAt(0).toUpperCase() + level.slice(1)).join(', ');
  const seniorityText = seniority?.enabled ? `${levels} excluded` : seniority ? 'Seniority filter off' : 'Seniority filter unavailable';
  const yearsText = years?.enabled ? `${plural(years.max, 'year')} max required` : years ? 'No experience limit' : 'Experience limit unavailable';
  return [locationsText || (locations ? 'No eligible locations' : 'Locations unavailable'), seniorityText, yearsText, showAt == null ? '' : `Fit ${showAt}+`].filter(Boolean);
}

export function renderJobsBoard({ status, nav, now, nonce, model, query, profile, screening = {}, runDate = model.runDate }) {
  const m = model;
  const selected = Math.max(0, m.list.findIndex((r) => r.dedupe_key === query.job));
  const selectedKey = m.list[selected]?.dedupe_key || '';
  const values = filterSummary(screening);
  const saved = screening.scoredSettings;
  const applied = saved && filterSummary({ locations: saved.search?.eligibleLocations, seniority: saved.rejectRules?.seniority, years: saved.rejectRules?.yearsAbove, showAt: saved.showAt });
  const appliedText = applied && applied.join(' · ');
  const tab = (id, label, n) => `<a class="tab${query.tab === id ? ' on' : ''}" data-job-context href="${esc(jobsLink(query, { tab: id, why: '', shown: 0 }))}"${query.tab === id ? ' aria-current="page"' : ''}>${label} <span>${n}</span></a>`;
  const scope = (fresh, label) => `<a data-job-context href="${esc(jobsLink(query, { fresh, shown: 0 }))}"${(query.fresh || 'all') === fresh ? ' aria-current="true"' : ''}>${label}</a>`;
  const whyChips = query.tab !== 'for-you' && m.reasons.length ? `<div class="whyrow">${m.reasons.map((r) => `<a class="wc${query.why === r.id ? ' on' : ''}" data-job-context href="${esc(jobsLink(query, { why: query.why === r.id ? '' : r.id, shown: 0 }))}"${query.why === r.id ? ' aria-current="true"' : ''}>${esc(r.label)} <span>${r.n}</span></a>`).join('')}</div>` : '';
  const isRecent = query.tab === 'for-you' && query.fresh === 'recent';
  const count = query.tab === 'for-you' ? `${m.matching} ${m.matching === 1 ? 'match' : 'matches'}` : plural(m.matching, 'listing');
  const editor = filterEditor(screening);
  const body = `<div class="board">
<header class="bh1"><div class="jobs-heading"><h1>Jobs</h1><a class="decision-history-link" href="/history">Your decisions</a></div>
<form class="bsearch" method="get" action="/jobs" role="search">${query.tab !== 'for-you' ? `<input type="hidden" name="tab" value="${esc(query.tab)}">` : ''}${query.why ? `<input type="hidden" name="why" value="${esc(query.why)}">` : ''}${query.fresh === 'recent' ? '<input type="hidden" name="fresh" value="recent">' : ''}<input type="hidden" name="job" value="${esc(selectedKey)}"><label class="sr" for="bq">Search jobs</label><input id="bq" type="search" name="q" value="${esc(query.q)}" placeholder="Search title, company or place"><button class="cb" type="submit">Search</button></form></header>
<div class="jobs-screening"><strong>Current settings</strong><div class="screening-values">${values.map((value) => `<span>${esc(value)}</span>`).join('')}</div><a data-edit-filters href="/settings">Edit filters</a></div>
<nav class="tabs2" aria-label="Which jobs">${tab('for-you', 'For you', m.shownN)}${tab('all', 'All open', m.total)}${tab('filtered', 'Filtered out', m.hiddenN)}</nav>
<div class="jobs-result-controls"><div><strong>${count}</strong>${resultsStatus({ ...screening, runDate, now })}${editor && ['failed', 'pending'].includes(screening.matchState) ? '<button class="ob listing-retry" type="button" data-retry-filters>Retry re-check</button>' : ''}${appliedText && appliedText !== values.join(' · ') ? `<details class="listing-disclosure scored-controls"><summary>Filters used to score these results</summary><p>${esc(appliedText)}</p></details>` : ''}</div>
${query.tab === 'for-you' ? `<nav class="jobs-freshness" aria-label="Listing freshness">${scope('all', 'All matches')}${scope('recent', 'Seen in the last 48 hours')}</nav>` : ''}</div>
${whyChips}
${m.list.length ? `<div class="md"><div class="lcol"><ol class="jlist">${m.list.map((r, i) => item(r, i, selected, query, now)).join('')}</ol>
${m.matching > m.list.length ? `<a class="cb more" data-job-context href="${esc(jobsLink(query, { shown: query.shown + PAGE }))}">Show ${Math.min(PAGE, m.matching - m.list.length)} more</a>` : ''}</div>
<div class="dcol">${m.list.map((r, i) => pane(r, i, selected, profile, query, now)).join('')}</div></div>` : `<section class="jobs-empty"><h2>${isRecent ? 'No matches seen in the last 48 hours' : 'No jobs here'}</h2>${query.q ? `<p>No results for “${esc(query.q)}”. <a href="${esc(jobsLink(query, { q: '' }))}">Clear search</a></p>` : ''}${isRecent ? `<p><a href="${esc(jobsLink(query, { fresh: 'all' }))}">View all matches</a></p>` : ''}</section>`}
${passDialog()}
${editor}
</div>`;
  return layout({ title: 'Jobs', active: '/jobs', status, nav, now, body, nonce, theme: 'clean', script: `${BOARD_JS}\n${LISTING_ACTIONS_JS}\n${FILTER_JS}` });
}

// Wide screens: the list selects into the pane (arrow keys too); decisions post and update in place.
export const BOARD_JS = `(() => {
const md = document.querySelector('.md'); if (!md) return;
const wide = () => matchMedia('(min-width: 961px)').matches;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const items = [...md.querySelectorAll('.ji')], panes = [...md.querySelectorAll('.pane')];
let cur = Math.max(0, items.findIndex((item) => item.classList.contains('sel'))), animation;
function remember(anchor) {
  history.replaceState({ ...history.state, jobsScroll: scrollY }, '', location.href);
  store.set('clearlist.jobs-navigation', { search: new URL(anchor.href).search, scroll: scrollY });
}
addEventListener('pageshow', () => {
  const saved = store.get('clearlist.jobs-navigation');
  const back = saved?.search === location.search ? saved.scroll : history.state?.jobsScroll;
  if (Number.isFinite(back)) scrollTo(0, back);
});
reduce.addEventListener('change', () => { if (reduce.matches) animation?.cancel(); });
function pick(i, focus) {
  if (i < 0 || i >= items.length || i === cur) return;
  items[cur].classList.remove('sel'); items[cur].querySelector('a').removeAttribute('aria-current');
  panes[cur].hidden = true;
  cur = i;
  items[i].classList.add('sel'); items[i].querySelector('a').setAttribute('aria-current', 'true');
  panes[i].hidden = false;
  const address = new URL(location.href), key = items[i].dataset.jobKey;
  address.searchParams.set('job', key);
  history.replaceState(history.state, '', address);
  const field = document.querySelector('.bsearch [name="job"]'); if (field) field.value = key;
  animation?.cancel();
  if (!reduce.matches) animation = panes[i].animate([{ opacity: .4, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: 'ease-out' });
  if (focus) items[i].querySelector('a').focus();
  items[i].scrollIntoView({ block: 'nearest' });
}
document.querySelector('.board').addEventListener('click', (e) => {
  const anchor = e.target.closest('a'); if (!anchor || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (anchor.matches('[data-job-context]') && items[cur]) {
    const address = new URL(anchor.href); address.searchParams.set('job', items[cur].dataset.jobKey); anchor.href = address;
  }
  if (!anchor.matches('a.jl, [data-detail-link]')) return;
  if (!anchor.matches('a.jl') || !wide()) { remember(anchor); return; }
  e.preventDefault(); pick(+anchor.dataset.i, true);
});
md.addEventListener('keydown', (e) => {
  if (!wide() || !e.target.closest('a.jl')) return;
  if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); pick(cur + 1, true); }
  if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); pick(cur - 1, true); }
});
})();`;

const FILTER_JS = String.raw`(() => {
const editor = document.querySelector('#jobs-filter-dialog');
const opener = document.querySelector('[data-edit-filters]');
if (!editor || !opener) return;
const form = editor.querySelector('form'), impact = form.querySelector('#jobs-filter-impact');
const familyList = form.querySelector('#jobs-role-families'), familyOrder = [...familyList.children];
const error = form.querySelector('[data-filter-error]'), submit = form.querySelector('[type="submit"]');
const close = form.querySelector('[data-filter-close]');
let timer, controller, generation = 0, saving = false, baseline = null;
function draft() {
  const data = new FormData(form);
  return { showAt: Number(data.get('score')),
    rejectRules: { seniority: { enabled: data.has('seniority') }, yearsAbove: { enabled: data.has('yearsEnabled'), max: Number(data.get('years')) } },
    search: { eligibleLocations: data.getAll('location'), targetFamilies: data.getAll('family'), dealBreakers: data.get('dealBreakers').split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean) } };
}
async function request(url, body, signal) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) throw Object.assign(new Error(result.error || 'The request could not be confirmed. Try again.'), { status: response.status });
  return result;
}
function resultList(title, current, next) {
  const row = document.createElement('p'); row.textContent = title + ' ' + current + ' → ' + next; impact.append(row);
}
function candidates(title, rows) {
  if (!rows.length) return;
  const p = document.createElement('p'); p.textContent = title + ' ' + rows.map((row) => row.title + (row.company ? ' · ' + row.company : '')).join('; '); impact.append(p);
}
function schedule() {
  clearTimeout(timer); controller?.abort(); baseline = null; submit.disabled = true;
  const version = ++generation;
  if (!form.checkValidity()) { impact.textContent = 'Complete the filter fields to see the result changes.'; return; }
  const values = draft();
  if (!values.search.eligibleLocations.length || !values.search.targetFamilies.length) {
    impact.textContent = 'Choose at least one location and one role to preview results.'; return;
  }
  impact.textContent = 'Checking results…';
  timer = setTimeout(async () => {
    controller = new AbortController();
    try {
      const data = await request('/api/settings/preview', values, controller.signal);
      if (version !== generation || !editor.open) return;
      baseline = data.baseline;
      impact.textContent = '';
      resultList('All matches', data.counts.current.shown, data.counts.preview.shown);
      if (Number.isInteger(data.counts.current.recent) && Number.isInteger(data.counts.preview.recent)) resultList('Seen in the last 48 hours', data.counts.current.recent, data.counts.preview.recent);
      candidates('Added', data.added || []); candidates('Removed', data.removed || []);
      if (Number.isInteger(data.candidateCount)) { const scope = document.createElement('p'); scope.textContent = 'Compared on ' + data.candidateCount + ' collected jobs.'; impact.append(scope); }
      submit.disabled = !baseline;
    } catch (err) {
      if (version !== generation || err.name === 'AbortError') return;
      impact.textContent = err.message;
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'ob'; retry.textContent = 'Retry preview'; retry.addEventListener('click', schedule, { once: true }); impact.append(' ', retry);
    }
  }, 170);
}
function reloadWithSummary(summary) {
  store.set('clearlist.filter-return', { summary, scroll: scrollY }); location.reload();
}
const returned = store.get('clearlist.filter-return');
if (returned) {
  opener.focus({ preventScroll: true });
  scrollTo(0, returned.scroll);
  toast(returned.summary);
}
opener.addEventListener('click', (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault(); familyList.append(...familyOrder); form.reset(); error.hidden = true; editor.showModal(); form.elements.years.focus(); schedule();
});
form.addEventListener('input', () => { error.hidden = true; schedule(); });
form.addEventListener('click', (event) => {
  const move = event.target.closest('[data-family-up], [data-family-down]');
  if (!move) return;
  const row = move.parentElement;
  if (move.hasAttribute('data-family-up')) { if (row.previousElementSibling) row.before(row.previousElementSibling); }
  else if (row.nextElementSibling) row.after(row.nextElementSibling);
  move.focus(); error.hidden = true; schedule();
});
editor.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
close.addEventListener('click', () => { if (!saving) editor.close(); });
editor.addEventListener('close', () => { clearTimeout(timer); controller?.abort(); generation++; opener.focus(); });
form.addEventListener('submit', async (event) => {
  event.preventDefault(); if (saving || !baseline) return;
  saving = true; close.disabled = true; submit.disabled = true; submit.textContent = 'Saving filters…'; error.hidden = true;
  try {
    const result = await request('/api/settings', { ...draft(), baseline });
    reloadWithSummary(result.warning || 'Filters saved and results re-checked.');
  } catch (err) {
    saving = false; close.disabled = false; submit.textContent = 'Save filters';
    error.textContent = err.message; error.hidden = false;
    if (err.status === 409) schedule(); else submit.disabled = false;
  }
});
document.querySelector('[data-retry-filters]')?.addEventListener('click', async (event) => {
  const button = event.currentTarget; button.disabled = true; button.textContent = 'Re-checking…';
  try { const result = await request('/api/settings', {}); reloadWithSummary(result.warning || 'Results re-checked.'); }
  catch (err) { toast(err.message); button.disabled = false; button.textContent = 'Retry re-check'; button.focus(); }
});
})();`;
