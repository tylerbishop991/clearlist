// Insights and Profile (Signal), built on the skills model: your skills against what open postings ask for.
// Insights is a skills map (your strength in rows, demand across, Push / Grow / Keep / Skip), a detail
// panel per skill and a pay chart that shows the chosen skill's postings. It works without script
// (each skill is a #fragment and its panel is :target); the script adds selection, filters and the
// pay overlay. Profile lists your skills by demand and what is worth adding, linking into the map.
// Server-rendered; every stored value goes through esc(); geometry lives in SVG attributes (CSP).
import { esc, pageLayout as layout, plural } from './render.js';
import { PAY_BINS, STRONG, LEVEL } from './skills-model.js';
import { SKILL_NAMES } from '../matching/summary.js';

const k = (n) => `$${Math.round(n / 1000)}k`;
const LEVEL_WORD = { basic: 'Basic', intermediate: 'Solid', advanced: 'Strong' };
const ZONE = {
  push: ['Push', 'Lead with it: employers ask for it and you are strong in it.'],
  grow: ['Grow', 'Worth building evidence: employers ask for it and your profile shows little or none.'],
  keep: ['Keep', 'You are strong in it; fewer postings ask.'],
  skip: ['Skip for now', 'Few postings ask, and it is not a strength yet.'],
};
const LANES = [
  ['Solid or strong', (r) => (LEVEL[r.level] || 0) >= STRONG],
  ['Basic', (r) => r.level === 'basic'],
  ['Not on your profile', (r) => !r.level],
];
export const FAMILY = { app_support: 'Application support', qa_test: 'QA and testing', tech_support: 'Technical support', it_ops: 'IT operations', sre: 'Site reliability', devops: 'DevOps', sre_devops: 'SRE and DevOps' };
export const PLACE = { dfw: 'Dallas–Fort Worth', remote_us: 'Remote (US)', texas: 'Texas', us_other: 'Elsewhere in the US', remote_other: 'Remote (non-US)', non_us: 'Outside the US' };

// ---------- the map: one row of dots per strength, demand across, labels placed so they never collide ----------
function mapSvg(rows, split) {
  const W = 760, L = 16, R = 16, HEAD = 30, SUB = 28;
  const maxN = Math.max(1, ...rows.map((r) => r.n));
  const xOf = (n) => L + 14 + Math.sqrt(n / maxN) * (W - L - R - 28);
  const tw = (r) => r.name.length * 7.2 + 8;
  const lanes = LANES.map(([name, f]) => {
    const items = rows.filter(f).map((r) => ({ r, x: xOf(r.n) })).sort((a, b) => a.x - b.x || a.r.name.localeCompare(b.r.name));
    const ends = [];
    for (const it of items) {
      it.left = it.x + 10 + tw(it.r) > W - R;
      const a = it.left ? it.x - 10 - tw(it.r) : it.x - 8;
      const z = it.left ? it.x + 8 : it.x + 10 + tw(it.r);
      let s = ends.findIndex((e) => a > e + 4);
      if (s < 0) { s = ends.length; ends.push(0); }
      ends[s] = z; it.sub = s;
    }
    return { name, items, subs: Math.max(1, ends.length) };
  });
  let y = 8;
  const tops = lanes.map((ln) => { const t = y; y += HEAD + ln.subs * SUB + 10; return t; });
  const H = y + 30;
  const sx = xOf(split);
  const bands = lanes.map((ln, i) => {
    const t = tops[i], h = HEAD + ln.subs * SUB + 4;
    return `<rect x="${L}" y="${t}" width="${(sx - L).toFixed(1)}" height="${h}" rx="10" class="${i === 0 ? 'bg-keep' : 'bg-skip'}"/><rect x="${sx.toFixed(1)}" y="${t}" width="${(W - R - sx).toFixed(1)}" height="${h}" rx="10" class="${i === 0 ? 'bg-push' : 'bg-grow'}"/>`
      + `<text x="${L + 10}" y="${t + 19}" class="lane">${esc(ln.name)}</text><text x="${(sx - 10).toFixed(1)}" y="${t + 19}" class="lane" text-anchor="end">${i === 0 ? 'KEEP' : 'SKIP FOR NOW'}</text><text x="${W - R - 10}" y="${t + 19}" class="zone" text-anchor="end">${i === 0 ? 'PUSH' : 'GROW'}</text>`;
  }).join('');
  const dots = lanes.map((ln, i) => ln.items.map((it) => {
    const r = it.r, cy = tops[i] + HEAD + it.sub * SUB + 10;
    const rad = (5 + Math.sqrt(r.n) * 0.35).toFixed(1);
    // An invisible hit area over the dot and its label: a comfortable target, and the label's own box.
    const hw = r.name.length * 8.4 + 30;
    const hx = it.left ? it.x - hw + 12 : it.x - 12;
    return `<a href="#skill-${esc(r.slug)}" class="dot z-${r.zone}${r.level ? ' own' : ''}" data-s="${esc(r.slug)}" aria-label="${esc(`${r.name}: asked in ${r.n} postings; ${r.level ? `you: ${LEVEL_WORD[r.level]}` : 'not on your profile'}; ${ZONE[r.zone][0]}`)}"><rect class="hit" x="${hx.toFixed(1)}" y="${cy - 13}" width="${hw.toFixed(1)}" height="26" rx="6"/><circle cx="${it.x.toFixed(1)}" cy="${cy}" r="${rad}"/><text x="${(it.left ? it.x - 10 : it.x + 10).toFixed(1)}" y="${cy + 4}"${it.left ? ' text-anchor="end"' : ''}>${esc(r.name)}</text></a>`;
  }).join('')).join('');
  return `<svg class="smap" viewBox="0 0 ${W} ${H}" role="group" aria-label="Skills map: your strength in rows, how many postings ask across">${bands}<line x1="${sx.toFixed(1)}" y1="4" x2="${sx.toFixed(1)}" y2="${H - 30}" class="split"/>${dots}<text x="${(L + W - R) / 2}" y="${H - 8}" class="axis" text-anchor="middle">fewer postings ask  ←   how many postings ask for it   →  more ask</text></svg>`;
}

// Phones: the same rows as bars (dots would be too small to read or tap).
function mapList(rows) {
  const maxN = Math.max(1, ...rows.map((r) => r.n));
  return `<div class="slist">${LANES.map(([name, f]) => {
    const items = rows.filter(f);
    return items.length ? `<h3>${esc(name)}</h3>${items.map((r) => `<a class="srow z-${r.zone}${r.level ? ' own' : ''}" href="#skill-${esc(r.slug)}" data-s="${esc(r.slug)}"><span>${esc(r.name)}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="10" rx="5" class="track"/><rect width="${Math.max(2, (100 * r.n) / maxN).toFixed(1)}" height="10" rx="5" class="fill"/></svg><em>${r.n}</em></a>`).join('')}` : '';
  }).join('')}</div>`;
}

