// Jobs, the clean board: a calm list of every open job (Wellfound-like rows) beside a personal
// panel that explains, for this person, why jobs did not reach Today: experience, place, age or
// ghost signs, role, score. Each reason is a filter on the list.
import { SETUP_CSS } from './setup.js';
import { esc, safeUrl, monogram, pageLayout as layout, daysAgo, places, plural, shorten, SVG, evidence, reasonText, LEARN_JS } from './render.js';
import { localDate } from '../matching/run.js';
import { findTools } from '../resume/checks.js';

/** The skill a requirement names that you could add as a fact (a known tool), or null: a degree or "good communication" isn't one. */
const skillIn = (text) => findTools(String(text || ''))[0]?.canon || null;

export const WHY = [
  ['experience', 'Experience asked', 'They want more years or a more senior title than you set.', (r) => /^(Years asked|Seniority):/i.test(r)],
  ['location', 'Location', 'Not in DFW or remote in the US.', (r) => /^location:/.test(r)],
  ['old', 'Posted too long ago', 'Older than your limit; often stale or ghost listings.', (r) => /^posted \d+ days ago$/.test(r)],
  ['role', 'Not your kind of role', 'The title or role family is outside your targets.', (r) => /^(title:|role family )/.test(r)],
  ['score', 'Match below your line', 'They pass every rule but score under your show line.', (r) => /^score \d+ is below \d+$/.test(r)],
  ['other', 'Other rules', 'Agencies, deal-breakers and your other switches.', () => true],
];
const WHY_IDS = new Set(WHY.map((w) => w[0]));
export const AGE_BUCKETS = [[1, '24h'], [3, '3d'], [7, '7d'], [14, '14d'], [30, '30d']];
const AGE_DAYS = new Set(AGE_BUCKETS.map(([d]) => d));

export function ageCountsOf(rows, now) {
  const counts = { all: rows.length, 1: 0, 3: 0, 7: 0, 14: 0, 30: 0 };
  for (const r of rows) {
    const a = r.ageDays !== undefined ? r.ageDays : daysAgo(r.posted_at || r.first_seen_at, now);
    if (a == null) continue;
    for (const [d] of AGE_BUCKETS) if (a <= d) counts[d] += 1;
  }
  return counts;
}
const PAGE = 40;
// Listing check thresholds. A weak sign alone is only a fact; one strong sign or two weak ones
// make "Check before applying". Clearlist's own missed reads never count: only a board that is
// failing, and has been for a few days, says the job could not be confirmed.
// The posting's apply link must have been checked live within todayCheckHours for Today to rank it
// first (the daily run checks every job on the list), and within boardCheckHours on Jobs (the run
// checks the rest of the board as time allows, oldest check first). Older or failed checks are a
// strong sign.
export const LISTING = { weakDays: 30, strongDays: 45, unconfirmedDays: 3, todayCheckHours: 36, boardCheckHours: 96 };

/** Was the posting's apply link checked live within the last `hours`? */
export function checkedWithin(row, now, hours = LISTING.todayCheckHours) {
  if (row.check_state !== 'live' || !row.checked_at) return false;
  const age = Date.parse(now) - Date.parse(row.checked_at);
  return Number.isFinite(age) && age <= hours * 3600000;
}
const lowerFirst = (s) => String(s).charAt(0).toLowerCase() + String(s).slice(1);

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

/**
 * Is this listing likely still taking applications? From the employer's posted date, reposts and
 * long reopenings, and whether its board has been failing (see listingSignals). Returns
 * { check: [...signs] } when the job should be checked before applying (else check is []), and
 * `note`: a lone weak sign, shown as a plain fact.
 */
