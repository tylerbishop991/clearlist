// The product pages beyond Today (docs/DESIGN.md "The Docket", extended): Job detail, Jobs,
// Companies, Company, Profile, Insights, Applications, Résumés and Welcome. Server-rendered from
// models built in app.js; every store value goes through esc() or safeUrl(). Wave 1 is read-only:
// the pipeline, profile editing and résumé tailoring arrive as separate reviewed steps.
import { rackHtml, RACK_JS } from './rack.js';
import { esc, safeUrl, when, evidence, reasonText, pageLayout as layout, band, places, plural, daysAgo, shorten, scoreOf, ruler, LOC_SHORT, SVG } from './render.js';

const LOC_NAME = { dfw: 'DFW', remote_us: 'Remote (US)', texas: 'Texas', us_other: 'Elsewhere in the US', remote_other: 'Remote (non-US)', non_us: 'Outside the US', unknown: 'Unclear' };
const scoreCell = (v) => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? `<span class="sc ${band(n)[0]}">${Math.round(n)}</span>` : '<span class="muted">—</span>'; };
const stateTag = (a) => (a ? `<span class="status ${a === 'applied' ? 'ap' : a === 'not_for_me' ? 'no' : 'sv'}">${a === 'applied' ? 'Applied' : a === 'not_for_me' ? 'Passed' : a === 'saved' ? 'Saved' : 'Cleared'}</span>` : '');
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== 0).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