function payChart(all, mine) {
  const W = 440, H = 150, n = all.length, gap = 3, bw = (W - gap * (n - 1)) / n;
  const max = Math.max(1, ...all);
  const bar = (v, i, cls) => { const h = (H * v) / max; return `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" class="${cls}"/>`; };
  return `<svg class="paychart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Listed pay in $10k bands" data-max="${max}" data-h="${H}">${all.map((v, i) => bar(v, i, 'pall')).join('')}${(mine || all.map(() => 0)).map((v, i) => bar(v, i, 'pmine')).join('')}</svg>`;
}

function detail(r, m, on) {
  const pct = m.total ? Math.round((100 * r.n) / m.total) : 0;
  const diff = r.pay && m.payMedian ? Math.round((r.pay - m.payMedian) / 1000) : null;
  return `<section class="sdetail${on ? ' on' : ''}" id="skill-${esc(r.slug)}" data-s="${esc(r.slug)}" data-bins="${r.bins.join(',')}" data-name="${esc(r.name)}" data-payn="${r.payN}" data-n="${r.n}" tabindex="-1">
<small class="k">Skill</small><h2>${esc(r.name)}</h2><span class="verdict v-${r.zone}">${esc(ZONE[r.zone][0])}</span><p class="why">${esc(ZONE[r.zone][1])}</p>
<dl><div><dt>Asked in</dt><dd>${r.n} <small>(${pct}%)</small></dd></div><div><dt>Median pay</dt><dd>${r.pay ? k(r.pay) : '—'}</dd></div><div><dt>On your Today</dt><dd>${r.today} of ${m.today}</dd></div><div><dt>You</dt><dd>${r.level ? `${LEVEL_WORD[r.level]}${r.years != null ? `, ${r.years} yrs` : ''}` : 'Not listed'}</dd></div></dl>
${r.evidence ? `<p class="ev">“${esc(r.evidence)}”</p>` : `<p class="ev">${r.zone === 'grow' ? 'Not on your profile. If you have real experience with it, adding it rescores every posting that asks.' : 'Not on your profile.'}</p>`}
${diff != null ? `<p class="cos">Postings asking for it list ${diff === 0 ? 'about the same as' : diff > 0 ? `$${diff}k more than` : `$${-diff}k less than`} the overall median (${r.payN} of ${r.n} list pay).</p>` : ''}
${r.cos.length ? `<p class="cos">Most asked by ${esc(r.cos.join(', '))}.</p>` : ''}</section>`;
}

const tile = (label, big, note) => `<div class="stile"><small class="k">${label}</small><b>${big}</b><p>${note}</p></div>`;