export function listingCheck(row, now, { freshHours = LISTING.boardCheckHours } = {}) {
  const strong = [];
  const weak = [];
  const age = daysAgo(row.posted_at, now);
  if (age != null && age >= LISTING.strongDays) strong.push(`posted ${age} days ago`);
  else if (age != null && age >= LISTING.weakDays) weak.push(`posted ${age} days ago`);
  const reposts = Number(row.reposts) || 0;
  if (reposts) (reposts >= 2 ? strong : weak).push(`reposted ${reposts === 1 ? 'once' : `${reposts} times`} in 90 days`);
  if (Number(row.long_reopens) > 0) strong.push('taken down for a week or more, then put back up');
  const unconfirmed = daysAgo(row.last_seen_at, now);
  if ((row.board_status === 'error' || row.board_status === 'retired') && unconfirmed != null && unconfirmed >= LISTING.unconfirmedDays) {
    strong.push(`not confirmed since ${new Date(row.last_seen_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: Clearlist could not read the employer's job board`);
  }
  // The apply link itself (server/sourcing/liveness.js): a check that could not tell, or none recent.
  if (row.check_state === 'unverified') strong.push(`Clearlist could not confirm the posting is still up: ${lowerFirst(row.check_reason || 'the check did not finish')}`);
  else if (!checkedWithin(row, now, freshHours)) strong.push(row.checked_at ? `the posting has not been checked since ${new Date(row.checked_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'the posting has not been checked yet');
  const check = strong.length || weak.length >= 2 ? [...strong, ...weak] : [];
  return { check, note: check.length ? null : (weak[0] || null) };
}

export function boardQuery(params) {
  const q = Object.fromEntries(params);
  const d = Number(q.days);
  return {
    tab: ['for-you', 'filtered', 'all'].includes(q.tab) ? q.tab : 'for-you',
    why: WHY_IDS.has(q.why) ? q.why : (q.why === 'ghost' ? 'ghost' : ''),
    q: String(q.q || '').trim().slice(0, 120),
    shown: Math.max(PAGE, Math.min(2000, Math.floor(Number(q.shown)) || PAGE)),
    days: AGE_DAYS.has(d) ? d : 0,
    sort: q.sort === 'new' ? 'new' : 'match',
  };
}

/** Everything the page shows, from the board rows. Pure: easy to test. */
export function boardModel(rows, query, now) {
  const all = rows.map((r) => {
    const c = listingCheck(r, now);
    const ageDays = daysAgo(r.posted_at || r.first_seen_at, now);
    return { ...r, why: whyOf(r), ghost: c.check, listingNote: c.note, ageDays };
  });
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
  const ageCounts = ageCountsOf(list, now);
  if (query.days > 0) list = list.filter((r) => r.ageDays != null && r.ageDays <= query.days);
  if (query.sort === 'new') list = [...list].sort((a, b) => (a.ageDays ?? 9999) - (b.ageDays ?? 9999) || (Number(b.score) || 0) - (Number(a.score) || 0));
  return {
    total: all.length, shownN: all.filter((r) => r.status === 'shown').length, hiddenN: hidden.length,
    reasons, ghosts, ageCounts, all, list: list.slice(0, query.shown), matching: list.length,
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
  if (q.days > 0) parts.push(`days=${encodeURIComponent(q.days)}`);
  if (q.sort && q.sort !== 'match') parts.push(`sort=${encodeURIComponent(q.sort)}`);
  if (q.shown && q.shown > PAGE) parts.push(`shown=${q.shown}`);
  return `/jobs${parts.length ? `?${parts.join('&')}` : ''}`;
};

function dateFilterBar({ hrefFor, days = 0, sort = 'match', ageCounts = null }) {
  if (!ageCounts) return '';
  const chip = (d, label, count) => `<a class="wc${days === d ? ' on' : ''}" href="${esc(hrefFor({ days: d }))}"${days === d ? ' aria-current="true"' : ''}>${esc(label)} <span>${count}</span></a>`;
  const sortChip = (s, label) => `<a class="wc${sort === s ? ' on' : ''}" href="${esc(hrefFor({ sort: s }))}"${sort === s ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  return `<div class="daterow" role="group" aria-label="Posted date and sort">${chip(0, 'All', ageCounts.all)}${AGE_BUCKETS.map(([d, l]) => chip(d, l, ageCounts[d] ?? 0)).join('')}<span class="dsep" aria-hidden="true"></span>${sortChip('match', 'Best match')}${sortChip('new', 'Newest first')}</div>`;
}
/** Score band: class, word, ring colour, number colour (Signal: colour only where it means something). */
const bandOf = (n) => (n >= 80 ? { cls: 'hi', word: 'Strong match', ring: '#1FA873', fg: '#0B6A47' } : n >= 65 ? { cls: 'mid', word: 'Good match', ring: '#5B97F2', fg: '#1D4FB0' } : { cls: 'lo', word: 'Fair match', ring: '#F0A35E', fg: '#8A4306' });
const DECIDED = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const ago = (d) => (d == null ? '' : d === 0 ? 'today' : `${d}d ago`);
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function ring(score, size, stroke) {
  const n = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, b = bandOf(n);
  return `<svg class="ring2" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#E9ECF0" stroke-width="${stroke}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${b.ring}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${((c * n) / 100).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}
/** "ask: you have evidence" lines from the matcher, split. */
const evOf = (line) => { const s = String(line); const i = s.indexOf(': you have '); return i < 0 ? { ask: s, have: '' } : { ask: s.slice(0, i).replace(/\.$/, ''), have: s.slice(i + 11) }; };
/** Skills named in the posting, marked when they are on your profile. */
const skillsOf = (r, mine) => (r.summary?.skills || []).map((k) => ({ name: k, have: mine.has(String(k).toLowerCase()) }));

/**
 * Every requirement with an honest status. Supported: your profile has evidence (or, for years, the years).
 * Partial: the matcher flagged it as partly met (a degree, say). Not evidenced: nothing on your profile shows it yet.
 */
export function requirementsOf(r, years, claims = []) {
  const said = new Set(claims.map((c) => norm(c)));
  const evs = (r.shown_because || []).map(evOf);
  const out = [];
  for (const m of (r.summary?.mustHave || []).slice(0, 8)) {
    const text = String(m).replace(/\.$/, '');
    if (/\b\d+\+?\s*(years?|yrs)\b/i.test(m) && years != null) {
      const ask = Number((/(\d+)\s*(?:\+|(?:-|–|to)\s*\d+)?\s*(?:years?|yrs)/i.exec(m) || [])[1]);
      out.push({ text, st: ask && years >= ask ? 'sup' : 'part', note: `You list ${years} years` });
      continue;
    }
    const e = evs.find((x) => { const a = norm(x.ask), b = norm(m); return a && b && (a === b || a.includes(b) || b.includes(a)); });
    out.push(e ? { text, st: 'sup', note: e.have, quote: true } : said.has(norm(text)) ? { text, st: 'sup', note: 'You said you have this', claimed: true } : { text, st: 'none', note: 'Nothing on your profile mentions this yet' });
  }
  // Evidence for asks the summary did not list as must-haves still counts.
  for (const e of evs) if (!out.some((o) => o.quote && o.note === e.have && norm(o.text) === norm(e.ask))) {
    if (!out.some((o) => norm(o.text) === norm(e.ask))) out.push({ text: e.ask, st: 'sup', note: e.have, quote: true });
  }
  for (const w of r.watch_out || []) {
    if (!/^partial:/i.test(w)) continue;
    const text = w.replace(/^partial:\s*/i, '').replace(/\.$/, '');
    out.push({ text, st: 'part', note: /degree/i.test(text) ? (r.equiv ? 'They accept equivalent experience' : 'The posting does not mention equivalent experience') : 'Partly met' });
  }
  return out;
}

/** One row of the list. The link opens the job page; on wide screens the script shows it in the pane instead. */
function item(r, i, now, mine) {
  const mg = monogram(r.company);
  const n = Math.round(Number(r.score) || 0);
  const b = bandOf(n);
  const posted = daysAgo(r.posted_at || r.first_seen_at, now);
  const sk = skillsOf(r, mine).slice(0, 8);
  const pay = r.summary?.pay;
  return `<li class="ji${i === 0 ? ' sel' : ''} b-${b.cls}"><a class="jl" href="/job/${esc(encodeURIComponent(r.dedupe_key))}" data-i="${i}"${i === 0 ? ' aria-current="true"' : ''}>
<span class="lg" aria-hidden="true">${esc(mg.letters)}</span>
<span class="jm"><span class="jt">${esc(r.title)}</span><span class="jc">${esc(r.company)}<i aria-hidden="true">·</i>${esc(PLACE[r.loc_class] || places(r.location))}${pay ? `<i aria-hidden="true">·</i><em>${esc(pay)}</em>` : ''}</span>
<span class="dots">${sk.length ? `<span class="dd" aria-hidden="true">${sk.map((s) => `<i${s.have ? ' class="h"' : ''}></i>`).join('')}</span><small>${sk.filter((s) => s.have).length}/${sk.length} skills${posted != null ? ` · ${esc(ago(posted))}` : ''}</small>` : `<small>${posted != null ? esc(`Posted ${ago(posted)}`) : ''}</small>`}</span>
<span class="tgs"><span class="tg you" data-tag="${i}"${r.action ? '' : ' hidden'}>${r.action ? DECIDED[r.action] || '' : ''}</span>${r.ghost.length ? '<span class="tg ghost">Check before applying</span>' : ''}${r.status !== 'shown' ? `<span class="tg">${esc(WHY_LABEL[r.why[0]] || 'Filtered')}</span>` : ''}</span></span>
<span class="rg">${ring(n, 44, 5)}<b class="f-${b.cls}">${n}</b><span class="sr">match ${n} of 100</span></span></a></li>`;
}

/** The detail: verdict and actions, the gap, the score, the evidence table, how to apply, and plain facts. */
const RQ_COMPACT = 6; // requirements shown on Today; the rest are a click away
// Beside Apply: which base résumé to send (the best fit chosen, or the nearest when none fits), and
// one button that tailors it for this posting and downloads it. Pressing "I applied" afterwards records it as sent.
function resumePick(r, i, ctx, part) {
  const p = r.pick;
  if (!p || !ctx.bases?.length) return '';
  const href = `/job/${esc(encodeURIComponent(r.dedupe_key))}#resume`;
  if (!String(r.description || '').trim()) return `<p class="vres">Résumé to send: <a href="${href}">${esc(p.name)}</a>${p.fits ? '' : ' (nearest; none fits closely)'}</p>`;
  const id = `res-${part}-${i}`;
  const opts = ctx.bases.map((b) => `<option value="${esc(b.id)}" data-name="${esc(b.name)}"${b.id === p.id ? ' selected' : ''}>${esc(b.name)}${b.id === p.id ? (p.fits ? ' (best fit)' : ' (nearest)') : ''}</option>`).join('');
  return `<div class="vres rpick"><label for="${id}">Résumé to send</label><select id="${id}" data-res-base>${opts}</select><button type="button" class="ob" data-res-tailor data-key="${esc(r.dedupe_key)}" title="Re-orders your approved lines for this posting, then downloads it (a few seconds)">Tailor and download</button><a href="${href}">See what changes</a></div>`;
}

// Today's résumé hub, beside the card on wide screens: the résumé the card's picker will send, the
// matcher's verdict and why, and that résumé tuned for this posting (filled in by the page script
// from /api/tune/brief, and again whenever the picker changes).
const HUB_VERDICT = { apply: 'Good fit', 'apply with gaps': 'Fits, with gaps', skip: 'Nearest; a stretch', 'no track': 'Nearest; no close fit' };
function resumeHub(r, i, ctx) {
  const p = r.pick;
  if (!p || !ctx.bases?.length) return '';
  const canTune = Boolean(String(r.description || '').trim());
  return `<section class="tile rhub" data-hub data-i="${i}"${canTune ? ' data-can' : ''} data-key="${esc(r.dedupe_key)}" data-base="${esc(p.id)}" aria-labelledby="rh-${i}"><small id="rh-${i}">Résumé for this job</small>
<p class="rhn"><b data-hub-name>${esc(p.name)}</b><span class="rhv ${esc(p.verdict.replace(/ /g, '-'))}">${esc(HUB_VERDICT[p.verdict] || p.verdict)}</span></p>
${p.why?.length ? `<ul class="rhwhy">${p.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
<p class="rhnote" data-hub-picked hidden>Your pick. The matcher recommends ${esc(p.name)} for this job; pick it again to see why.</p>
<div class="rhtune" data-hub-tune aria-live="polite">${canTune ? '<p class="rhnote">Tuning…</p>' : '<p class="rhnote">This posting has no description saved, so it cannot be tuned here. Open the job to paste it.</p>'}</div>
<a class="rhopen" href="/job/${esc(encodeURIComponent(r.dedupe_key))}#resume">Open the full tuned résumé</a></section>`;
}

// compact (Today): the score joins the header, posted and pay join the company line, at most six
// requirements show, and the tiles the job page already has (prepare, posted, pay, company) stay there.
function pane(r, i, now, ctx, { compact = false, part = 'main' } = {}) {
  const s = r.summary || { skills: [], mustHave: [], flags: [] };
  const mg = monogram(r.company);
  const n = Math.round(Number(r.score) || 0);
  const b = bandOf(n);
  const posted = daysAgo(r.posted_at || r.first_seen_at, now);
  const url = r.url ? esc(safeUrl(r.url)) : '';
  const key = esc(r.dedupe_key);
  const sk = skillsOf(r, ctx.mine);
  const reqs = requirementsOf(r, ctx.years, ctx.claims || []);
  const count = (st) => reqs.filter((q) => q.st === st).length;
  const sup = reqs.filter((q) => q.st === 'sup' && q.quote);
  const gap = reqs.find((q) => q.st === 'part') || reqs.find((q) => q.st === 'none');
  const shown = r.status === 'shown';
  const warn = [...(r.watch_out || []).filter((w) => !/^partial:/i.test(w)), ...(s.flags || [])];
  const reasons = [];
  if (sup[0]) reasons.push(`They ask for ${sup[0].text.charAt(0).toLowerCase()}${sup[0].text.slice(1)}. You have ${sup[0].note}.`);
  if (sk.length) reasons.push(sk.every((x) => x.have) ? `All ${sk.length} skills named in the posting are on your profile` : `${sk.filter((x) => x.have).length} of the ${sk.length} skills named in the posting are on your profile`);
  else if (sup[1]) reasons.push(`They ask for ${sup[1].text.charAt(0).toLowerCase()}${sup[1].text.slice(1)}. You have ${sup[1].note}.`);
  const headline = !shown ? 'Filtered out of your Today.' : n >= 80 ? 'Strong fit. Worth a tailored application.' : n >= 65 ? 'Good fit. Worth applying.' : 'Possible fit. Check the gaps first.';
  const verdict = shown
    ? `<div class="tile s2 verdict v-${b.cls}"><small>Fit</small><p class="vt">${headline}</p>${r.ghost?.length ? `<p class="lchk"><b>Check before applying:</b> ${esc(r.ghost.join('; '))}. Open the posting and make sure it is still taking applications before you tailor anything.</p>` : ''}${reasons.length ? `<ul>${reasons.slice(0, 2).map((x) => `<li>✓ ${esc(shorten(x, 170))}</li>`).join('')}</ul>` : ''}
<div class="vb" role="group" aria-label="Decide">${url ? `<a class="go" href="${url}" target="_blank" rel="noopener noreferrer">Apply on their site ↗</a>` : ''}<button type="button" class="ob" data-act="applied" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'applied'}">I applied</button><button type="button" class="ob save" data-act="${r.action === 'saved' ? 'cleared' : 'saved'}" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'saved'}">${r.action === 'saved' ? 'Saved' : 'Save'}</button><button type="button" class="ob quiet" data-act="not_for_me" data-key="${key}" data-i="${i}" aria-pressed="${r.action === 'not_for_me'}">Not for me</button><button type="button" class="ob quiet" data-gone="${key}" data-i="${i}" aria-pressed="false" title="Report that the employer took this posting down (x)">Posting gone</button></div>${resumePick(r, i, ctx, part)}</div>`
    : `<div class="tile s2 verdict v-off"><small>Fit</small><p class="vt">${headline}</p><ul>${(r.reasons || []).slice(0, 3).map((x) => `<li>${esc(reasonText(x))}</li>`).join('')}</ul>${url ? `<div class="vb"><a class="go" href="${url}" target="_blank" rel="noopener noreferrer">View posting ↗</a></div>` : ''}</div>`;
  const gapTile = gap
    ? `<div class="tile gapt"><small>Gap to address</small><p class="t2">${esc(shorten(gap.text, 70))}</p><p class="cap">${esc(gap.note)}.${gap.st === 'part' && /degree/i.test(gap.text) && ctx.years ? ` Your profile shows ${ctx.years} years of hands-on work; say so plainly.` : ''}</p></div>`
    : `<div class="tile gapt none"><small>Gaps</small><p class="t2">None found</p><p class="cap">Everything this posting asks for that we could read is backed by your profile.</p></div>`;
  const rank = ctx.rank.get(r.dedupe_key);
  const match = `<div class="tile matcht"><small>Match</small><div class="sm"><b class="f-${b.cls}">${n}</b>${rank ? `<span>#${rank} of ${ctx.shownN} today</span>` : ''}</div>${compact ? '' : '<p class="cap">How much of what this posting asks for your profile backs up, plus place and recency.</p>'}</div>`;
  const evid = reqs.length ? `<div class="tile s4 evid"><div class="eh"><small>What they ask, and your evidence</small><div class="tally"><span class="t sup">${count('sup')} supported</span>${count('part') ? `<span class="t part">${count('part')} partial</span>` : ''}${count('none') ? `<span class="t none">${count('none')} not evidenced</span>` : ''}</div></div>
<div class="bar" aria-hidden="true">${reqs.map((q) => `<i class="${q.st}"></i>`).join('')}</div>
<ol class="rq">${reqs.map((q) => `<li class="${q.st}"><span class="st">${{ sup: 'Supported', part: 'Partial', none: 'Not evidenced' }[q.st]}</span><div><b>${esc(shorten(q.text, 150))}</b><p>${q.quote ? `“${esc(shorten(q.note, 120))}”` : esc(q.note)}</p>${ctx.claimable && q.st === 'none' && skillIn(q.text) ? `<div class="rqclaim"><a class="ob" href="/resumes/add-skill?term=${encodeURIComponent(skillIn(q.text))}&amp;back=%2F">I have this</a></div>` : ''}</div></li>`).slice(0, compact ? RQ_COMPACT : Infinity).join('')}</ol>
${compact && reqs.length > RQ_COMPACT ? `<p class="cap rqmore"><a href="/job/${key}">${reqs.length - RQ_COMPACT} more on the full posting</a></p>` : ''}
${compact ? '' : '<p class="cap">“Not evidenced” means your profile doesn\'t show it yet, not that you can\'t do it.</p>'}</div>` : '';
  const prep = shown && (sup[0] || gap) ? `<div class="tile s2 prep"><small>For your application</small><div class="pp">${sup[0] ? `<div><b>Lead with</b><p>“${esc(shorten(sup[0].note, 110))}”, the evidence that covers the most of what they ask.</p></div>` : ''}${gap ? `<div><b>Address</b><p>${esc(shorten(gap.text, 80))}: ${esc(gap.note.charAt(0).toLowerCase() + gap.note.slice(1))}.</p></div>` : ''}</div></div>` : '';
  const postedT = `<div class="tile factt"><small>Posted</small><p class="t2 dot ok">${posted != null ? (posted === 0 ? 'Today' : `${posted} days ago`) : 'Unknown'}</p><p class="cap">${r.deadline ? 'The posting mentions a closing date.' : 'The posting gives no closing date.'}</p></div>`;
  const payT = `<div class="tile factt"><small>Pay</small><p class="t2 dot${s.pay ? ' ok' : ''}">${s.pay ? esc(s.pay) : 'Not listed'}</p><p class="cap">${s.pay ? 'As listed in the posting.' : ctx.market ? `For reference: DFW postings that list pay (${ctx.market.n}, all roles) have a median of $${Math.round(ctx.market.median / 1000)}k.` : ''}</p></div>`;
  const open = ctx.openByCo.get(r.company);
  const co = `<div class="tile s4 co"><small>Company</small><span><b>${esc(r.company)}</b>${open ? ` · ${open} open role${open === 1 ? '' : 's'} here` : ''}</span>${r.employer_slug ? `<a href="/company/${esc(encodeURIComponent(r.employer_slug))}">Company page →</a>` : ''}</div>`;
  const warnT = warn.length ? `<div class="tile s4 warnt"><small>Heads up</small><ul>${warn.slice(0, 3).map((w) => `<li>${esc(shorten(w, 160))}</li>`).join('')}</ul></div>` : '';
  // Today's right column carries the gap and heads-up beside the job; narrow screens keep them in the card (.inl).
  if (part === 'side') return `<div class="tdside" data-i="${i}"${i === 0 ? '' : ' hidden'}>${resumeHub(r, i, ctx)}${gapTile}${warnT}</div>`;
  const inl = (html) => (compact ? html.replace('class="tile ', 'class="tile inl ') : html);
  return `<article class="pane" id="pane-${i}" aria-labelledby="pt-${i}"${i === 0 ? '' : ' hidden'}>
<header class="ph"><span class="lg big" aria-hidden="true">${esc(mg.letters)}</span><div class="pt"><h2 id="pt-${i}">${compact ? `<a href="/job/${key}" title="Full posting and history">${esc(r.title)}</a>` : esc(r.title)}</h2>
<p class="pco">${esc(r.company)} · ${esc(places(r.location))}${s.setup ? ` · ${esc(s.setup)}` : ''}${compact ? ` · Posted ${posted == null ? 'date unknown' : posted === 0 ? 'today' : `${posted} days ago`} · ${s.pay ? `<span class="pay">${esc(s.pay)}</span>` : 'Pay not listed'}${/^reposted/.test(r.listingNote || '') ? ` · ${esc(r.listingNote.charAt(0).toUpperCase() + r.listingNote.slice(1))}` : ''}` : ''}</p></div>${compact ? `<div class="phm" aria-label="Match ${n} of 100${rank ? `, number ${rank} of ${ctx.shownN} today` : ''}"><b class="f-${b.cls}" aria-hidden="true">${n}</b><span aria-hidden="true">match${rank ? `<br>#${rank} of ${ctx.shownN}` : ''}</span></div>` : ''}</header>
<div class="bento">${verdict}${inl(gapTile)}${compact ? '' : match}${evid}${inl(warnT)}${compact ? '' : `${prep}${postedT}${payT}${co}`}</div>
${compact ? '' : `<p class="full"><a href="/job/${key}">Full posting and history →</a></p>`}
</article>`;
}

export function renderJobsBoard({ status, nav, now, nonce, model, query }) {
  const m = model;
  const top = m.reasons.slice(0, 2).map((r) => `${esc(r.label.toLowerCase())} (${r.n})`).join(' and ');
  const tab = (id, label, n) => `<a class="tab${query.tab === id ? ' on' : ''}" href="${link(query, { tab: id, why: '', shown: 0 })}"${query.tab === id ? ' aria-current="page"' : ''}>${label} <span>${n}</span></a>`;
  const whyChips = query.tab !== 'for-you' ? `<div class="whyrow">${m.reasons.map((r) => `<a class="wc${query.why === r.id ? ' on' : ''}" href="${link(query, { why: query.why === r.id ? '' : r.id, shown: 0 })}"${query.why === r.id ? ' aria-current="true"' : ''}>${esc(r.label)} <span>${r.n}</span></a>`).join('')}<a class="wc${query.why === 'ghost' ? ' on' : ''}" href="${link(query, { why: query.why === 'ghost' ? '' : 'ghost', shown: 0 })}"${query.why === 'ghost' ? ' aria-current="true"' : ''}>Check before applying <span>${m.ghosts}</span></a></div>` : '';
  const intro = query.tab === 'for-you'
    ? `<p class="sub">${m.shownN ? `${plural(m.shownN, 'job')} matched your profile today.` : 'Nothing matched today.'} <a href="${link(query, { tab: 'filtered', shown: 0 })}">${m.hiddenN} more were filtered out</a>${top ? `, mostly ${top}` : ''}.</p>`
    : '<p class="sub">Every open job, and for the ones that did not make your list, the reason.</p>';
  const dateBar = dateFilterBar({ hrefFor: (over) => link(query, { ...over, shown: 0 }), days: query.days, sort: query.sort, ageCounts: m.ageCounts });
  const body = `<div class="board">
<header class="bh1"><div><h1>Jobs</h1>${intro}</div>
<form class="bsearch" method="get" action="/jobs" role="search"><input type="hidden" name="tab" value="${esc(query.tab)}">${query.why ? `<input type="hidden" name="why" value="${esc(query.why)}">` : ''}${query.days ? `<input type="hidden" name="days" value="${query.days}">` : ''}${query.sort !== 'match' ? `<input type="hidden" name="sort" value="${esc(query.sort)}">` : ''}<label class="sr" for="bq">Search jobs</label><input id="bq" type="search" name="q" value="${esc(query.q)}" placeholder="Search title, company or place"><button class="cb" type="submit">Search</button></form></header>
<nav class="tabs2" aria-label="Which jobs">${tab('for-you', 'For you', m.shownN)}${tab('all', 'All open', m.total)}${tab('filtered', 'Filtered out', m.hiddenN)}</nav>
${dateBar}${whyChips}
${m.list.length ? `<div class="md"><div class="lcol"><ol class="jlist">${m.list.map((r, i) => item(r, i, now, m.ctx.mine)).join('')}</ol>
${m.matching > m.list.length ? `<a class="cb more" href="${link(query, { shown: query.shown + PAGE })}">Show ${Math.min(PAGE, m.matching - m.list.length)} more</a>` : ''}</div>
<div class="dcol" id="jobsheet" aria-label="Job details"><div class="sheetbar"><button type="button" class="back">← All jobs</button></div>${m.list.map((r, i) => pane(r, i, now, m.ctx)).join('')}</div></div>` : `<p class="empty2">No jobs here${query.q ? ` match “${esc(query.q)}”` : ''}.</p>`}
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
// Narrow screens: the same detail opens as a full-screen sheet over the list; Back (or the browser's back) closes it.
const sheet = md.querySelector('.dcol');
let opener = null;
function openSheet(i, a) {
  pick(i);
  opener = a;
  md.classList.add('sheet-open');
  document.documentElement.classList.add('locked');
  sheet.scrollTop = 0;
  if (!reduce) sheet.animate([{ transform: 'translateY(24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(0.23,1,0.32,1)' });
  try { history.pushState({ jobsheet: i }, ''); } catch {}
  const h = panes[i].querySelector('h2'); h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true });
}
function closeSheet() {
  if (!md.classList.contains('sheet-open')) return;
  md.classList.remove('sheet-open');
  document.documentElement.classList.remove('locked');
  if (opener) opener.focus({ preventScroll: true });
}
sheet.querySelector('.back').addEventListener('click', () => { if (history.state && history.state.jobsheet != null) history.back(); else closeSheet(); });
addEventListener('popstate', closeSheet);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && md.classList.contains('sheet-open')) sheet.querySelector('.back').click(); });
md.addEventListener('click', (e) => {
  const a = e.target.closest('a.jl'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (wide()) pick(+a.dataset.i); else openSheet(+a.dataset.i, a);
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
md.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-gone]'); if (!b || b.disabled) return;
  const key = b.dataset.gone, i = +b.dataset.i;
  const gone = b.getAttribute('aria-pressed') !== 'true';
  b.disabled = true;
  try {
    await post('/api/job/gone', { key, gone });
    b.setAttribute('aria-pressed', String(gone));
    b.textContent = gone ? 'Reopen posting' : 'Posting gone';
    const tag = md.querySelector('[data-tag="' + i + '"]');
    if (tag) { tag.textContent = gone ? 'Posting gone' : ''; tag.hidden = !gone; }
    toast(gone ? 'Marked posting gone — moved to Filtered out.' : 'Reopened posting.');
  } catch (err) { toast('Not saved: ' + err.message); }
  finally { b.disabled = false; }
});
})();`;

// ---------- Today: one job at a time, the same detail as Jobs ----------
const DASH = { applied: 'd-ap', saved: 'd-sv', not_for_me: 'd-no' };
const dayName = (now) => new Date(now).toLocaleDateString('en-US', { weekday: 'long' });

/**
 * Today's matches as a focused deck: a progress strip (one dash per job, coloured by match, marked
 * when decided), the current job's full detail, what is up next, and Previous / Next.
 * rows: today's shown jobs (undecided first, then saved), already shaped like the board rows.
 */
// Follow-ups due (roadmap 3.3): open applications whose follow-up date is today or earlier, overdue
// first. Done records that you followed up; Tomorrow and +3 days move it; Open goes to the application.
const FU_SHOWN = 3;
function followUps(due = [], now) {
  if (!due.length) return '';
  const today = localDate(now);
  const days = (d) => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000);
  const item = (a) => {
    const late = days(a.follow_up_on);
    const when = late > 0 ? `overdue ${late} day${late === 1 ? '' : 's'}` : 'due today';
    return `<li class="fui${late > 0 ? ' od' : ''}"><div class="fut"><b>${esc(a.follow_up_note || 'Follow up')}</b><span>${esc(a.company || 'Company not given')} · ${esc(a.title || 'Untitled role')} · <em>${when}</em></span></div>