// Posting text: the store keeps plain text; split it into paragraphs and bullet runs, escaped.
export function postingHtml(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return '<p class="muted">The posting has no description.</p>';
  const isHead = (l) => l.length <= 60 && !/[.!?:;,]$/.test(l) && !/^[-•*·]/.test(l) && l.split(' ').length <= 8;
  // Group into sections: a heading and the lines under it.
  const sections = [];
  for (const l of lines) {
    if (isHead(l) || !sections.length) sections.push({ head: isHead(l) ? l : null, lines: isHead(l) ? [] : [l] });
    else sections[sections.length - 1].lines.push(l);
  }
  return sections.map(({ head, lines: ls }) => {
    const items = ls.map((l) => l.replace(/^[-•*·]\s?/, ''));
    const list = ls.length >= 3 && ls.every((l) => l.length <= 260) || ls.some((l) => /^[-•*·]/.test(l));
    const bodyHtml = !ls.length ? '' : list ? `<ul>${items.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : items.map((l) => `<p>${esc(l)}</p>`).join('');
    return `${head ? `<h3>${esc(head)}</h3>` : ''}${bodyHtml}`;
  }).join('');
}

// ---------- Job detail ----------
export function renderJob({ status, nav, now, nonce, model }) {
  const { job, copies, events, matches, actions, summary } = model;
  const m = matches[0] || null;
  const n = m ? scoreOf(m) : null;
  const [cls, word] = n == null ? ['fair', 'Not scored'] : band(n);
  const evs = m ? m.shown_because.map(evidence) : [];
  const last = actions[actions.length - 1];
  const age = daysAgo(job.posted_at || job.first_seen_at, now);
  const facts = [summary.pay ? `<span class="pay">${esc(summary.pay)}</span>` : '<span>Pay not listed</span>', `<span>${esc(summary.setup || LOC_NAME[job.loc_class] || 'Setup not listed')}</span>`,
    summary.years ? `<span><b>${esc(summary.years)}+</b> yrs</span>` : '', summary.degree ? `<span>Degree ${esc(summary.degree)}</span>` : '', age != null ? `<span>Posted ${age === 0 ? 'today' : `${plural(age, 'day')} ago`}</span>` : ''].filter(Boolean).join('');
  const history = [...events.map((e) => ({ at: e.at, what: e.event })), ...actions.map((a) => ({ at: a.at, what: a.action === 'not_for_me' ? `passed${a.reason ? ` (${a.reason})` : ''}` : a.action }))].sort((a, b) => (a.at < b.at ? -1 : 1));
  const body = `<p class="crumbs"><a href="/">Today</a> / <a href="/jobs">Jobs</a> / <span>${esc(job.title)}</span></p>
<article class="sheet paper wide">
<div class="sheethead"><div><div class="kicker">${job.employer_slug ? `<a href="/company/${esc(encodeURIComponent(job.employer_slug))}">${esc(job.company)}</a>` : esc(job.company)} · ${esc(places(job.location))}</div>
<h1 class="title">${esc(job.title)}</h1><div class="facts num">${facts}</div>
<div class="row-actions"><a class="b primary" href="${esc(safeUrl(job.url))}" target="_blank" rel="noopener noreferrer">Open posting ↗</a>${last ? stateTag(last.action) : ''}${job.closed_at ? '<span class="status no">Closed</span>' : ''}</div></div>
<div class="score ${cls}" role="img" aria-label="Match ${n ?? 'not scored'}${n == null ? '' : ` of 100, ${word}`}"><span class="big" aria-hidden="true">${n ?? '—'}</span><span class="word" aria-hidden="true">${word}</span>${n == null ? '' : ruler(n)}</div></div>
<div class="cols">
<div class="main">
<section class="sec"><div class="label">The posting</div><div class="posting">${postingHtml(job.description)}</div></section>
</div>
<aside class="side">
<section class="sec why"><div class="label">Asked for · what you have</div>${evs.length ? evs.map((e) => `<div class="ledgerline"><div class="ask">${esc(e.label || shorten(e.ask, 80))}</div><div class="have">${SVG.check}<span>${esc(e.ev)}</span></div></div>`).join('') : '<p class="muted">No matched requirements recorded.</p>'}</section>
${m && m.watch_out.length ? `<section class="sec watch"><div class="label">Watch out</div>${m.watch_out.map((w) => `<div class="warnline">${esc(shorten(w))}</div>`).join('')}</section>` : ''}
${m && m.status === 'hidden' ? `<section class="sec"><div class="label">Filtered out because</div><p>${esc(reasonText(m.reasons[0]))}</p></section>` : ''}
${summary.skills.length ? `<section class="sec skills"><div class="label">Skills named</div><div class="chips">${summary.skills.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}</div></section>` : ''}
<section class="sec"><div class="label">History</div>${history.length ? `<ol class="timeline">${history.map((h) => `<li><span class="when num">${esc(when(h.at, now))}</span><span>${esc(h.what)}</span></li>`).join('')}</ol>` : '<p class="muted">No events yet.</p>'}
${copies.length > 1 ? `<p class="note">${plural(copies.length, 'copy')} of this posting seen.</p>` : ''}${matches.length > 1 ? `<p class="note">Scored ${plural(matches.length, 'time')}; first ${esc(matches[matches.length - 1].run_date)}.</p>` : ''}</section>
<section class="sec"><div class="label">Résumé</div><p class="muted">Tailoring per job arrives with the Resume Copilot step. <a href="/resumes">See existing résumés</a>.</p></section>
</aside></div></article>`;
  return layout({ title: job.title, active: '/jobs', status, nav, now, body, nonce });
}

// ---------- Jobs (search) ----------
export function renderJobs({ status, nav, now, nonce, model, query, field = null }) {
  const { total, rows } = model;
  const opt = (v, cur, label) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
  const page = Math.floor((Number(query.offset) || 0) / 50);
  const body = `${field && field.jobs.length ? rackHtml(field) : `<div class="page-h"><h1>Jobs</h1><p>Every posting Clearlist has collected, with today's score and your decision. <span class="num">${total}</span> match these filters.</p></div>`}
${field && field.jobs.length ? `<h2 class="listh" id="list">Every job, as a list <span class="num">${total}</span></h2>` : ''}
<form class="filters" method="get" action="/jobs" role="search">
<label class="field grow"><span class="label">Search</span><input type="search" name="q" value="${esc(query.q || '')}" placeholder="Title, company or anything in the posting"></label>
<label class="field"><span class="label">Where</span><select name="loc">${opt('', query.loc, 'Anywhere')}${Object.entries(LOC_NAME).map(([k, v]) => opt(k, query.loc, v)).join('')}</select></label>
<label class="field"><span class="label">On Today</span><select name="shown">${opt('', query.shown, 'All')}${opt('shown', query.shown, 'Shown')}${opt('hidden', query.shown, 'Filtered out')}</select></label>
<label class="field"><span class="label">Min score</span><select name="min">${[0, 55, 65, 80].map((v) => opt(v, query.min || 0, v ? `${v}+` : 'Any')).join('')}</select></label>
<label class="field"><span class="label">Status</span><select name="status">${opt('open', query.status || 'open', 'Open')}${opt('closed', query.status, 'Closed')}${opt('all', query.status, 'All')}</select></label>
<button class="b primary" type="submit">Search</button></form>
${rows.length ? `<div class="regwrap"><table class="register"><thead><tr><th scope="col">Score</th><th scope="col">Role</th><th scope="col">Company</th><th scope="col">Where</th><th scope="col">Seen</th><th scope="col">You</th></tr></thead><tbody>
${rows.map((r) => `<tr><td>${scoreCell(r.score)}</td><td><a href="/job/${esc(encodeURIComponent(r.dedupe_key))}">${esc(r.title)}</a>${r.match_status === 'hidden' ? `<div class="sub">${esc(reasonText(r.reasons[0]))}</div>` : ''}</td><td>${r.employer_slug ? `<a class="quiet" href="/company/${esc(encodeURIComponent(r.employer_slug))}">${esc(r.company)}</a>` : esc(r.company)}</td><td>${esc(LOC_SHORT[r.loc_class] || LOC_NAME[r.loc_class] || '')}</td><td class="num">${esc(when(r.first_seen_at, now))}</td><td>${stateTag(r.action)}</td></tr>`).join('')}
</tbody></table></div>
<nav class="pager" aria-label="Pages">${page > 0 ? `<a class="b sm" href="/jobs?${qs({ ...query, offset: (page - 1) * 50 })}">← Newer</a>` : ''}<span class="note">Page ${page + 1} of ${Math.max(1, Math.ceil(total / 50))}</span>${(page + 1) * 50 < total ? `<a class="b sm" href="/jobs?${qs({ ...query, offset: (page + 1) * 50 })}">More →</a>` : ''}</nav>` : '<p class="empty">No jobs match. Try fewer filters.</p>'}`;
  return layout({ title: 'Jobs', active: '/jobs', status, nav, now, body, nonce, script: field && field.jobs.length ? RACK_JS : '' });
}

// ---------- Companies ----------
export function renderCompanies({ status, nav, now, nonce, model }) {
  const hiring = model.filter((c) => c.open_jobs > 0);
  const body = `<div class="page-h"><p class="lede">${plural(model.length, 'employer')} watched across DFW.</p><p><span class="num">${hiring.length}</span> have open roles right now; boards checked cleanly for <span class="num">${model.filter((c) => c.boards_ok).length}</span>.</p></div>
<div class="regwrap"><table class="register"><thead><tr><th scope="col">Company</th><th scope="col">Open</th><th scope="col">Ever posted</th><th scope="col">Where</th><th scope="col">Boards</th></tr></thead><tbody>
${model.slice(0, 300).map((c) => `<tr><td><a href="/company/${esc(encodeURIComponent(c.slug))}">${esc(c.name)}</a></td><td class="num">${c.open_jobs ? `<b>${c.open_jobs}</b>` : '<span class="muted">0</span>'}</td><td class="num">${c.all_jobs}</td><td>${esc([c.city, c.state].filter(Boolean).join(', '))}</td><td class="num">${c.boards_ok}/${c.boards} ok</td></tr>`).join('')}
</tbody></table></div>${model.length > 300 ? `<p class="note">Showing 300 of ${model.length}, most open roles first.</p>` : ''}`;
  return layout({ title: 'Companies', active: '/companies', status, nav, now, body, nonce });
}

export function renderCompany({ status, nav, now, nonce, model }) {
  const { employer, boards, jobs, events } = model;
  const open = jobs.filter((j) => !j.closed_at);
  const closed = jobs.filter((j) => j.closed_at);
  const list = (items) => items.map((j) => `<li><a href="/job/${esc(encodeURIComponent(j.dedupe_key))}">${esc(j.title)}</a><span class="muted"> · ${esc(places(j.location))}</span> ${stateTag(j.action)}</li>`).join('');
  const body = `<p class="crumbs"><a href="/companies">Companies</a> / <span>${esc(employer.name)}</span></p>
<article class="sheet paper wide"><div class="sheethead"><div><div class="kicker">${esc([employer.city, employer.state].filter(Boolean).join(', ') || 'DFW')}${employer.domain ? ` · ${esc(employer.domain)}` : ''}</div><h1 class="title">${esc(employer.name)}</h1>
<div class="facts num"><span><b>${open.length}</b> open</span><span><b>${jobs.length}</b> ever posted</span><span><b>${boards.filter((b) => b.status === 'ok').length}</b>/${boards.length} boards ok</span></div></div></div>
<div class="cols"><div class="main">
<section class="sec"><div class="label">Open roles</div>${open.length ? `<ul class="plain">${list(open)}</ul>` : '<p class="muted">Nothing open right now.</p>'}</section>
${closed.length ? `<section class="sec"><div class="label">Closed</div><ul class="plain struck">${list(closed.slice(0, 40))}</ul></section>` : ''}
</div><aside class="side">
<section class="sec"><div class="label">Timeline</div>${events.length ? `<ol class="timeline">${events.map((e) => `<li><span class="when num">${esc(when(e.at, now))}</span><span>${esc(e.event)} · ${esc(e.title)}</span></li>`).join('')}</ol>` : '<p class="muted">No openings or closings recorded yet.</p>'}</section>
<section class="sec"><div class="label">Job boards</div><ul class="plain">${boards.map((b) => `<li><span class="mono">${esc(b.ats)}</span> ${b.board_url ? `<a class="quiet" href="${esc(safeUrl(b.board_url))}" target="_blank" rel="noopener noreferrer">${esc(b.board_key || 'board')}</a>` : esc(b.board_key)} · <span class="${b.status === 'ok' ? 'ok' : 'muted'}">${esc(b.status)}</span></li>`).join('') || '<li class="muted">None found.</li>'}</ul></section>
</aside></div></article>`;
  return layout({ title: employer.name, active: '/companies', status, nav, now, body, nonce });
}

// ---------- Profile ----------
export function renderProfile({ status, nav, now, nonce, model }) {
  const { profile, problem, gaps, names } = model;
  if (!profile) {
    const body = `<div class="page-h"><h1>Profile</h1></div><p class="err">${esc(problem || 'No profile found.')}</p><p class="note">Set "profilePath" in Settings, or create one with the welcome steps: <a href="/welcome">start here</a>.</p>`;
    return layout({ title: 'Profile', active: '/profile', status, nav, now, body, nonce });
  }
  const list = (v) => (Array.isArray(v) ? v : []);
  const skills = Object.entries(profile.skills && typeof profile.skills === 'object' ? profile.skills : {}).map(([id, s]) => [id, s && typeof s === 'object' ? s : {}]).sort((a, b) => (b[1].years || 0) - (a[1].years || 0));
  const body = `<div class="page-h"><h1>Profile</h1><p>What matching knows about you. Every score on Today is built from this sheet. Editing it here arrives in the profile step; for now it is read from your profile file.</p></div>
<div class="cols profilecols"><article class="sheet paper personnel">
<div class="sheethead single"><div><div class="kicker">Personnel file · matching profile</div><h2 class="title">Skills and evidence</h2>
<div class="facts num"><span><b>${esc(profile.totalYears ?? '?')}</b> yrs total</span><span>Degree ${profile.hasDegree ? '<b>yes</b>' : '<b>no</b>'}</span><span>Clearance ${profile.hasClearance ? '<b>yes</b>' : '<b>no</b>'}</span></div></div></div>
<table class="register onpaper"><thead><tr><th scope="col">Skill</th><th scope="col">Level</th><th scope="col">Years</th><th scope="col">Evidence</th></tr></thead><tbody>
${skills.map(([id, s]) => `<tr><td><b>${esc(names[id] || id)}</b></td><td>${esc(s.level || '')}</td><td class="num">${esc(s.years ?? '')}</td><td>${esc(shorten(s.evidence || '', 120)) || '<span class="muted">none yet</span>'}</td></tr>`).join('')}
</tbody></table>
<section class="sec"><div class="label">Targets</div><p>${list(profile.targetFamilies).map((f) => `<span class="chip have">${esc(String(f).replace(/_/g, ' '))}</span>`).join(' ')}</p>
<div class="label">Where</div><p>${list(profile.eligibleLocations).map((l) => `<span class="chip">${esc(LOC_NAME[l] || l)}</span>`).join(' ')}</p>
${list(profile.dealBreakers).length ? `<div class="label">Deal-breakers</div><p>${list(profile.dealBreakers).map((d) => `<span class="chip">${esc(d)}</span>`).join(' ')}</p>` : ''}</section>
</article>
<aside class="gapcol"><div class="label">Asked for, not on your sheet</div><p class="note">Skills open DFW postings ask for most that your profile does not list. Adding real evidence for one rescores your desk.</p>
${gaps.length ? `<ol class="gaps">${gaps.map((g) => `<li><span class="gapstamp">Gap</span><span><b>${esc(g.name)}</b><span class="gapn num">in ${g.count} postings</span></span></li>`).join('')}</ol>` : '<p class="muted">No gaps found in today\'s postings.</p>'}</aside></div>`;
  return layout({ title: 'Profile', active: '/profile', status, nav, now, body, nonce });
}

// ---------- Insights ----------
export function renderInsights({ status, nav, now, nonce, model }) {
  const { pay, skills, gaps, funnel, boards, runs, jobs, target } = model;
  const maxSkill = Math.max(1, ...skills.map((s) => s.count));
  const lo = 30000, hi = 250000;
  const x = (v) => ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 1000;
  const payRuler = pay.length ? `<svg class="payruler" viewBox="0 0 1000 70" role="img" aria-label="${pay.length} postings with pay, median ${Math.round(pay[Math.floor(pay.length / 2)].mid / 1000)}k a year">
<rect x="0" y="34" width="1000" height="2" class="axis"/>${[50, 100, 150, 200].map((k) => `<line x1="${x(k * 1000)}" y1="28" x2="${x(k * 1000)}" y2="42" class="axis"/><text x="${x(k * 1000)}" y="62" text-anchor="middle" class="axislabel">$${k}k</text>`).join('')}
${pay.map((p) => `<line x1="${x(p.mid).toFixed(1)}" y1="12" x2="${x(p.mid).toFixed(1)}" y2="34" class="tickp"/>`).join('')}
${target ? `<circle cx="${x(target)}" cy="8" r="6" class="pin"/><line x1="${x(target)}" y1="8" x2="${x(target)}" y2="36" class="pinline"/>` : ''}</svg>` : '<p class="muted">No postings list pay yet.</p>';
  const median = pay.length ? pay[Math.floor(pay.length / 2)].mid : null;
  const f = Object.fromEntries(funnel.map((r) => [r.k, r.n]));
  const body = `<div class="page-h"><p class="kicker deskkicker">Market bulletin · ${esc(new Date(now).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }))}</p><p class="lede">${plural(jobs, 'open posting')} in your search, ${pay.length} with pay.</p></div>
<div class="bulletin">
<section class="paper panel span2"><div class="label">Pay, one tick per posting (annualised)</div>${payRuler}<p class="note onp">${median ? `Median <b class="num">$${Math.round(median / 1000)}k</b>.` : ''}${target ? ` Your target pin: <b class="num">$${Math.round(target / 1000)}k</b>.` : ' Set a pay target in your profile to pin it here.'}</p></section>
<section class="paper panel"><div class="label">Most asked-for skills</div><ol class="tally">${skills.slice(0, 12).map((s) => `<li class="${s.have ? 'have' : ''}"><span class="nm">${esc(s.name)}</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="${((100 * s.count) / maxSkill).toFixed(1)}" height="8" rx="1" class="${s.have ? 'hv' : 'ms'}"/></svg><span class="num">${s.count}</span></li>`).join('')}</ol><p class="note onp">Green: on your profile.</p></section>
<section class="paper panel"><div class="label">Your gaps</div>${gaps.length ? `<ol class="gaps">${gaps.slice(0, 8).map((g) => `<li><span class="gapstamp">Gap</span><b>${esc(g.name)}</b><span class="num muted"> · ${g.count}</span></li>`).join('')}</ol><p class="note onp"><a href="/profile">Open your profile</a></p>` : '<p class="muted">None.</p>'}</section>
<section class="paper panel"><div class="label">Today's funnel</div><dl class="funnel"><div><dt>Checked</dt><dd class="num">${(f.shown || 0) + (f.hidden || 0)}</dd></div><div><dt>On your desk</dt><dd class="num">${f.shown || 0}</dd></div><div><dt>Applied (all time)</dt><dd class="num">${f.applied || 0}</dd></div><div><dt>Passed</dt><dd class="num">${f.not_for_me || 0}</dd></div></dl></section>
<section class="paper panel"><div class="label">Source health</div><dl class="funnel">${boards.map((b) => `<div><dt>${esc(b.status)}</dt><dd class="num">${b.n}</dd></div>`).join('')}</dl><p class="note onp">${runs.length ? `Last run ${esc(when(runs[0].finished_at || runs[0].started_at, now))}.` : 'No runs yet.'}</p></section>
</div>`;
  return layout({ title: 'Insights', active: '/insights', status, nav, now, body, nonce });
}

// ---------- Applications (wave 1: from Applied decisions) ----------
const STAGES = ['Applied', 'Screen', 'Interview', 'Offer', 'Closed'];
export function renderApplications({ status, nav, now, nonce, model }) {
  const { applied } = model;
  const slip = (stage) => `<ol class="routing" aria-label="Stage: ${stage}">${STAGES.map((s, i) => `<li class="${i <= STAGES.indexOf(stage) ? 'on' : ''}">${s}</li>`).join('')}</ol>`;
  const body = `<div class="page-h"><h1>Applications</h1><p>Every job you stamped Applied. Moving one to Screen, Interview or Offer, follow-up dates and notes arrive with the applications step; this is the pipeline as it stands.</p></div>
${applied.length ? `<div class="folders">${applied.map((a) => `<article class="folder paper"><div class="tab mono">${esc(when(a.at, now))}</div>
<div class="fhead"><div><div class="kicker">${a.employer_slug ? `<a href="/company/${esc(encodeURIComponent(a.employer_slug))}">${esc(a.company)}</a>` : esc(a.company)}</div><h2 class="ftitle"><a href="/job/${esc(encodeURIComponent(a.dedupe_key))}">${esc(a.title)}</a></h2></div>${a.score != null ? `<span class="sc ${band(a.score)[0]}">${a.score}</span>` : ''}</div>
${slip('Applied')}<p class="fnote muted">No follow-up set.</p></article>`).join('')}</div>` : '<div class="caught"><h2>No applications yet.</h2><p>Stamp a job Applied on Today and it lands here.</p><a href="/">Go to today\'s desk</a></div>'}`;
  return layout({ title: 'Applications', active: '/applications', status, nav, now, body, nonce });
}

// ---------- Résumés (read-only view of Resume Copilot) ----------
export function renderResumes({ status, nav, now, nonce, model }) {
  const { rows, problem, counts } = model;
  const body = `<div class="page-h"><h1>Résumés</h1><p>Tailored versions made by Resume Copilot${counts ? ` (<span class="num">${counts.tailored || 0}</span> tailored, <span class="num">${counts.applied || 0}</span> sent)` : ''}. Tailoring from a job's page arrives with the Resume Copilot step.</p></div>
${problem ? `<p class="err">${esc(problem)}</p>` : ''}
${rows.length ? `<div class="regwrap"><table class="register"><thead><tr><th scope="col">Made</th><th scope="col">Role</th><th scope="col">Company</th><th scope="col">ATS score</th><th scope="col">Status</th></tr></thead><tbody>
${rows.map((r) => `<tr><td class="num">${esc(when(r.created_at, now))}</td><td>${r.url ? `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>` : esc(r.title)}</td><td>${esc(r.company)}</td><td>${scoreCell(r.ats_score)}</td><td><span class="status ${r.status === 'applied' ? 'ap' : r.status === 'rejected' ? 'no' : 'sv'}">${esc(r.status)}</span></td></tr>`).join('')}
</tbody></table></div>` : (problem ? '' : '<p class="empty">No tailored résumés found.</p>')}`;
  return layout({ title: 'Résumés', active: '/resumes', status, nav, now, body, nonce });
}

// ---------- Welcome ----------
export function renderWelcome({ status, nav, now, nonce, model }) {
  const { profileOk, profileProblem, jobs, runs, shown } = model;
  const step = (n, done, title, text, link) => `<li class="step paper${done ? ' done' : ''}"><span class="stepn">${n}</span><div><h2>${title}</h2><p>${text}</p>${link || ''}</div>${done ? '<span class="status ap">Done</span>' : '<span class="status sv">To do</span>'}</li>`;
  const body = `<div class="page-h"><p class="lede">Welcome to your desk.</p><p>Three things make Clearlist work. Here is where each one stands.</p></div>
<ol class="steps">
${step(1, profileOk, 'Your profile', profileOk ? 'Found and readable: matching scores every posting against it.' : esc(profileProblem || 'Not found yet.'), '<a href="/profile">Open your profile</a>')}
${step(2, jobs > 0, 'Jobs collected', jobs > 0 ? `<span class="num">${jobs}</span> postings stored from DFW employers' own job boards.` : 'The daily run has not collected any jobs yet.', '<a href="/companies">See the employers</a>')}
${step(3, shown > 0, 'Your first desk', shown > 0 ? `<span class="num">${shown}</span> jobs are waiting on today's desk.` : `No desk yet. ${runs ? 'The next daily run fills it.' : 'It fills after the first daily run.'}`, '<a href="/">Go to today\'s desk</a>')}
</ol>`;
  return layout({ title: 'Welcome', active: '/welcome', status, nav, now, body, nonce });
}