export function renderInsights({ status, nav, now, nonce, model }) {
  const { skills: m, search, boards, lastRun, profileProblem } = model;
  const rows = m.rows;
  const first = rows.find((r) => r.zone === 'grow') || rows[0] || null;
  const push = rows.filter((r) => r.zone === 'push').slice(0, 6);
  const grow = rows.filter((r) => r.zone === 'grow').slice(0, 6);
  const chip = (r) => `<a href="#skill-${esc(r.slug)}" data-s="${esc(r.slug)}">${esc(r.name)}<span>${r.n}</span></a>`;
  const steps = [['Checked today', search.checked], ['On Today', search.today], ['Applied', search.applied], ['Heard back', search.heard], ['Offers', search.offers]];
  const body = `<div class="board sk" data-first="${first ? esc(first.slug) : ""}">
<div class="bh1"><div><h1>Insights</h1><p class="sub">Your skills against what ${m.total} open postings in your search ask for. Push what you're strong in and employers want; grow what they want and your profile doesn't show yet.</p></div></div>
${profileProblem ? `<p class="err">${esc(profileProblem)}</p>` : ''}
<div class="stiles">${tile('Open postings', m.total, 'in your search right now')}${tile('List pay', m.payN, `${m.total ? Math.round((100 * m.payN) / m.total) : 0}% say what they pay`)}${tile('Median pay', m.payMedian ? k(m.payMedian) : '—', 'of postings that list it')}${tile('Your coverage', `${m.covered} of ${m.topN}`, 'of the most asked-for skills are on your profile')}</div>
${rows.length ? `<div class="sgrid"><div><section class="scard"><small class="k">Skills map</small>
<div class="sfilter" role="group" aria-label="Show"><button type="button" data-f="all" aria-pressed="true">All skills</button><button type="button" data-f="push" aria-pressed="false">Push</button><button type="button" data-f="grow" aria-pressed="false">Grow</button><button type="button" data-f="mine" aria-pressed="false">Only mine</button></div>
<div class="smapwrap" data-f="all">${mapSvg(rows, m.demandSplit)}${mapList(rows)}</div></section>
<div class="slists"><section class="scard push"><small class="k">Push: lead with these</small><div class="schips">${push.map(chip).join('') || '<p class="note">Nothing yet: add evidence to the skills employers ask for.</p>'}</div></section>
<section class="scard grow"><small class="k">Grow: in demand, not shown yet</small><div class="schips">${grow.map(chip).join('') || '<p class="note">Nothing in demand is missing from your profile.</p>'}</div></section></div></div>
<div class="sside"><div class="scard sdetails" aria-live="polite">${rows.map((r) => detail(r, m, r === first)).join('')}</div>
<section class="scard"><small class="k" id="pay-k">Listed pay${first ? `: ${esc(first.name)} (dark) against all postings` : ''}</small>${payChart(m.bins, first ? first.bins : null)}<div class="payax"><span>${k(PAY_BINS.lo)}</span><span>$100k</span><span>$150k</span><span>$200k</span><span>${k(PAY_BINS.hi)}+</span></div><p class="note" id="pay-note">${first ? `${first.payN} of the ${first.n} postings asking for ${esc(first.name)} list pay.` : ''} Hourly pay is annualised at 2,080 hours.</p></section></div></div>` : '<div class="tdempty"><p>No postings to compare yet. The daily run fills this in.</p></div>'}
<div class="sbottom"><section class="scard"><small class="k">Your search so far</small><ol class="steps2">${steps.map(([l, n]) => `<li><b>${n}</b><span>${l}</span></li>`).join('')}</ol><p class="note">Applied counts Clearlist and Resume Copilot. Heard back is any application with a step or an outcome after applying.</p></section>
<section class="scard"><small class="k">Where the jobs come from</small><p class="srcs">${plural(boards.ok || 0, 'employer job board')} read cleanly on the last run${lastRun ? ` (${esc(new Date(lastRun).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))})` : ''}. ${boards.error || 0} failed and are retried each day; ${(boards.empty || 0) + (boards.unsupported || 0)} had no openings or use a system Clearlist can't read yet.</p></section></div>
</div>`;
  return layout({ title: 'Insights', active: '/insights', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean', script: rows.length ? MAP_JS : '' });
}

export function renderProfile({ status, nav, now, nonce, model }) {
  const { profile, problem, skills: m } = model;
  if (!profile) {
    const body = `<div class="board sk"><div class="bh1"><div><h1>Profile</h1></div></div><p class="err">${esc(problem || 'No profile found.')}</p><p class="note">Set "profilePath" in Settings, or see <a href="/profile/from-resume">the profile your résumé gives you</a>.</p></div>`;
    return layout({ title: 'Profile', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}</style>${body}`, nonce, theme: 'clean' });
  }
  const list = (v) => (Array.isArray(v) ? v : []);
  const rows = m ? m.rows : [];
  const mine = rows.filter((r) => r.level);
  const maxN = Math.max(1, ...rows.map((r) => r.n));
  const bar = (n, cls) => `<svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="8" rx="4" class="track"/><rect width="${Math.max(1.5, (100 * n) / maxN).toFixed(1)}" height="8" rx="4" class="${cls}"/></svg>`;
  const gaps = rows.filter((r) => !r.level && r.zone === 'grow').slice(0, 8);
  const strongN = mine.filter((r) => (LEVEL[r.level] || 0) >= STRONG).length;
  const own = model.own || { owned: false, versions: [] };
  // Built from your résumé: nothing to edit here. Skills change in Résumés, the rest in What you want.
  const fromResume = model.want === 'resume';
  if (own.owned && !fromResume) return renderProfileEditor({ status, nav, now, nonce, model });
  const banner = !fromResume ? '' : model.source === 'resume'
    ? `<div class="adopt"><p><b>Built from your confirmed résumé facts and What you want.</b> To change a skill, change your facts in <a href="/resumes">Résumés</a>; to change role types, places or limits, use <a href="/profile/wants">What you want</a>. <a href="/profile/from-resume">How it was built</a>.</p></div>`
    : `<div class="adopt"><p class="err"><b>Using your profile file for now</b>, because: ${esc(model.fallback || 'your résumé profile could not be built')}. It switches back by itself once that is fixed. <a href="/profile/from-resume">See why</a>.</p></div>`;
  const body = `<div class="board sk"><div class="bh1"><div><h1>Profile</h1><p class="sub">What matching knows about you. Every score on Today comes from this.</p></div><span class="pbtns"><a class="ob" href="${fromResume ? '/profile/wants' : '/profile/from-resume'}">${fromResume ? 'What you want' : 'From your résumé'}</a><a class="ob" href="/insights">Skills map</a></span></div>
${banner}${fromResume ? '' : `<form class="adopt" data-adopt><p><b>Your profile is read from ${own.path ? `<code>${esc(own.path.split(/[\\/]/).pop())}</code>` : 'a file'} outside Clearlist.</b> Make it Clearlist's own to edit it here. Clearlist keeps its own copy and every version you save; the original file is left as it is.</p><button class="cb" type="submit">Make it Clearlist's own</button></form>`}
<div class="stiles">${tile('Experience', `${esc(profile.totalYears ?? '?')} years`, `Degree: ${profile.hasDegree ? 'yes' : 'no'} · Clearance: ${profile.hasClearance ? 'yes' : 'no'}`)}${tile('Skills with evidence', mine.length || Object.keys(profile.skills || {}).length, `${strongN} solid or strong`)}${m ? tile('Market coverage', `${m.covered} of ${m.topN}`, 'of the skills postings ask for most') : ''}${tile('Looking for', plural(list(profile.targetFamilies).length, 'role'), esc(list(profile.eligibleLocations).map((l) => PLACE[l] || l).join(' · ')))}</div>
<div class="pgrid"><section class="scard"><small class="k">Your skills, most asked-for first</small>
${mine.map((r) => `<div class="psk"><h3>${esc(r.name)}<span class="lv lv-${esc(r.level)}">${LEVEL_WORD[r.level]}</span>${r.years != null ? `<span class="yr">${r.years} yrs</span>` : ''}<span class="verdict v-${r.zone}">${ZONE[r.zone][0]}</span></h3>
<div class="ask"><a href="/insights#skill-${esc(r.slug)}">Asked in ${r.n} postings</a>${bar(r.n, 'fill-have')}</div><p class="ev">${r.evidence ? esc(r.evidence) : '<span class="muted">No evidence written yet</span>'}</p></div>`).join('')}
</section>
<div><section class="scard warm"><small class="k">Worth adding evidence for</small><p class="note">Asked for often, not on your profile yet. Real evidence for one rescores every posting that asks for it.</p>
${gaps.length ? gaps.map((g) => `<a class="pgap" href="/insights#skill-${esc(g.slug)}"><b>${esc(g.name)}</b><span>${g.n}</span>${bar(g.n, 'fill-gap')}</a>`).join('') : '<p class="note">Nothing in demand is missing from your profile.</p>'}</section>
<section class="scard"><small class="k">Roles you want</small><div class="pchips">${list(profile.targetFamilies).map((f) => `<span>${esc(FAMILY[f] || String(f).replace(/_/g, ' '))}</span>`).join('')}</div>
<small class="k">Where</small><div class="pchips">${list(profile.eligibleLocations).map((l) => `<span>${esc(PLACE[l] || l)}</span>`).join('')}</div>
${list(profile.dealBreakers).length ? `<small class="k">Deal-breakers</small><div class="pchips">${list(profile.dealBreakers).map((d) => `<span>${esc(d)}</span>`).join('')}</div>` : ''}</section></div></div></div>`;
  return layout({ title: 'Profile', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}${EDIT_CSS}</style>${body}`, nonce, theme: 'clean', script: fromResume ? '' : ADOPT_JS });
}

// ---------- Editing your profile (owned by Clearlist): nothing changes until Save ----------
const FAMILY_IDS = ['app_support', 'qa_test', 'tech_support', 'it_ops', 'sre_devops'];
const PLACE_IDS = ['dfw', 'remote_us', 'texas', 'us_other'];
const ID_OF = Object.fromEntries(Object.entries(SKILL_NAMES).map(([id, name]) => [String(name).toLowerCase(), id]));

function skillRow(id, s, r) {
  const name = SKILL_NAMES[id] || id;
  const lv = LEVEL_WORD[s.level] ? s.level : 'basic';
  return `<div class="erow" data-id="${esc(id)}"><div class="eh"><b>${esc(name)}</b><span class="lv lv-${esc(lv)}" data-lvword>${LEVEL_WORD[lv]}</span>${s.years != null && s.years !== '' ? `<span class="yr" data-yrword>${esc(s.years)} yrs</span>` : '<span class="yr" data-yrword></span>'}${r ? `<span class="verdict v-${r.zone}">${ZONE[r.zone][0]}</span><a class="askn" href="/insights#skill-${esc(r.slug)}">Asked in ${r.n}</a>` : ''}<button type="button" class="ob" data-edit aria-expanded="false" aria-controls="ef-${esc(id)}">Edit</button></div>
<p class="ev" data-evword>${s.evidence ? esc(s.evidence) : '<span class="muted">No evidence written yet</span>'}</p>
<div class="ef" id="ef-${esc(id)}" hidden><fieldset class="seg"><legend>Level</legend>${['basic', 'intermediate', 'advanced'].map((l) => `<label><input type="radio" name="lv-${esc(id)}" value="${l}"${l === lv ? ' checked' : ''}><span>${LEVEL_WORD[l]}</span></label>`).join('')}</fieldset>
<label class="fy"><span>Years</span><input type="number" min="0" max="50" step="0.5" inputmode="decimal" data-years value="${esc(s.years ?? '')}"></label>
<label class="fe"><span>Evidence: what you did, where (shows on jobs as your proof)</span><textarea rows="3" maxlength="500" data-evidence>${esc(s.evidence || '')}</textarea></label>
<button type="button" class="rm" data-remove>Remove ${esc(name)}</button></div></div>`;
}

function renderProfileEditor({ status, nav, now, nonce, model }) {
  const { profile, skills: m, own } = model;
  const rows = m ? m.rows : [];
  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r]));
  const list = (v) => (Array.isArray(v) ? v : []);
  const entries = Object.entries(profile.skills && typeof profile.skills === 'object' ? profile.skills : {}).map(([id, s]) => [id, s && typeof s === 'object' ? s : {}]);
  const demand = (id) => byName.get(String(SKILL_NAMES[id] || id).toLowerCase())?.n ?? -1;
  entries.sort((a, b) => demand(b[0]) - demand(a[0]));
  const have = new Set(entries.map(([id]) => id));
  const grow = rows.filter((r) => !r.level && r.zone === 'grow' && ID_OF[r.name.toLowerCase()]).slice(0, 8);
  const others = Object.entries(SKILL_NAMES).filter(([id]) => !have.has(id)).map(([id, name]) => [id, name]).sort((a, b) => a[1].localeCompare(b[1]));
  const check = (name, value, label, on) => `<label class="tgl"><input type="checkbox" name="${name}" value="${esc(value)}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  const latest = own.versions[0]?.version;
  const body = `<div class="board sk pedit"><div class="bh1"><div><h1>Profile</h1><p class="sub">Edit what matching knows about you. Nothing changes until you save, and every saved version is kept.</p></div><span class="pbtns"><a class="ob" href="/profile/from-resume">From your résumé</a><a class="ob" href="/insights">Skills map</a></span></div>