<div class="fua" role="group" aria-label="${esc(`Follow-up for ${a.title || 'this role'}`)}"><button type="button" class="ob" data-fu="done" data-id="${a.id}">Done</button><button type="button" class="ob quiet" data-fu="1" data-id="${a.id}">Tomorrow</button><button type="button" class="ob quiet" data-fu="3" data-id="${a.id}">+3 days</button><a class="ob quiet" href="/applications#upd-${a.id}">Open</a></div></li>`;
  };
  return `<details class="fuq" open><summary><span class="fudot" aria-hidden="true"></span>${due.length} follow-up${due.length === 1 ? '' : 's'} due</summary><ol>${due.slice(0, FU_SHOWN).map(item).join('')}</ol>
${due.length > FU_SHOWN ? `<p class="fumore"><a href="/applications">${due.length - FU_SHOWN} more in Applications</a></p>` : ''}</details>`;
}

// Follow-up buttons, on every Today (including an empty one). Phones start with the list folded.
const FOLLOW_UP_JS = `(() => {
const q = document.querySelector('.fuq'); if (!q) return;
if (matchMedia('(max-width: 960px)').matches) q.open = false;
const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
q.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fu]'); if (!b) return;
  const id = Number(b.dataset.id), act = b.dataset.fu;
  const body = act === 'done' ? { id, op: 'follow_up', date: '', done: true } : { id, op: 'follow_up', date: ymd(new Date(Date.now() + Number(act) * 86400000)) };
  const group = [...b.parentElement.querySelectorAll('button')];
  group.forEach((x) => { x.disabled = true; });
  try { await post('/api/application', body); }
  catch (err) { toast('Not saved: ' + err.message); group.forEach((x) => { x.disabled = false; }); return; }
  store.set('clearlist.toast', { msg: act === 'done' ? 'Follow-up done' : act === '1' ? 'Moved to tomorrow' : 'Moved 3 days out' });
  location.reload();
});
})();`;

// "Clearlist noticed" (learned filters, matching/traits.js): your Not for me picks keep sharing a trait.
// Nothing changes until you choose. Wide screens show it atop the right column; narrow ones above the job.
function noticed(p, where) {
  if (!p) return '';
  return `<section class="lnc lnc-${where}" aria-label="Clearlist noticed a pattern"><small class="k">Clearlist noticed</small>