<form id="pf" novalidate><div class="pgrid"><section class="scard"><small class="k">Your skills, most asked-for first</small><div id="skills">${entries.map(([id, s]) => skillRow(id, s, byName.get(String(SKILL_NAMES[id] || id).toLowerCase()))).join('')}</div></section>
<div><section class="scard add"><small class="k">Add a skill</small><div class="addrow"><label class="vh" for="add-q">Skill to add</label><input id="add-q" list="skill-names" placeholder="Search skills, for example Docker" autocomplete="off"><button type="button" class="ob" data-add-q>Add</button></div>
<datalist id="skill-names">${others.map(([, name]) => `<option value="${esc(name)}"></option>`).join('')}</datalist>
${grow.length ? `<small class="k">In demand, not on your profile</small><div class="growc">${grow.map((r) => `<button type="button" data-add="${esc(ID_OF[r.name.toLowerCase()])}">+ ${esc(r.name)}<span>${r.n}</span></button>`).join('')}</div>` : ''}
<p class="note">Only add what you can back with real experience: the evidence you write is what Clearlist sets against each job's requirements.</p></section>
<section class="scard"><small class="k">Basics</small><div class="basics"><label class="fy"><span>Years of work</span><input type="number" min="0" max="60" step="0.5" inputmode="decimal" name="totalYears" value="${esc(profile.totalYears ?? '')}"></label>${check('hasDegree', 'yes', 'Degree', profile.hasDegree === true)}${check('hasClearance', 'yes', 'Clearance', profile.hasClearance === true)}</div></section>
<section class="scard"><fieldset class="tgs"><legend class="k">Roles you want</legend>${FAMILY_IDS.map((f) => check('family', f, FAMILY[f] || f, list(profile.targetFamilies).includes(f))).join('')}</fieldset>
<fieldset class="tgs"><legend class="k">Where</legend>${PLACE_IDS.map((p) => check('place', p, PLACE[p] || p, list(profile.eligibleLocations).includes(p))).join('')}</fieldset></section>
<section class="scard"><small class="k">Versions</small><ol class="vers">${own.versions.map((v) => `<li><span><b>Version ${v.version}</b> · ${esc(v.note || 'Saved')} <small>${esc(new Date(v.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</small></span>${v.version === latest ? '<em>Current</em>' : `<button type="button" class="ob" data-restore="${v.version}">Restore</button>`}</li>`).join('') || '<li>Your first save starts the history.</li>'}</ol></section></div></div></form>
<template id="tpl-skill">${skillRow('__ID__', { level: 'basic' }, null)}</template>
<div class="psave" id="savebar" hidden><div class="in"><p class="n" id="changes" role="status"></p><button type="button" class="ob" data-preview>See the effect</button><button type="button" class="cb" data-save>Save and rescore</button><button type="button" class="ob quiet" data-discard>Discard</button></div></div>
<section class="fx" id="fx" role="dialog" aria-labelledby="fx-h" hidden><div class="fxh"><small class="k">If you save these changes</small><button type="button" class="ob quiet" data-close-fx>Close</button></div><h2 id="fx-h"></h2><div id="fx-body"></div></section>
</div>`;
  return layout({ title: 'Profile', active: '/profile', status, nav, now, body: `<style nonce="${nonce}">${CSS}${EDIT_CSS}</style>${body}`, nonce, theme: 'clean', script: EDIT_JS(SKILL_NAMES) });
}

const ADOPT_JS = `document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-adopt]'); if (!f) return;
  e.preventDefault(); const b = f.querySelector('button'); b.disabled = true;
  try { await post('/api/profile/adopt', {}); } catch (err) { toast('Not done: ' + err.message); b.disabled = false; return; }
  store.set('clearlist.toast', { msg: 'Your profile is now Clearlist\\'s own. Edit away.' }); location.reload();
});`;

// The draft is read from the form each time: what you see is what is saved.
const EDIT_JS = (names) => `(() => {
const NAMES = ${JSON.stringify(names)};
const form = document.getElementById('pf'), list = document.getElementById('skills'), bar = document.getElementById('savebar'), fx = document.getElementById('fx');
const tpl = document.getElementById('tpl-skill').innerHTML;
const WORD = { basic: 'Basic', intermediate: 'Solid', advanced: 'Strong' };
function draft() {
  const skills = {};
  for (const row of list.querySelectorAll('.erow:not(.removed)')) {
    const id = row.dataset.id, lv = row.querySelector('input[type=radio]:checked');
    const y = row.querySelector('[data-years]').value.trim(), ev = row.querySelector('[data-evidence]').value;
    skills[id] = { level: lv ? lv.value : 'basic' };
    if (y !== '') skills[id].years = Number(y);
    if (ev.trim()) skills[id].evidence = ev;
  }
  const checked = (n) => [...form.querySelectorAll('input[name=' + n + ']:checked')].map((x) => x.value);
  const ty = form.elements.totalYears.value.trim();
  return { skills, totalYears: ty === '' ? '' : Number(ty), hasDegree: form.elements.hasDegree.checked, hasClearance: form.elements.hasClearance.checked, targetFamilies: checked('family'), eligibleLocations: checked('place') };
}
const start = JSON.stringify(draft());
function changes() {
  const a = JSON.parse(start), b = draft(), out = [];
  for (const id of Object.keys(b.skills)) if (!a.skills[id]) out.push(NAMES[id] + ' added'); else if (JSON.stringify(a.skills[id]) !== JSON.stringify(b.skills[id])) out.push(NAMES[id] + ' edited');
  for (const id of Object.keys(a.skills)) if (!b.skills[id]) out.push(NAMES[id] + ' removed');
  for (const [k, l] of [['totalYears', 'years of work'], ['hasDegree', 'degree'], ['hasClearance', 'clearance'], ['targetFamilies', 'roles'], ['eligibleLocations', 'places']]) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(l + ' changed');
  return out;
}
function refresh() {
  const c = changes();
  bar.hidden = !c.length;
  document.getElementById('changes').innerHTML = '';
  const t = document.createElement('b'); t.textContent = c.length + (c.length === 1 ? ' change' : ' changes') + ' not saved';
  const s = document.createElement('span'); s.textContent = c.slice(0, 4).join(' · ') + (c.length > 4 ? ' · …' : '');
  document.getElementById('changes').append(t, s);
  if (!c.length) fx.hidden = true;
}
function wordsFor(row) {
  const lv = row.querySelector('input[type=radio]:checked'), y = row.querySelector('[data-years]').value.trim(), ev = row.querySelector('[data-evidence]').value.trim();
  const w = row.querySelector('[data-lvword]'); w.textContent = WORD[lv ? lv.value : 'basic']; w.className = 'lv lv-' + (lv ? lv.value : 'basic');
  row.querySelector('[data-yrword]').textContent = y ? y + ' yrs' : '';
  const e = row.querySelector('[data-evword]'); e.textContent = ev || 'No evidence written yet';
}
function addSkill(id) {
  if (!NAMES[id]) return;
  const there = list.querySelector('.erow[data-id="' + id + '"]');
  if (there) { there.classList.remove('removed'); openRow(there, true); return; }
  const wrap = document.createElement('div'); wrap.innerHTML = tpl.split('__ID__').join(id);
  const row = wrap.firstElementChild; row.querySelector('.eh b').textContent = NAMES[id]; row.querySelector('[data-remove]').textContent = 'Remove ' + NAMES[id]; row.classList.add('new');
  list.prepend(row); openRow(row, true);
  const chip = document.querySelector('[data-add="' + id + '"]'); if (chip) chip.disabled = true;
  refresh();
}
function openRow(row, open) {
  const ef = row.querySelector('.ef'), b = row.querySelector('[data-edit]');
  ef.hidden = !open; b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'Done' : 'Edit'; row.classList.toggle('open', open);
  if (open) { row.scrollIntoView({ block: 'nearest' }); row.querySelector('textarea').focus({ preventScroll: true }); }
}
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  const row = t.closest('.erow');
  if (t.hasAttribute('data-edit')) return openRow(row, row.querySelector('.ef').hidden);
  if (t.hasAttribute('data-remove')) { row.classList.add('removed'); openRow(row, false); const u = document.createElement('button'); u.type = 'button'; u.className = 'ob undo'; u.textContent = 'Undo remove'; u.dataset.undo = ''; row.querySelector('.eh').append(u); return refresh(); }
  if (t.hasAttribute('data-undo')) { row.classList.remove('removed'); t.remove(); return refresh(); }
  if (t.dataset.add) return addSkill(t.dataset.add);
  if (t.hasAttribute('data-add-q')) { const q = document.getElementById('add-q'); const id = Object.keys(NAMES).find((k) => NAMES[k].toLowerCase() === q.value.trim().toLowerCase()); if (!id) return toast('Pick a skill from the list'); q.value = ''; return addSkill(id); }
  if (t.hasAttribute('data-discard')) return location.reload();
  if (t.hasAttribute('data-close-fx')) { fx.hidden = true; return; }
  if (t.hasAttribute('data-preview')) return preview(t);
  if (t.hasAttribute('data-save')) return save(t);
  if (t.dataset.restore) return restore(t);
});
form.addEventListener('input', (e) => { const row = e.target.closest('.erow'); if (row) wordsFor(row); refresh(); });
form.addEventListener('change', (e) => { const row = e.target.closest('.erow'); if (row) wordsFor(row); refresh(); });
async function busy(b, fn) { b.disabled = true; try { await fn(); } catch (err) { toast('Not saved: ' + err.message); } finally { b.disabled = false; } }
function preview(b) {
  return busy(b, async () => {
    const { effect: x } = await post('/api/profile/preview', { draft: draft() });
    const d = x.shownAfter - x.shownBefore;
    document.getElementById('fx-h').textContent = d > 0 ? d + ' more job' + (d === 1 ? '' : 's') + ' on Today' : d < 0 ? (-d) + ' fewer job' + (d === -1 ? '' : 's') + ' on Today' : 'Today keeps ' + x.shownAfter + ' jobs';
    const body = document.getElementById('fx-body'); body.innerHTML = '';
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const big = el('p', 'big'); big.append(el('b', null, x.shownBefore + ' → ' + x.shownAfter), el('span', null, 'jobs on Today, of ' + x.jobs + ' scored'));
    body.append(big);
    const listOf = (title, items, n) => { if (!n) return; body.append(el('small', 'k', title)); const ul = el('ul', 'fxl'); for (const j of items) { const li = el('li'); const dv = el('div'); dv.append(el('b', null, j.title), el('span', null, j.company)); li.append(dv, el('em', null, (j.from ?? '–') + ' → ' + j.to)); ul.append(li); } body.append(ul); if (n > items.length) body.append(el('p', 'note', 'and ' + (n - items.length) + ' more')); };
    listOf('Join Today', x.joined, x.joinedN); listOf('Leave Today', x.left, x.leftN);
    const st = el('div', 'fxs'); for (const [v, l] of [[x.up, 'jobs score higher'], [x.down, 'jobs score lower']]) { const c = el('div'); c.append(el('b', null, String(v)), el('span', null, l)); st.append(c); } body.append(st);
    listOf('Biggest moves', x.biggest, x.biggest.length);
    fx.hidden = false; document.getElementById('fx-h').focus?.();
  });
}
function save(b) {
  return busy(b, async () => {
    const r = await post('/api/profile/save', { draft: draft(), note: changes().slice(0, 3).join(', ') });
    store.set('clearlist.toast', { msg: 'Saved as version ' + r.version + (r.shown != null ? '. ' + r.shown + ' jobs on Today now.' : '.') + (r.warning ? ' ' + r.warning : '') });
    location.reload();
  });
}
function restore(b) {
  if (changes().length) return toast('Save or discard your changes first');
  return busy(b, async () => {
    const r = await post('/api/profile/restore', { version: Number(b.dataset.restore) });
    store.set('clearlist.toast', { msg: 'Restored as version ' + r.version + '.' }); location.reload();
  });
}
window.addEventListener('beforeunload', (e) => { if (changes().length && !bar.dataset.leaving) { e.preventDefault(); } });
document.querySelector('[data-discard]').addEventListener('click', () => { bar.dataset.leaving = '1'; });
refresh();
})();`;

const EDIT_CSS = `
.adopt { display:flex; align-items:center; gap:12px 20px; flex-wrap:wrap; background:#F5F8FE; border:1px solid #C7DAFB; border-radius:16px; padding:12px 16px; margin:0 0 16px; font-size:14px; color:#1C2E55; }
.adopt p { margin:0; flex:1 1 420px; } .adopt b { color:#101114; } .adopt code { font:500 13px var(--mono); }
.pedit { padding-bottom:120px; }
.erow { border-top:1px solid #EEF0F3; padding:12px 0; } .erow:first-child { border-top:0; }
.erow .eh { display:flex; align-items:center; gap:8px; flex-wrap:wrap; } .erow .eh b { font:600 15px var(--sans); color:#101114; }
.erow .eh .ob { margin-left:auto; min-height:36px; } .erow .eh .askn { font-size:12.5px; color:#393D47; padding:6px 0; }
.erow .ev { margin:4px 0 0; font-size:13.5px; color:#393D47; }
.erow.open { background:#FBFBFC; border:1px solid #101114; border-radius:14px; padding:12px 14px; margin:6px 0; }
.erow.new { background:#FFF8F1; border:1px dashed #F0A35E; border-radius:14px; padding:12px 14px; margin:6px 0; }
.erow.removed { opacity:.55; } .erow.removed .eh b { text-decoration:line-through; }
.ef { display:grid; gap:10px; margin-top:12px; }
.seg { display:inline-flex; flex-wrap:wrap; border:0; padding:0; margin:0; gap:0; } .seg legend { font-size:12.5px; color:#393D47; margin-bottom:4px; padding:0; }
.seg label { position:relative; } .seg input { position:absolute; opacity:0; width:1px; height:1px; }
.seg span { display:inline-flex; align-items:center; min-height:40px; padding:0 14px; border:1px solid #C9CDD5; margin-left:-1px; font:600 13px var(--sans); color:#101114; background:#FFFFFF; cursor:pointer; }
.seg label:first-of-type span { border-radius:10px 0 0 10px; margin-left:0; } .seg label:last-of-type span { border-radius:0 10px 10px 0; }
.seg input:checked + span { background:#101114; border-color:#101114; color:#FFFFFF; }
.seg input:focus-visible + span { outline:2px solid #101114; outline-offset:2px; }
.fy, .fe { display:grid; gap:4px; font-size:12.5px; color:#393D47; }
.fy input { width:120px; min-height:40px; border:1px solid #C9CDD5; border-radius:10px; padding:0 10px; font:14px var(--sans); color:#101114; background:#FFFFFF; }
.fe textarea { width:100%; box-sizing:border-box; border:1px solid #C9CDD5; border-radius:10px; padding:8px 10px; font:14px/1.45 var(--sans); color:#101114; background:#FFFFFF; resize:vertical; }
.fy input:focus-visible, .fe textarea:focus-visible, .addrow input:focus-visible, .tgl input:focus-visible + span, .pedit button:focus-visible, .pedit a:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.rm { justify-self:start; min-height:36px; padding:0 12px; border:0; border-radius:8px; background:transparent; color:#B42318; font:600 13px var(--sans); cursor:pointer; }
.addrow { display:flex; gap:8px; margin:0 0 12px; } .addrow input { flex:1; min-width:0; min-height:42px; border:1px solid #C9CDD5; border-radius:10px; padding:0 12px; font:14px var(--sans); color:#101114; background:#FFFFFF; }
.growc { display:flex; flex-wrap:wrap; gap:8px; } .growc button { display:inline-flex; align-items:center; gap:6px; min-height:40px; padding:0 12px; border-radius:10px; border:1px solid #F5D0AC; background:#FFF8F1; font:600 13.5px var(--sans); color:#101114; cursor:pointer; }
.growc button span { font-weight:500; color:#7A3A06; } .growc button:disabled { opacity:.5; cursor:default; }
.basics { display:flex; flex-wrap:wrap; gap:10px 18px; align-items:flex-end; }
.tgs { border:0; padding:0; margin:0 0 12px; } .tgs legend { padding:0; }
.tgl { display:inline-flex; margin:0 6px 8px 0; position:relative; } .tgl input { position:absolute; opacity:0; width:1px; height:1px; }
.tgl span { display:inline-flex; align-items:center; min-height:40px; padding:0 14px; border-radius:999px; border:1px solid #C9CDD5; font:500 13.5px var(--sans); color:#101114; background:#FFFFFF; cursor:pointer; }
.tgl input:checked + span { background:#101114; border-color:#101114; color:#FFFFFF; }
.vers { list-style:none; margin:0; padding:0; display:grid; gap:6px; } .vers li { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:13.5px; color:#393D47; }
.vers small { font:500 11.5px var(--mono); color:#5A5F6B; } .vers em { font-style:normal; font:600 12px var(--sans); color:#0B6A47; } .vers .ob { min-height:36px; }
.psave { position:fixed; left:0; right:0; bottom:0; z-index:20; background:rgba(255,255,255,.97); border-top:1px solid #E6E8ED; box-shadow:0 -12px 30px -24px rgba(16,24,40,.35); }
.psave .in { max-width:1400px; margin:0 auto; padding:10px 24px; display:flex; align-items:center; gap:8px 10px; flex-wrap:wrap; }
.psave .n { margin:0 auto 0 0; min-width:0; } .psave .n b { display:block; font:600 14px var(--sans); color:#101114; } .psave .n span { display:block; font-size:12.5px; color:#5A5F6B; overflow-wrap:anywhere; }
.fx { position:fixed; top:76px; right:24px; bottom:84px; width:400px; max-width:calc(100vw - 32px); z-index:21; overflow:auto; background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; box-shadow:0 30px 60px -30px rgba(16,24,40,.35); padding:18px 20px; }
.fx .fxh { display:flex; justify-content:space-between; align-items:center; } .fx h2 { font:700 22px/1.2 var(--sans); margin:4px 0 8px; color:#101114; }
.fx .big { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; margin:0 0 12px; } .fx .big b { font:700 36px/1 var(--sans); color:#101114; } .fx .big span { font-size:13.5px; color:#393D47; }
.fxl { list-style:none; margin:0 0 10px; padding:0; } .fxl li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; padding:8px 0; border-top:1px solid #EEF0F3; font-size:13.5px; }
.fxl b { display:block; font-weight:600; color:#101114; overflow-wrap:anywhere; } .fxl span { font-size:12.5px; color:#5A5F6B; } .fxl em { font-style:normal; font:700 14px var(--sans); color:#0B6A47; white-space:nowrap; }
.fxs { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:0 0 12px; } .fxs div { background:#F6F7F9; border-radius:12px; padding:10px 12px; } .fxs b { display:block; font:700 22px var(--sans); color:#101114; } .fxs span { font-size:12.5px; color:#393D47; }
@media (max-width:640px) {
  .fx { left:12px; right:12px; width:auto; top:64px; bottom:150px; }
  .psave .in { padding:10px 12px; } .psave .ob, .psave .cb { min-height:44px; }
  .seg span, .tgl span, .growc button, .addrow input, .fy input, .erow .eh .ob, .rm, .vers .ob { min-height:44px; }
}
`;

// Selection follows the URL fragment, so a link to /insights#skill-sql opens on SQL and Back works.
const MAP_JS = `(() => {
const root = document.querySelector('.sk'); if (!root) return;
const panels = [...root.querySelectorAll('.sdetail')], wrap = root.querySelector('.smapwrap');
const chart = root.querySelector('.paychart'), max = +chart.dataset.max, H = +chart.dataset.h;
const mineBars = [...chart.querySelectorAll('.pmine')];
function select(slug, focus) {
  const p = panels.find((x) => x.dataset.s === slug) || panels.find((x) => x.dataset.s === root.dataset.first) || panels[0];
  if (!p) return;
  panels.forEach((x) => x.classList.toggle('on', x === p));
  root.querySelectorAll('[data-s]').forEach((el) => { if (el.closest('.sdetails')) return; el.classList.toggle('sel', el.dataset.s === p.dataset.s); if (el.classList.contains('sel')) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
  const bins = p.dataset.bins.split(',').map(Number);
  mineBars.forEach((r, i) => { const h = H * (bins[i] || 0) / max; r.setAttribute('y', (H - h).toFixed(1)); r.setAttribute('height', h.toFixed(1)); });
  document.getElementById('pay-k').textContent = 'Listed pay: ' + p.dataset.name + ' (dark) against all postings';
  document.getElementById('pay-note').textContent = p.dataset.payn + ' of the ' + p.dataset.n + ' postings asking for ' + p.dataset.name + ' list pay. Hourly pay is annualised at 2,080 hours.';
  if (focus && matchMedia('(max-width: 980px)').matches) p.scrollIntoView({ block: 'start' });
}
const fromHash = () => decodeURIComponent(location.hash.replace(/^#skill-/, ''));
window.addEventListener('hashchange', () => select(fromHash(), true));
if (location.hash.startsWith('#skill-')) select(fromHash(), false); else select(null, false);
root.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
  root.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  wrap.dataset.f = b.dataset.f;
}));
})();`;

const CSS = `
.sk .pbtns { display:flex; flex-wrap:wrap; gap:8px; }
.sk .sub { max-width:760px; }
.sk .k { display:block; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 8px; }
.sk .note { font-size:13px; color:#5A5F6B; margin:8px 0 0; }
.stiles { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:0 0 16px; }
.stile { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:18px; padding:14px 16px; min-width:0; }
.stile b { font:700 30px/1.1 var(--sans); letter-spacing:-.02em; color:#101114; } .stile p { margin:6px 0 0; font-size:13px; color:#5A5F6B; }
.scard { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; min-width:0; }
.sgrid { display:grid; grid-template-columns:minmax(0,1fr) 340px; gap:16px; align-items:start; }
.sside { display:grid; gap:16px; position:sticky; top:84px; }
.sfilter { display:flex; gap:8px; flex-wrap:wrap; margin:0 0 10px; }
.sfilter button { min-height:36px; padding:0 14px; border-radius:999px; border:1px solid #D9DCE2; background:#FFFFFF; font:600 13px var(--sans); color:#101114; cursor:pointer; }
.sfilter button[aria-pressed="true"] { background:#101114; border-color:#101114; color:#FFFFFF; }
.sfilter button:focus-visible, .sk a:focus-visible, .sk a.dot:focus-visible { outline:2px solid #101114; outline-offset:2px; }
svg.smap { display:block; width:100%; height:auto; }
.smap .bg-push { fill:#F2FBF6; } .smap .bg-grow { fill:#FFF8F1; } .smap .bg-keep { fill:#F5F8FE; } .smap .bg-skip { fill:#F6F7F9; }
.smap .lane { font:500 12px var(--sans); fill:#4A4F5A; } .smap .zone { font:700 13px var(--sans); fill:#101114; } .smap .axis { font:500 11.5px var(--mono); fill:#5A5F6B; }
.smap .split { stroke:#B4BAC5; stroke-dasharray:4 4; }
.smap a.dot { cursor:pointer; } .smap a.dot .hit { fill:transparent; } .smap a.dot:hover .hit, .smap a.dot.sel .hit { fill:rgba(16,17,20,.05); } .smap a.dot text { font:600 12.5px var(--sans); fill:#101114; paint-order:stroke; stroke:#FFFFFF; stroke-width:3px; }
.smap a.dot circle { stroke:#FFFFFF; stroke-width:2; }
.smap a.dot:hover circle, .smap a.dot.sel circle { stroke:#101114; stroke-width:2.5; }
.smap a.dot.sel text { text-decoration:underline; }
.z-push circle, .z-push .fill { fill:#1FA873; } .z-grow circle, .z-grow .fill { fill:#F0A35E; } .z-keep circle, .z-keep .fill { fill:#5B97F2; } .z-skip circle, .z-skip .fill { fill:#B4BAC5; }
.smapwrap[data-f="push"] a.dot:not(.z-push), .smapwrap[data-f="grow"] a.dot:not(.z-grow), .smapwrap[data-f="mine"] a.dot:not(.own) { opacity:.18; }
/* A filtered-out dot keeps its faint mark but not its label: text at that opacity is unreadable. */
.smapwrap[data-f="push"] a.dot:not(.z-push) text, .smapwrap[data-f="grow"] a.dot:not(.z-grow) text, .smapwrap[data-f="mine"] a.dot:not(.own) text { visibility:hidden; }
.smapwrap[data-f="mine"] .srow:not(.own), .smapwrap[data-f="push"] .srow:not(.z-push), .smapwrap[data-f="grow"] .srow:not(.z-grow) { display:none; }
.slist { display:none; }
.slist h3 { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:14px 0 4px; }
.srow { display:grid; grid-template-columns:minmax(0,1fr) 38% 36px; gap:10px; align-items:center; min-height:44px; padding:0 8px; border-radius:10px; color:#101114; text-decoration:none; font:600 14px var(--sans); }
.srow svg { width:100%; height:10px; display:block; } .srow .track, .psk .track, .pgap .track { fill:#EEF0F3; } .srow em { font-style:normal; font-weight:500; color:#5A5F6B; text-align:right; }
.srow.sel { background:#F1F3F6; }
.slists { display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-top:16px; }
.schips { display:flex; flex-wrap:wrap; gap:8px; }
.schips a { display:inline-flex; align-items:center; min-height:40px; padding:0 12px; border-radius:10px; border:1px solid #E6E8ED; font:600 13.5px var(--sans); color:#101114; text-decoration:none; }
.schips a span { font-weight:500; color:#5A5F6B; margin-left:8px; }
.push .schips a { border-color:#BDE7D2; background:#F2FBF6; } .grow .schips a { border-color:#F5D0AC; background:#FFF8F1; }
.schips a.sel { border-color:#101114; }
.sdetail { display:none; } .sdetail.on, .sdetail:target { display:block; }
.sdetails:has(.sdetail:target) .sdetail.on:not(:target) { display:none; }
.sdetail h2 { font:700 24px/1.2 var(--sans); margin:0; letter-spacing:-.02em; }
.verdict { display:inline-block; padding:3px 10px; border-radius:8px; font:600 12.5px var(--sans); }
.sdetail .verdict { margin:8px 0 6px; }
.v-push { background:#D9F5E7; color:#0B5E3F; } .v-grow { background:#FFE6D0; color:#7A3A06; } .v-keep { background:#E6EFFD; color:#1D4FB0; } .v-skip { background:#EEF0F3; color:#393D47; }
.sdetail .why { margin:0 0 12px; font-size:13.5px; color:#393D47; }
.sdetail dl { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin:0 0 12px; } .sdetail dt { font:500 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:#5A5F6B; } .sdetail dd { margin:2px 0 0; font:700 20px var(--sans); color:#101114; } .sdetail dd small { font-size:13px; font-weight:500; color:#5A5F6B; }
.sdetail .ev { font-size:14px; color:#393D47; margin:0 0 10px; } .sdetail .cos { font-size:13px; color:#5A5F6B; margin:0 0 6px; }
svg.paychart { display:block; width:100%; height:150px; margin:6px 0; } .paychart .pall { fill:#DCE5F5; } .paychart .pmine { fill:#1D4FB0; transition:height .25s var(--ease-out), y .25s var(--ease-out); }
.payax { display:flex; justify-content:space-between; font:500 12px var(--mono); color:#5A5F6B; }
.sbottom { display:grid; grid-template-columns:minmax(0,1.4fr) minmax(0,1fr); gap:16px; margin-top:16px; }
.steps2 { list-style:none; margin:0; padding:0; display:flex; flex-wrap:wrap; gap:8px; }
.steps2 li { flex:1 1 90px; display:flex; flex-direction:column; padding:10px 12px; border-radius:12px; background:#F6F7F9; position:relative; }
.steps2 b { font:700 24px var(--sans); color:#101114; } .steps2 span { font-size:13px; color:#393D47; }
.srcs { margin:0; font-size:14px; color:#101114; }
.pgrid { display:grid; grid-template-columns:minmax(0,1.6fr) minmax(0,1fr); gap:16px; align-items:start; }
.pgrid > div { display:grid; gap:16px; }
.psk { display:grid; grid-template-columns:minmax(0,1fr) 170px; gap:4px 18px; padding:12px 0; border-top:1px solid #EEF0F3; }
.psk:first-of-type { border-top:0; }
.psk h3 { margin:0; font:600 15px var(--sans); display:flex; align-items:center; gap:8px; flex-wrap:wrap; color:#101114; }
.lv { font:600 11.5px/1.6 var(--sans); padding:1px 8px; border-radius:7px; background:#EEF0F3; color:#393D47; } .lv-intermediate { background:#E6EFFD; color:#1D4FB0; } .lv-advanced { background:#D9F5E7; color:#0B6A47; }
.yr { font:500 12px var(--mono); color:#5A5F6B; }
.psk .verdict { font-size:11.5px; padding:1px 8px; }
.psk .ev { grid-column:1; margin:0; font-size:13.5px; color:#393D47; }
.psk .ask { grid-column:2; grid-row:1 / span 2; align-self:center; font-size:12.5px; }
.psk .ask a { color:#393D47; display:inline-block; padding:4px 0; } .psk svg, .pgap svg { display:block; width:100%; height:8px; margin-top:4px; }
.fill-have { fill:#1FA873; } .fill-gap { fill:#F0A35E; }
.warm { background:linear-gradient(160deg,#FFF3E7,#FFFFFF 60%); border-color:#F5D0AC; }
.pgap { display:grid; grid-template-columns:minmax(0,1fr) 46px; gap:2px 12px; padding:10px 0; border-top:1px solid #F5E3D1; align-items:center; color:#101114; text-decoration:none; }
.pgap:first-of-type { border-top:0; } .pgap b { font:600 15px var(--sans); } .pgap span { text-align:right; font:600 14px var(--sans); color:#7A3A06; } .pgap svg { grid-column:1 / -1; }
.pchips { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 12px; } .pchips span { padding:6px 12px; border-radius:999px; border:1px solid #D9DCE2; font:500 13.5px var(--sans); color:#101114; }
@media (max-width:1180px) { .stiles { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media (max-width:980px) { .sgrid, .pgrid, .sbottom { grid-template-columns:minmax(0,1fr); } .sside { position:static; } }
@media (max-width:640px) {
  svg.smap { display:none; } .slist { display:block; }
  .slists { grid-template-columns:minmax(0,1fr); }
  .scard { padding:14px; }
  .psk { grid-template-columns:minmax(0,1fr); } .psk .ask { grid-column:1; grid-row:auto; }
  .sfilter button, .schips a { min-height:44px; }
}
@media (prefers-reduced-motion: no-preference) { .scard, .stile { animation:skin .3s var(--ease-out) both; } }
@keyframes skin { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:none; } }
`;