<h2>You said Not for me to ${p.passes} of ${p.total} ${esc(p.many)}</h2>
${p.today != null ? `<p>${p.today ? `${p.today} of today's jobs ${p.today === 1 ? 'is one' : 'are like that'}.` : 'None of today\'s jobs are like that.'} Nothing changes unless you choose.</p>` : '<p>Nothing changes unless you choose.</p>'}
<div class="lnb"><button type="button" class="cb" data-learn="lower" data-trait="${esc(p.id)}">Show fewer of these <span>great matches still appear</span></button><button type="button" class="ob" data-learn="hide" data-trait="${esc(p.id)}">Hide them</button><button type="button" class="ob quiet" data-learn="dismiss" data-trait="${esc(p.id)}">No, keep showing these</button></div></section>`;
}
const undoLine = (r) => (r ? `<p class="lnundo" role="status">${r.mode === 'hide' ? 'Hiding' : 'Showing fewer'} ${esc(r.label)} now. <button type="button" class="ob quiet" data-learn="undo" data-trait="${esc(r.id)}">Undo</button> <a href="/settings#lh">Change in Settings</a></p>` : '');

export function todayQuery(params) {
  const d = Number(params.get('days'));
  return {
    days: AGE_DAYS.has(d) ? d : 0,
    sort: params.get('sort') === 'new' ? 'new' : 'match',
  };
}

const todayLink = (f, over) => {
  const q = { ...f, ...over };
  const parts = [];
  if (q.days > 0) parts.push(`days=${encodeURIComponent(q.days)}`);
  if (q.sort && q.sort !== 'match') parts.push(`sort=${encodeURIComponent(q.sort)}`);
  return `/${parts.length ? `?${parts.join('&')}` : ''}`;
};

export function renderTodayFocus({ status, nav, now, nonce, rows, ctx, counts, due = [], learn = {}, setup = '', filter = null }) {
  // Until setup is done, the next step sits at the top of Today (server/daily/setup.js).
  const setupBlock = setup ? `<style nonce="${nonce}">${SETUP_CSS}</style>${setup}` : '';
  const pattern = learn.pattern || null;
  const learnJs = pattern || learn.recent ? `\n${LEARN_JS}` : '';
  const dateBar = filter?.ageCounts && filter.totalShown > 0
    ? dateFilterBar({ hrefFor: (over) => todayLink(filter, over), days: filter.days, sort: filter.sort, ageCounts: filter.ageCounts })
    : '';
  if (!rows.length) {
    const filteredOutByDate = Boolean(filter?.days && filter.totalShown > 0);
    const msg = filteredOutByDate
      ? `No matches on Today were posted within the last ${filter.days === 1 ? '24 hours' : `${filter.days} days`}.`
      : !counts ? 'No results yet. The daily run fills this page each morning.'
        : `Nothing left to decide today. ${counts.hidden} jobs were filtered out; Done has what you decided.`;
    const body = `<div class="board today2"><header class="tdhead"><div><h1>Today</h1><p>${esc(dayName(now))}${filteredOutByDate ? ` · <a href="/">Show all ${filter.totalShown}</a>` : ''}</p></div></header>
${dateBar}${setupBlock}${undoLine(learn.recent)}${noticed(pattern, 'top')}${followUps(due, now)}<div class="tdempty"><p>${esc(msg)}</p><p>${filteredOutByDate ? '<a href="/">Show all on Today</a> · ' : ''}<a href="/done">See Done</a> · <a href="/jobs">Browse all jobs</a></p></div></div>`;
    const script = `${due.length ? FOLLOW_UP_JS : ''}${learnJs}`;
    return layout({ title: 'Today', active: '/', status, nav, now, body, nonce, theme: 'clean', script });
  }
  const left = rows.filter((r) => !r.action || r.action === 'saved').length;
  const start = Math.max(0, rows.findIndex((r) => !r.action));
  const dash = rows.map((r, i) => `<button type="button" class="dash b-${bandOf(r.score).cls}${r.action ? ` ${DASH[r.action] || ''}` : ''}" data-i="${i}" aria-label="${esc(`${r.title} at ${r.company}, match ${Math.round(r.score)}${r.action ? `, ${DECIDED[r.action]}` : ''}`)}"${i === start ? ' aria-current="true"' : ''}></button>`).join('');
  const next = rows.map((r, i) => `<li data-i="${i}" hidden><button type="button" class="nx" data-i="${i}"><b class="f-${bandOf(r.score).cls}">${Math.round(r.score)}</b><span><strong>${esc(r.title)}</strong>${esc(r.company)}</span></button></li>`).join('');
  const panes = rows.map((r, i) => pane(r, i, now, ctx, { compact: true })).join('');
  const body = `<div class="board today2" data-start="${start}">
<header class="tdhead"><div><h1>Today</h1><p><span>${esc(dayName(now))}</span> · <b class="num" data-left>${left}</b> to decide · <a href="/done">Done</a> · <a href="/filtered">Filtered out</a></p></div>
<div class="prog" role="group" aria-label="Today's jobs">${dash}</div><div class="prog2" aria-hidden="true">${rows.map((r, i) => `<i class="b-${bandOf(r.score).cls}${r.action ? ` ${DASH[r.action] || ''}` : ''}${i === start ? ' on' : ''}"></i>`).join('')}</div></header>
${dateBar}${setupBlock}${undoLine(learn.recent)}${noticed(pattern, 'top')}<div class="tdwrap">${followUps(due, now)}<div class="tdcard">${panes}</div>
<div class="tdrail">${noticed(pattern, 'rail')}${rows.map((r, i) => pane(r, i, now, ctx, { compact: true, part: 'side' })).join('')}
<aside class="tdnext" aria-label="Up next"><small>Up next</small><ol>${next}</ol><p class="cap tdend" hidden>That's the last one today.</p></aside></div></div>
<nav class="tdnav" aria-label="Move between jobs"><button type="button" class="ob" data-move="-1">← Previous</button><span class="kb">j / k move · a applied · s save · n not for me · u undo</span><button type="button" class="ob" data-move="1">Next job →</button></nav>
</div>`;
  return layout({ title: 'Today', active: '/', status, nav, now, body, nonce, theme: 'clean', script: TODAY_FOCUS_JS + (due.length ? `\n${FOLLOW_UP_JS}` : '') + learnJs });
}

export const TODAY_FOCUS_JS = `(() => {
const root = document.querySelector('.today2'); if (!root || !root.querySelector('.tdcard')) return;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const panes = [...root.querySelectorAll('.pane')], dashes = [...root.querySelectorAll('.dash')], nexts = [...root.querySelectorAll('.tdnext li')];
const leftEl = root.querySelector('[data-left]'), bits = [...root.querySelectorAll('.prog2 i')];
let cur = +root.dataset.start || 0, last = null;
panes.forEach((p, i) => { p.hidden = i !== cur; });
function show(i, dir) {
  if (i < 0 || i >= panes.length) return;
  const prev = cur; cur = i;
  panes[prev].hidden = true; panes[i].hidden = false;
  root.querySelectorAll('.tdside').forEach((s) => { s.hidden = +s.dataset.i !== i; });
  dashes.forEach((d, k) => { if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
  bits.forEach((d, k) => d.classList.toggle('on', k === i));
  const upcoming = [];
  for (let k = i + 1; k < panes.length && upcoming.length < 4; k++) upcoming.push(k);
  nexts.forEach((li) => { li.hidden = !upcoming.includes(+li.dataset.i); });
  root.querySelector('.tdend').hidden = upcoming.length > 0;
  if (!reduce && prev !== i) panes[i].animate([{ opacity: 0, transform: 'translateX(' + (dir || 1) * 16 + 'px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.23,1,0.32,1)' });
  if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  hub(i);
}
// The résumé hub beside the card: tuned on demand for the job on screen and the picker's base.
const hubDone = {};
async function hub(i, force) {
  const h = root.querySelector('.rhub[data-i="' + i + '"]'); if (!h || !h.hasAttribute('data-can')) return;
  if (!h.offsetParent) return; // narrow screens hide the right column: no tuning for an unseen hub
  const out = h.querySelector('[data-hub-tune]');
  const sel = panes[i] && panes[i].querySelector('select[data-res-base]');
  const base = sel ? sel.value : h.dataset.base;
  if (!force && hubDone[i] === base) return;
  hubDone[i] = base;
  const o = sel && sel.selectedOptions[0];
  if (o) h.querySelector('[data-hub-name]').textContent = o.dataset.name;
  // A different pick: the verdict and reasons were for the recommended one, so they step aside.
  const mine = base === h.dataset.base;
  h.querySelector('[data-hub-picked]').hidden = mine;
  h.querySelectorAll('.rhv, .rhwhy').forEach((x) => { x.hidden = !mine; });
  out.setAttribute('aria-busy', 'true');
  try {
    const r = await post('/api/tune/brief', { base, job: h.dataset.key });
    if (hubDone[i] === base) out.innerHTML = r.html;
  } catch (err) {
    if (hubDone[i] === base) {
      delete hubDone[i]; // try again next time this job is shown
      out.textContent = ''; const p = document.createElement('p'); p.className = 'rhnote'; p.textContent = 'Could not tune: ' + err.message; out.append(p);
    }
  } finally { if (hubDone[i] === base || hubDone[i] === undefined) out.removeAttribute('aria-busy'); }
}
root.addEventListener('change', (e) => { const s = e.target.closest('select[data-res-base]'); if (s) hub(cur, true); });
show(cur, 1);
root.addEventListener('click', (e) => {
  const m = e.target.closest('[data-move]'); if (m) return show(cur + +m.dataset.move, +m.dataset.move);
  const d = e.target.closest('.dash, .nx'); if (d) return show(+d.dataset.i, +d.dataset.i > cur ? 1 : -1);
});
const LABEL = { applied: 'Applied', saved: 'Saved', not_for_me: 'Passed' };
const DONE = { applied: 'Marked applied. It is in Applications now.', saved: 'Saved for later.', not_for_me: 'Passed. It moves to Done.' };
const DASH = { applied: 'd-ap', saved: 'd-sv', not_for_me: 'd-no' };
function left() { return dashes.filter((d) => !d.classList.contains('d-ap') && !d.classList.contains('d-no')).length; }
async function decide(b) {
  const act = b.dataset.act, key = b.dataset.key, i = +b.dataset.i;
  const group = [...b.parentElement.querySelectorAll('button[data-act]')];
  const send = b.getAttribute('aria-pressed') === 'true' && act !== 'cleared' ? 'cleared' : act;
  const before = group.find((x) => x.getAttribute('aria-pressed') === 'true');
  for (const x of group) x.disabled = true;
  try {
    const tunedId = send === 'applied' ? tuned[key] : null;
    const out = await post('/api/action', tunedId ? { key, action: send, tunedId } : { key, action: send });
    if (tunedId) delete tuned[key];
    const now = send === 'cleared' ? null : send;
    for (const x of group) {
      if (x.classList.contains('save')) { const on = now === 'saved'; x.dataset.act = on ? 'cleared' : 'saved'; x.textContent = on ? 'Saved' : 'Save'; x.setAttribute('aria-pressed', String(on)); }
      else x.setAttribute('aria-pressed', String(x.dataset.act === now));
    }
    for (const d of [dashes[i], bits[i]]) { if (!d) continue; d.classList.remove('d-ap', 'd-sv', 'd-no'); if (now) d.classList.add(DASH[now]); }
    leftEl.textContent = left();
    last = { i, key, prev: before ? (before.classList.contains('save') ? 'saved' : before.dataset.act) : null };
    const sent = out && out.resume ? ' Résumé sent: ' + out.resume + '.' : out && out.resumeError ? ' The résumé was not recorded: ' + out.resumeError + '.' : '';
    toast(now ? DONE[now] + sent + ' Press u to undo.' : 'Cleared.');
    // A decision moves you on to the next job; saving keeps you here.
    if (now === 'applied' || now === 'not_for_me') { const n = cur + 1 < panes.length ? cur + 1 : null; if (n != null) setTimeout(() => { if (cur === i) show(n, 1); }, reduce ? 0 : 450); }
  } catch (err) { toast('Not saved: ' + err.message); }
  finally { for (const x of group) x.disabled = false; }
}
root.addEventListener('click', (e) => { const b = e.target.closest('button[data-act]'); if (b && !b.disabled) decide(b); });
async function markGone(b) {
  const key = b.dataset.gone, i = +b.dataset.i;
  const group = [...b.parentElement.querySelectorAll('button')];
  const gone = b.getAttribute('aria-pressed') !== 'true';
  for (const x of group) x.disabled = true;
  try {
    await post('/api/job/gone', { key, gone });
    b.setAttribute('aria-pressed', String(gone));
    b.textContent = gone ? 'Reopen posting' : 'Posting gone';
    for (const d of [dashes[i], bits[i]]) { if (!d) continue; d.classList.toggle('d-no', gone); }
    leftEl.textContent = left();
    if (gone) {
      last = { i, key, kind: 'gone' };
      toast('Marked posting gone — moved to Filtered out. Press u to undo.');
      const n = cur + 1 < panes.length ? cur + 1 : null;
      if (n != null) setTimeout(() => { if (cur === i) show(n, 1); }, reduce ? 0 : 450);
    } else {
      toast('Reopened posting.');
    }
  } catch (err) { toast('Not saved: ' + err.message); }
  finally { for (const x of group) x.disabled = false; }
}
root.addEventListener('click', (e) => { const b = e.target.closest('button[data-gone]'); if (b && !b.disabled) markGone(b); });
// The copy you download here is kept by id, so "I applied" on this job (on this page) records exactly that copy as the résumé sent.
const tuned = {};
// A different résumé picked: the tailored result below it no longer applies.
root.addEventListener('change', (e) => { const s = e.target.closest('select[data-res-base]'); if (!s) return; const p = s.parentElement.parentElement.querySelector('.tailored'); if (p) p.remove(); });
// Tailor and download: the tailoring agent re-orders your approved lines for this posting and the copy downloads;
// if the agent can't answer, your page as approved downloads instead and the panel says so.
root.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-res-tailor]'); if (!b || b.disabled) return;
  const box = b.parentElement;
  const sel = box.querySelector('select[data-res-base]');
  const was = b.textContent;
  b.disabled = true; b.textContent = 'Tailoring…';
  const old = box.parentElement.querySelector('.tailored'); if (old) old.remove();
  try {
    const out = await post('/api/tune/tailor', { base: sel.value, job: b.dataset.key });
    const panel = document.createElement('div');
    panel.className = 'tailored';
    panel.setAttribute('role', 'status');
    const h = document.createElement('p'); h.className = 'tlh';
    h.textContent = out.fallback ? 'Downloaded your page as approved: ' + out.fallback + '.' : out.tailored ? 'Tailored and downloaded: ' + out.moved + ' moved' + (out.swapped.length ? ', ' + out.swapped.length + ' swapped in' : '') : 'Downloaded: your page already fits this posting, so its order is kept.';
    panel.append(h);
    if (out.tailored && out.changes.length) { const ul = document.createElement('ul'); for (const c of out.changes.slice(0, 6)) { const li = document.createElement('li'); li.textContent = c; ul.append(li); } panel.append(ul); }
    tuned[b.dataset.key] = out.id;
    location.href = '/tune/file/' + out.id;
    const a = document.createElement('a'); a.className = 'ob'; a.href = '/tune/file/' + out.id; a.textContent = 'Download again';
    const n = document.createElement('small'); n.textContent = ' Made only from lines you approved' + (out.swapped.length ? ' (including ' + out.swapped.length + ' from your other versions)' : '') + (out.swaps.length ? ', plus ' + out.swaps.length + ' approved wording swap(s)' : '') + '.';
    panel.append(a, n);
    box.after(panel);
    b.textContent = was;
    toast('Downloaded. Press I applied once you send it, and it is recorded as your Résumé sent.');
  } catch (err) { b.textContent = was; toast('Could not make the copy: ' + err.message); }
  finally { b.disabled = false; }
});
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return;
  const pane = panes[cur];
  const btn = (act) => pane.querySelector('button[data-act="' + act + '"]') || (act === 'saved' ? pane.querySelector('button.save') : null);
  if (e.key === 'j' || e.key === 'ArrowRight') { e.preventDefault(); show(cur + 1, 1); }
  else if (e.key === 'k' || e.key === 'ArrowLeft') { e.preventDefault(); show(cur - 1, -1); }
  else if (e.key === 'a' && btn('applied')) btn('applied').click();
  else if (e.key === 's' && btn('saved')) btn('saved').click();
  else if (e.key === 'n' && btn('not_for_me')) btn('not_for_me').click();
  else if (e.key === 'x') { const g = pane.querySelector('button[data-gone]'); if (g) g.click(); }
  else if (e.key === 'o') { const a = pane.querySelector('a.go'); if (a) a.click(); }
  else if (e.key === 'u' && last) {
    const l = last; last = null;
    const req = l.kind === 'gone' ? post('/api/job/gone', { key: l.key, gone: false }) : post('/api/action', { key: l.key, action: l.prev || 'cleared' });
    req.then(() => location.reload()).catch((err) => toast('Could not undo: ' + err.message));
  }
});
})();`;
