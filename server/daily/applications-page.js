// Applications (Signal): a flow of how every application has gone, then each company as a branch of
// roles and each role as a path of steps (with any branch off a step), follow-up chips and who you
// deal with there. Each role opens an Update panel that writes through POST /api/application.
// Server-rendered; every stored value goes through esc() or safeUrl(); no style attributes (CSP).
import { versionOf } from './results.js';
import { esc, safeUrl, pageLayout as layout, plural, monogram } from './render.js';
import { localDate } from '../matching/run.js';

const DAY = 86400000;
const dayNum = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / DAY;
const diffDays = (a, b) => Math.round(dayNum(a) - dayNum(b));
const shortDay = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
const clock = (hm) => { const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`; };
const cut = (s, n) => { const a = Array.from(String(s || '')); return a.length > n ? `${a.slice(0, n - 1).join('').trimEnd()}…` : a.join(''); };

/** When a step happens, in words: "Nov 19", "Today 2pm", "Thu 2pm", or "date to come". */
function stepWhen(step, today) {
  if (!step.on_date) return 'date to come';
  const d = diffDays(step.on_date, today);
  const day = d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d > 1 && d < 7 ? weekday(step.on_date) : shortDay(step.on_date);
  return step.on_time ? `${day} ${clock(step.on_time)}` : day;
}

/** The follow-up chip: overdue red, due today or within two days orange, later grey. */
export function followUp(app, today) {
  if (!app.follow_up_on) return null;
  const d = diffDays(app.follow_up_on, today);
  const cls = d < 0 ? 'od' : d <= 2 ? 'soon' : 'later';
  const when = d < 0 ? `overdue ${plural(-d, 'day')}` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : d < 7 ? `in ${d} days` : shortDay(app.follow_up_on);
  return { cls, when, days: d, text: app.follow_up_note || 'Follow up' };
}

const ENDINGS = { offer: ['win', 'Offer'], rejected: ['no', 'Rejected'], no_reply: ['end', 'No reply'] };

/**
 * One application as a path: Applied, then its main steps in the order added, each with any branch
 * steps under it, then how it ended (or that you are waiting). The soonest step still ahead is "now".
 */
export function pathOf(app, today, now) {
  const kids = new Map();
  for (const s of app.steps) if (s.parent_id != null) { if (!kids.has(s.parent_id)) kids.set(s.parent_id, []); kids.get(s.parent_id).push(s); }
  const ahead = app.steps.filter((s) => s.on_date && s.on_date >= today).sort((x, y) => (x.on_date + (x.on_time || '')).localeCompare(y.on_date + (y.on_time || '')) || x.id - y.id);
  const soonest = ahead[0]?.id;
  const node = (s) => ({ label: s.name, when: stepWhen(s, today), state: !s.on_date ? 'wait' : s.on_date < today ? 'done' : s.id === soonest ? 'now' : 'next', kids: (kids.get(s.id) || []).map(node) });
  const main = app.steps.filter((s) => s.parent_id == null).map(node);
  const nodes = [{ label: 'Applied', when: shortDay(localDate(app.applied_at)), state: 'done', kids: [] }, ...main];
  if (ENDINGS[app.outcome]) {
    const [state, label] = ENDINGS[app.outcome];
    nodes.push({ label, when: app.outcome_at ? shortDay(localDate(app.outcome_at)) : '', state, kids: [] });
  } else if (!main.length) {
    const d = Math.max(0, Math.floor((Date.parse(now) - Date.parse(app.applied_at)) / DAY));
    nodes.push({ label: 'No reply yet', when: d === 0 ? 'applied today' : plural(d, 'day'), state: 'wait', kids: [] });
  } else if (!main.some((n) => n.state === 'now' || n.state === 'next' || n.state === 'wait')) {
    nodes.push({ label: 'Waiting', when: 'to hear back', state: 'wait', kids: [] });
  }
  return nodes;
}

// ---------- The flow: every application's main path, merged by step name at each depth ----------
const FLOW_COLS = 5; // Applied + up to 3 steps + "Later steps"; the ending follows the last one
const STEP_FILLS = ['#5B97F2', '#7C5CFF', '#9F86FF', '#C4B5FD'];
const END_FILL = { offer: '#1FA873', rejected: '#F3B4AC', no_reply: '#D3D7DE', waiting: '#D3D7DE', noreply: '#D3D7DE' };
const END_LABEL = { offer: 'Offer', rejected: 'Rejected', no_reply: 'No reply', waiting: 'Waiting', noreply: 'No reply yet' };

export function flowModel(apps) {
  const nodes = new Map();
  const links = new Map();
  const add = (key, col, label, fill) => { const n = nodes.get(key) || { key, col, label, fill, n: 0 }; n.n += 1; nodes.set(key, n); return key; };
  for (const a of apps) {
    const main = a.steps.filter((s) => s.parent_id == null).map((s) => s.name);
    const steps = main.length > FLOW_COLS - 1 ? [...main.slice(0, FLOW_COLS - 2), 'Later steps'] : main;
    const route = [add('applied', 0, 'Applied', '#B4BAC5')];
    steps.forEach((name, i) => {
      const col = i + 1;
      route.push(add(`${col}:${name.toLowerCase()}`, col, name, STEP_FILLS[Math.min(i, STEP_FILLS.length - 1)]));
    });
    const end = a.outcome && END_LABEL[a.outcome] ? a.outcome : main.length ? 'waiting' : 'noreply';
    route.push(add(`${steps.length + 1}:@${end}`, steps.length + 1, END_LABEL[end], END_FILL[end]));
    for (let i = 1; i < route.length; i += 1) { const k = `${route[i - 1]}>${route[i]}`; links.set(k, (links.get(k) || 0) + 1); }
  }
  return { nodes: [...nodes.values()], links: [...links.entries()].map(([k, v]) => { const [a, b] = k.split('>'); return { from: a, to: b, n: v }; }) };
}

function flowSvg({ nodes, links }, total) {
  const cols = Math.max(...nodes.map((n) => n.col)) + 1;
  const W = 1100, top = 14, nodeW = 14, gap = 22;
  const byCol = Array.from({ length: cols }, (_, c) => nodes.filter((n) => n.col === c).sort((a, b) => b.n - a.n));
  const unit = Math.max(4, Math.min(18, 300 / Math.max(...byCol.map((c) => c.reduce((s, n) => s + n.n, 0)))));
  const colX = (c) => (cols === 1 ? 20 : 20 + (c * (W - 240)) / (cols - 1));
  const pos = new Map();
  let H = 0;
  byCol.forEach((col, c) => {
    let y = top;
    for (const n of col) { const h = n.n * unit; pos.set(n.key, { x: colX(c), y, h, n }); y += Math.max(h, 18) + gap; }
    H = Math.max(H, y);
  });
  const outOff = new Map(), inOff = new Map();
  const order = links.slice().sort((a, b) => pos.get(a.to).y - pos.get(b.to).y);
  const paths = order.map((l) => {
    const A = pos.get(l.from), B = pos.get(l.to), h = l.n * unit;
    const y0 = A.y + (outOff.get(l.from) || 0), y1 = B.y + (inOff.get(l.to) || 0);
    outOff.set(l.from, (outOff.get(l.from) || 0) + h); inOff.set(l.to, (inOff.get(l.to) || 0) + h);
    const x0 = A.x + nodeW, x1 = B.x, mx = (x0 + x1) / 2;
    return `<path d="M${x0},${y0}C${mx},${y0} ${mx},${y1} ${x1},${y1}L${x1},${y1 + h}C${mx},${y1 + h} ${mx},${y0 + h} ${x0},${y0 + h}Z" fill="${B.n.fill}" opacity=".3"/>`;
  }).join('');
  const rects = [...pos.values()].map(({ x, y, h, n }) => `<rect x="${x}" y="${y}" width="${nodeW}" height="${h}" rx="4" fill="${n.fill}"/><text x="${x + nodeW + 8}" y="${y + Math.min(Math.max(h, 18), 34) / 2 + 5}" class="fl"><title>${esc(n.label)}: ${n.n}</title>${esc(cut(n.label, 26))} <tspan class="fn">${n.n}</tspan></text>`).join('');
  return `<svg class="flowsvg" viewBox="0 0 ${W} ${Math.ceil(H)}" width="100%" role="img" aria-label="How your ${plural(total, 'application')} have gone">${paths}${rects}</svg>`;
}

// The same flow as rows, for narrow screens: each column a group, each node a bar.
function flowList({ nodes }) {
  const cols = Math.max(...nodes.map((n) => n.col)) + 1;
  const max = Math.max(...nodes.map((n) => n.n));
  const head = (c) => (c === 0 ? 'Applied' : `Step ${c}`);
  return `<div class="flowlist" aria-hidden="true">${Array.from({ length: cols }, (_, c) => nodes.filter((n) => n.col === c).sort((a, b) => b.n - a.n)).map((col, c) => `<div class="fcol"><small>${c === 0 ? 'Start' : head(c)}</small><ul>${col.map((n) => `<li><span class="fname">${esc(cut(n.label, 34))}</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="${Math.max(4, (100 * n.n) / max).toFixed(1)}" height="8" rx="3" fill="${n.fill}"/></svg><b>${n.n}</b></li>`).join('')}</ul></div>`).join('')}</div>`;
}

// ---------- The tree ----------
const STATE_WORD = { done: 'done', now: 'coming up next', next: 'planned', wait: 'waiting', win: 'offer', no: 'ended', end: 'ended' };
const nodeHtml = (n) => `<li class="n ${n.state}"><span class="dot" aria-hidden="true"></span><span class="lab"><b>${esc(n.label)}</b>${n.when ? `<small>${esc(n.when)}</small>` : ''}<span class="vh"> (${STATE_WORD[n.state]})</span></span>${n.kids.length ? `<ul class="br" aria-label="Branches from ${esc(n.label)}">${n.kids.map(nodeHtml).join('')}</ul>` : ''}</li>`;

const STEP_NAMES = ['Recruiter screen', 'Hiring manager', 'Round 1 · technical', 'Round 2 · panel', 'Take-home', 'Final round', 'Reference check'];
const OUTCOME_CHOICES = [['', 'Waiting'], ['offer', 'Offer'], ['rejected', 'Rejected'], ['no_reply', 'No reply']];

// Résumé names already used, so the same résumé is always spelled the same way (and replies compare).
// "Backend QA" and "backend qa" are one name: the first spelling used is the one offered.
const resumeNames = (apps, versions = []) => {
  const byKey = new Map();
  // Your résumé versions first, so a sent résumé is always counted for the right one.
  for (const v of versions) { const n = String(v.name || ''); if (v.ok && n && !byKey.has(n.toLowerCase())) byKey.set(n.toLowerCase(), n); }
  // Past labels too, but once you have versions only ones that count for a version: a hand-typed one would not be counted.
  for (const a of [...apps].sort((x, y) => x.id - y.id)) if (a.resume && !byKey.has(a.resume.toLowerCase()) && (!versions.length || versionOf(a.resume, versions))) byKey.set(a.resume.toLowerCase(), a.resume);
  return `<datalist id="resumenames">${[...byKey.values()].sort((x, y) => x.localeCompare(y)).map((r) => `<option value="${esc(r)}"></option>`).join('')}</datalist>`;
};

function updatePanel(a) {
  const p = `a${a.id}`;
  const opts = a.steps.map((s) => `<option value="${s.id}">${esc(cut(s.name, 40))}${s.on_date ? ` · ${esc(shortDay(s.on_date))}` : ''}</option>`).join('');
  const form = (op, done, inner) => `<form class="af" data-op="${op}" data-id="${a.id}" data-done="${esc(done)}">${inner}</form>`;
  const field = (id, label, input) => `<label class="fld" for="${p}-${id}"><span>${label}</span>${input}</label>`;
  return `<details class="upd" id="upd-${a.id}"><summary>Update</summary><div class="updin">
${form('step', 'Step added', `<h4>Add a step</h4>${field('name', 'What happened or is planned', `<input id="${p}-name" name="name" required maxlength="80" list="stepnames" autocomplete="off">`)}
<div class="two">${field('date', 'Date', `<input id="${p}-date" name="date" type="date">`)}${field('time', 'Time', `<input id="${p}-time" name="time" type="time">`)}</div>
${a.steps.length ? field('parent', 'Branches from', `<select id="${p}-parent" name="parentId"><option value="">Nothing: next on the main path</option>${opts}</select>`) : ''}<button class="cb" type="submit">Add step</button>`)}
${form('follow_up', 'Follow-up saved', `<h4>Follow-up</h4>${field('fu', 'Date', `<input id="${p}-fu" name="date" type="date" required value="${esc(a.follow_up_on || '')}">`)}${field('fut', 'What for', `<input id="${p}-fut" name="text" maxlength="200" value="${esc(a.follow_up_note || '')}">`)}
<div class="btns"><button class="cb" type="submit">Save follow-up</button>${a.follow_up_on ? '<button class="ob" type="submit" data-clear formnovalidate>Clear</button>' : ''}</div>`)}
${form('outcome', 'Outcome saved', `<h4>Outcome</h4>${field('out', 'Where it stands', `<select id="${p}-out" name="outcome">${OUTCOME_CHOICES.map(([v, l]) => `<option value="${v}"${(a.outcome || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}<button class="cb" type="submit">Save outcome</button>`)}
${form('people', 'Saved', `<h4>Details</h4>${field('rec', 'Recruiter', `<input id="${p}-rec" name="recruiter" maxlength="120" value="${esc(a.recruiter || '')}" autocomplete="off">`)}${field('ref', 'Referred by', `<input id="${p}-ref" name="referral" maxlength="120" value="${esc(a.referral || '')}" autocomplete="off">`)}${field('res', 'Résumé sent', `<input id="${p}-res" name="resume" maxlength="120" value="${esc(a.resume || '')}" list="resumenames" autocomplete="off">`)}<button class="cb" type="submit">Save</button>`)}
${form('note', 'Note added', `<h4>Note</h4>${field('note', 'Add a note', `<textarea id="${p}-note" name="text" rows="3" maxlength="2000" required></textarea>`)}<button class="cb" type="submit">Add note</button>${a.notes.length ? `<ol class="notes">${a.notes.map((n) => `<li><small>${esc(shortDay(localDate(n.at)))}</small> ${esc(n.text)}</li>`).join('')}</ol>` : ''}`)}
</div></details>`;
}

const scoreBadge = (s) => {
  if (s == null || !Number.isFinite(Number(s))) return '';
  const n = Math.round(Number(s));
  return `<span class="sc2 ${n >= 80 ? 'f-hi' : n >= 65 ? 'f-mid' : 'f-lo'}" aria-label="Match ${n} of 100">${n}</span>`;
};
const coKey = (a) => String(a.company || 'Company not given').trim().toLowerCase();

// Which résumé: the one you marked sent, and for an open application the base that fits it best
// (the résumé agent's matcher), linked to that résumé tuned for the job.
const FIT_WORD = { apply: 'fits', 'apply with gaps': 'fits, with gaps' };
function resumeLine(a) {
  const p = a.pick;
  const href = p ? (a.sourced_id ? `/job/${encodeURIComponent(a.dedupe_key)}#resume` : `/tune?base=${encodeURIComponent(p.id)}`) : '';
  const link = p ? `<a href="${esc(href)}">${esc(p.name)}</a>` : '';
  const pick = !p ? '' : p.fits ? `${a.resume ? 'Best fit' : 'Résumé to use'}: ${link} <span class="rfit">${FIT_WORD[p.verdict] || 'fits'}</span>`
    : `No résumé is a close fit; the nearest is ${link}`;
  const sent = a.resume ? `Résumé sent: <b>${esc(a.resume)}</b>` : '';
  return sent || pick ? `<p class="rres">${[sent, pick].filter(Boolean).join(' · ')}</p>` : '';
}

function roleHtml(a, peers, today, now) {
  const fu = followUp(a, today);
  const same = a.recruiter ? peers.filter((o) => o.id !== a.id && o.recruiter && o.recruiter.toLowerCase() === a.recruiter.toLowerCase()) : [];
  const who = same.length ? `Same recruiter as ${same.map((o) => esc(o.title || 'another role')).join(' and ')} (${esc(a.recruiter)})` : a.recruiter ? `Recruiter: ${esc(a.recruiter)}` : '';
  const title = a.sourced_id ? `<a href="/job/${esc(encodeURIComponent(a.dedupe_key))}">${esc(a.title || 'Untitled role')}</a>`
    : a.url ? `<a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener noreferrer">${esc(a.title || 'Untitled role')}</a>` : esc(a.title || 'Untitled role');
  return `<li class="role${ENDINGS[a.outcome] && a.outcome !== 'offer' ? ' ended' : ''}"><div class="rh"><b class="rt">${title}</b>${scoreBadge(a.score)}${fu ? `<span class="fu ${fu.cls}"><i aria-hidden="true"></i>${esc(cut(fu.text, 60))} · ${esc(fu.when)}</span>` : ''}</div>
${who ? `<p class="rn">${who}</p>` : ''}${resumeLine(a)}${a.notes[0] ? `<p class="rn note">${esc(cut(a.notes[0].text, 160))}</p>` : ''}
<ol class="path" aria-label="Steps for ${esc(a.title || 'this role')}">${pathOf(a, today, now).map(nodeHtml).join('')}</ol>${updatePanel(a)}</li>`;
}

// Add one Clearlist never saw: company, role, an optional link and the day you applied (today by default).
function addForm(today) {
  return `<details class="addapp"><summary class="cb">Add an application</summary><form class="af" data-new data-done="Application added">
<label class="fld" for="new-co"><span>Company</span><input id="new-co" name="company" required maxlength="200" autocomplete="organization"></label>
<label class="fld" for="new-role"><span>Role</span><input id="new-role" name="title" required maxlength="300" autocomplete="off"></label>
<label class="fld" for="new-url"><span>Link to the posting (optional)</span><input id="new-url" name="url" type="url" maxlength="2000" placeholder="https://" autocomplete="off"></label>
<label class="fld" for="new-on"><span>Applied on</span><input id="new-on" name="appliedOn" type="date" max="${today}" value="${today}" required></label>
<button class="cb" type="submit">Add application</button></form></details>`;
}

// Sort: what needs you soonest first (an overdue follow-up, then the nearest), then the newest.
const urgency = (a, today) => { const f = followUp(a, today); const open = !ENDINGS[a.outcome] || a.outcome === 'offer'; return [open ? 0 : 1, f ? f.days : 9999, -Date.parse(a.applied_at)]; };
const cmp = (x, y) => { for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/** Results by résumé version, from the Résumé sent and outcome on each application. */
function resultsStrip(model) {
  const r = model.results;
  // Final versions, plus any you sent that is back in review, so no send disappears from the strip.
  const vs = (model.versions || []).filter((v) => v.ok || r?.byVersion?.[v.id]?.sent);
  if (!vs.length || !r) return '';
  const cells = vs.map((v) => { const x = r.byVersion[v.id] || { sent: 0, heard: 0, interviews: 0, offers: 0 }; return `<li><b>${esc(v.name)}</b><span class="num">sent ${x.sent} · heard back ${x.heard} · interviews ${x.interviews}${x.offers ? ` · offers ${x.offers}` : ''}</span></li>`; }).join('');
  const hint = r.noResume ? `<p class="rsnote">${r.noResume === 1 ? '1 application has' : `${r.noResume} applications have`} no Résumé sent yet: add it under Details so it counts.</p>` : '';
  const odd = r.unmatched ? `<p class="rsnote">${r.unmatched === 1 ? '1 application names' : `${r.unmatched} applications name`} a résumé that isn't one of your versions (${(r.unmatchedNames || []).slice(0, 3).map((n) => `“${esc(n)}”`).join(', ')}${(r.unmatchedNames || []).length > 3 ? ', …' : ''}), so ${r.unmatched === 1 ? 'it is' : 'they are'} not counted. Pick a version name under Details to count ${r.unmatched === 1 ? 'it' : 'them'}.</p>` : '';
  return `<section class="rstrip" aria-labelledby="a-res"><h2 id="a-res" class="rsh">By résumé version</h2><ul>${cells}</ul>${hint}${odd}</section>`;
}

export function renderApplications({ status, nav, now, nonce, model }) {
  const apps = model.apps || [];
  const pending = model.copilot?.pending || 0;
  const today = localDate(now);
  const groups = new Map();
  for (const a of apps) { const k = coKey(a); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
  const companies = [...groups.values()].map((roles) => roles.sort((x, y) => cmp(urgency(x, today), urgency(y, today))))
    .sort((x, y) => cmp(urgency(x[0], today), urgency(y[0], today)));
  const due = apps.filter((a) => { const f = followUp(a, today); return f && f.days <= 0 && (!ENDINGS[a.outcome] || a.outcome === 'offer'); }).length;
  const offers = apps.filter((a) => a.outcome === 'offer').length;
  const lede = apps.length ? `${plural(apps.length, 'application')} at ${companies.length} ${companies.length === 1 ? 'company' : 'companies'} · ${plural(due, 'follow-up')} due · ${plural(offers, 'offer')}` : '';
  const flow = apps.length ? flowModel(apps) : null;
  const tree = companies.map((roles) => {
    const c = roles[0];
    const name = c.company || 'Company not given';
    const refs = [...new Set(roles.map((r) => r.referral).filter(Boolean))];
    const meta = [plural(roles.length, 'role'), ...refs.map((r) => `referral: ${esc(r)}`)].join(' · ');
    const slug = roles.find((r) => r.employer_slug)?.employer_slug;
    return `<section class="co"><header><span class="lg" aria-hidden="true">${esc(monogram(name).letters)}</span><div class="coh"><h2>${slug ? `<a href="/company/${esc(encodeURIComponent(slug))}">${esc(name)}</a>` : esc(name)}</h2><small>${meta}</small></div></header>
<ul class="roles">${roles.map((a) => roleHtml(a, roles, today, now)).join('')}</ul></section>`;
  }).join('');
  const body = `<style nonce="${nonce}">${CSS}</style><div class="board apps">
<div class="bh1"><div><h1>Applications</h1><p class="sub">${apps.length ? esc(lede) : 'What happened after you applied: replies, rounds, follow-ups and outcomes.'}</p></div>${addForm(today)}</div>
${pending ? `<form class="importc" data-import><p><b>${plural(pending, 'application')}</b> you marked Applied in Resume Copilot ${pending === 1 ? 'is' : 'are'} not here yet. Bringing ${pending === 1 ? 'it' : 'them'} in reads Resume Copilot and changes nothing there.</p><button class="cb" type="submit">Bring ${pending === 1 ? 'it' : 'them'} in</button></form>` : ''}
${apps.length ? `<section class="card flowcard" aria-labelledby="flow-h"><h2 id="flow-h" class="cardh">How your applications have gone</h2>${flowSvg(flow, apps.length)}${flowList(flow)}
<div class="legend" aria-hidden="true"><span class="lgd l-rep">First reply</span><span class="lgd l-rnd">Later steps</span><span class="lgd l-win">Offer</span><span class="lgd l-no">Rejected</span><span class="lgd l-wait">Waiting or no reply</span></div></section>
<datalist id="stepnames">${STEP_NAMES.map((s) => `<option value="${esc(s)}"></option>`).join('')}</datalist>${resumeNames(apps, model.versions || [])}${resultsStrip(model)}${tree}`
    : '<div class="tdempty"><h2>No applications yet.</h2><p>Stamp a job Applied on Today or Jobs and it lands here. For one you applied to elsewhere, use Add an application.</p><a href="/">Go to Today</a></div>'}
</div>`;
  return layout({ title: 'Applications', active: '/applications', status, nav, now, body, nonce, theme: 'clean', script: APPS_JS });
}

const APPS_JS = `const OPEN_KEY = 'clearlist.apps.open';
// Open one role's Update panel: after a save (remembered), or from a link such as Today's "Open" (#upd-12).
const again = store.get(OPEN_KEY) || (location.hash.startsWith('#upd-') ? location.hash.slice(5) : null);
if (again) { const d = document.getElementById('upd-' + again); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); } }
async function sendNew(e, f, url, body, done) {
  e.preventDefault();
  const buttons = [...f.querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  let out;
  try { out = await post(url, body); }
  catch (err) { toast('Not saved: ' + err.message); buttons.forEach((b) => { b.disabled = false; }); return; }
  if (out && out.id) store.set(OPEN_KEY, String(out.id));
  store.set('clearlist.toast', { msg: done(out) });
  location.reload();
}
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-new]'); if (!f) return;
  sendNew(e, f, '/api/applications/new', Object.fromEntries(new FormData(f)), (o) => (o.created ? 'Application added' : 'That one was already here'));
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-import]'); if (!f) return;
  sendNew(e, f, '/api/applications/import', {}, (o) => (o.added + o.joined) + ' brought in from Resume Copilot');
});
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-op]'); if (!f) return;
  e.preventDefault();
  const body = { id: Number(f.dataset.id), op: f.dataset.op };
  for (const [k, v] of new FormData(f)) body[k] = k === 'parentId' ? (v ? Number(v) : null) : v;
  if (e.submitter && e.submitter.hasAttribute('data-clear')) { body.date = ''; body.text = ''; }
  const buttons = [...f.querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  try { await post('/api/application', body); }
  catch (err) { toast('Not saved: ' + err.message); buttons.forEach((b) => { b.disabled = false; }); return; }
  store.set(OPEN_KEY, f.dataset.id);
  store.set('clearlist.toast', { msg: e.submitter && e.submitter.hasAttribute('data-clear') ? 'Follow-up cleared' : f.dataset.done });
  location.reload();
});`;

const CSS = `
.apps .rstrip { margin:18px 0 0; padding:14px 16px; border:1px solid #E6E8ED; border-radius:16px; background:#FFFFFF; } .apps .rsh { margin:0 0 8px; font:600 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; }
.apps .rstrip ul { margin:0; padding:0; list-style:none; display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:8px 16px; } .apps .rstrip li { display:grid; gap:2px; font-size:13.5px; } .apps .rstrip li span { color:#5A5F6B; } .apps .rsnote { margin:8px 0 0; font-size:13px; color:#6B4500; }
.apps .bh1 { align-items:flex-start; }
.addapp { position:relative; }
.addapp > summary { list-style:none; } .addapp > summary::-webkit-details-marker { display:none; }
.addapp > summary:focus-visible, .importc .cb:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.addapp:not([open]) > form { display:none; }
.addapp > form { width:min(380px, calc(100vw - 32px)); box-sizing:border-box; margin-top:10px; background:#FFFFFF; }
.importc { display:flex; align-items:center; justify-content:space-between; gap:12px 20px; flex-wrap:wrap; background:#FFFFFF; border:1px solid #C7DAFB; border-radius:16px; padding:14px 18px; margin:0 0 14px; }
.importc p { margin:0; color:#393D47; font-size:14px; flex:1 1 320px; } .importc b { color:#101114; }
.apps .card { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:18px 20px; margin-top:4px; }
.apps .cardh { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin:0 0 10px; }
.flowsvg { display:block; }
.flowsvg .fl { font:600 13px var(--sans); fill:#101114; } .flowsvg .fn { font-weight:500; fill:#5A5F6B; }
.flowlist { display:none; }
.legend { display:flex; gap:8px 16px; flex-wrap:wrap; font-size:12.5px; color:#5A5F6B; margin-top:8px; }
.lgd::before { content:""; display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:6px; vertical-align:-1px; }
.l-rep::before { background:#5B97F2; } .l-rnd::before { background:#7C5CFF; } .l-win::before { background:#1FA873; } .l-no::before { background:#F3B4AC; } .l-wait::before { background:#D3D7DE; }
.apps .co { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:20px; padding:16px 20px; margin-top:14px; }
.apps .co > header { display:flex; gap:12px; align-items:center; min-width:0; }
.apps .co .lg { flex:none; width:40px; height:40px; border-radius:11px; background:#101114; color:#FFFFFF; display:grid; place-items:center; font:700 14px var(--sans); }
.apps .coh { min-width:0; } .apps .coh h2 { font:700 17px/1.3 var(--sans); margin:0; overflow-wrap:anywhere; } .apps .coh h2 a { display:inline-block; padding:2px 0; color:#101114; text-decoration:none; } .apps .coh h2 a:hover { text-decoration:underline; }
.apps .coh small { color:#5A5F6B; font-size:13px; overflow-wrap:anywhere; }
.roles { list-style:none; margin:12px 0 0 19px; padding:0 0 0 22px; border-left:2px solid #E6E8ED; }
.role { position:relative; padding:12px 0 10px; min-width:0; }
.role::before { content:""; position:absolute; left:-22px; top:24px; width:16px; height:2px; background:#E6E8ED; }
.rh { display:flex; align-items:center; gap:6px 10px; flex-wrap:wrap; min-width:0; }
.rt { font:600 15px/1.35 var(--sans); overflow-wrap:anywhere; min-width:0; } .rt a { color:#101114; text-decoration:none; } .rt a:hover { text-decoration:underline; }
.role.ended .rt a, .role.ended .rt { color:#393D47; }
.sc2 { font:700 13px var(--sans); font-variant-numeric:tabular-nums; }
.rres { margin:6px 0 0; font-size:13.5px; color:#393D47; overflow-wrap:anywhere; } .rres b { color:#101114; } .rres a { color:#101114; font-weight:600; text-decoration:underline; text-underline-offset:2px; }
.rfit { display:inline-block; margin-left:4px; padding:1px 7px; border-radius:7px; background:#E3F5EC; color:#0B6A47; font:600 12px/1.5 var(--sans); }
.rn { margin:4px 0 0; font-size:13px; color:#5A5F6B; overflow-wrap:anywhere; } .rn.note { font-style:italic; }
.fu { display:inline-flex; align-items:center; gap:6px; font:600 12px/1.5 var(--sans); border-radius:8px; padding:3px 8px; max-width:100%; overflow-wrap:anywhere; }
.fu i { flex:none; width:7px; height:7px; border-radius:50%; }
.fu.od { background:#FDE4E1; color:#B42318; } .fu.od i { background:#B42318; }
.fu.soon { background:#FFE6D0; color:#7A3A06; } .fu.soon i { background:#F0A35E; }
.fu.later { background:#EEF0F3; color:#4A4F5A; } .fu.later i { background:#B4BAC5; }
.path { list-style:none; margin:12px 0 0; padding:0; display:flex; align-items:flex-start; flex-wrap:wrap; row-gap:12px; }
.path .n { position:relative; display:grid; grid-template-columns:16px minmax(0,auto); align-items:start; padding-right:34px; min-width:0; }
.path > .n:not(:last-child)::after { content:""; position:absolute; right:6px; top:8px; width:22px; height:2px; background:#D3D7DE; }
.dot { flex:none; width:16px; height:16px; box-sizing:border-box; border-radius:50%; border:2px solid #B4BAC5; background:#FFFFFF; margin-top:1px; }
.lab { margin-left:8px; min-width:0; } .lab b { display:block; font:600 13px/1.3 var(--sans); color:#101114; overflow-wrap:anywhere; } .lab small { font:500 11px var(--mono); color:#5A5F6B; }
.n.done > .dot { background:#1FA873; border-color:#1FA873; }
.n.now > .dot { background:#7C5CFF; border-color:#7C5CFF; box-shadow:0 0 0 4px #E7E0FF; }
.n.wait > .dot, .n.next > .dot, .n.end > .dot { border-style:dashed; }
.n.next > .dot { border-color:#7C5CFF; }
.n.no > .dot { background:#F3B4AC; border-color:#E0786B; } .n.no > .lab b { color:#8A2B1D; }
.n.win > .dot { background:#1FA873; border-color:#1FA873; box-shadow:0 0 0 4px #D9F5E7; } .n.win > .lab b { color:#0B6A47; }
.br { list-style:none; grid-column:1 / -1; margin:8px 0 0 7px; padding:4px 0 0 18px; border-left:2px dashed #C4B5FD; display:grid; gap:8px; }
.br .n { padding-right:0; }
.upd { margin-top:12px; }
.upd > summary { display:inline-flex; align-items:center; min-height:36px; padding:0 14px; border:1px solid #D9DCE2; border-radius:10px; font:600 13px var(--sans); color:#101114; cursor:pointer; list-style:none; transition:background-color .16s var(--ease); }
.upd > summary::-webkit-details-marker { display:none; }
.upd > summary::after { content:""; width:7px; height:7px; margin-left:10px; border-right:2px solid currentColor; border-bottom:2px solid currentColor; transform:translateY(-2px) rotate(45deg); transition:transform .16s var(--ease); }
.upd[open] > summary::after { transform:translateY(2px) rotate(-135deg); }
.upd > summary:hover { background:#F6F7F9; }
.upd > summary:focus-visible, .apps a:focus-visible, .af input:focus, .af input:focus-within, .af select:focus, .af textarea:focus, .af .cb:focus-visible, .af .ob:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.upd:not([open]) > .updin { display:none; }
.updin { display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:12px; margin-top:12px; }
.af { border:1px solid #E6E8ED; border-radius:14px; padding:14px; display:grid; gap:10px; align-content:start; background:#FBFBFC; min-width:0; }
.af h4 { margin:0; font:600 14px var(--sans); color:#101114; }
.fld { display:grid; gap:4px; min-width:0; } .fld span { font:500 12.5px var(--sans); color:#393D47; }
.af input, .af select, .af textarea { width:100%; min-width:0; box-sizing:border-box; min-height:40px; padding:8px 10px; border:1px solid #C9CDD5; border-radius:10px; font:14px var(--sans); color:#101114; background:#FFFFFF; }
.af textarea { resize:vertical; }
.af .two { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:10px; }
.af .btns { display:flex; gap:8px; flex-wrap:wrap; }
.af .cb, .af .ob { justify-self:start; }
.notes { list-style:none; margin:4px 0 0; padding:0; display:grid; gap:6px; font-size:13px; color:#393D47; overflow-wrap:anywhere; } .notes small { font:500 11px var(--mono); color:#5A5F6B; }
@media (max-width:900px) {
  .flowsvg { display:none; }
  .flowlist { display:grid; gap:12px; }
  .fcol small { display:block; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin-bottom:4px; }
  .fcol ul { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
  .fcol li { display:grid; grid-template-columns:minmax(0,1fr) minmax(60px,34%) 28px; gap:10px; align-items:center; font-size:13.5px; }
  .fname { font-weight:600; color:#101114; overflow-wrap:anywhere; } .fcol svg { width:100%; height:8px; } .fcol b { font-variant-numeric:tabular-nums; text-align:right; }
}
@media (max-width:600px) {
  .apps .co { padding:14px; border-radius:16px; }
  .roles { margin-left:6px; padding-left:14px; } .role::before { left:-14px; width:10px; }
  .path { flex-direction:column; row-gap:10px; } .path .n { padding-right:0; }
  .path > .n:not(:last-child)::after { right:auto; left:7px; top:20px; width:2px; height:12px; }
  .upd > summary, .af input, .af select, .af textarea { min-height:44px; }
  .af .two { grid-template-columns:1fr; }
  .updin { grid-template-columns:minmax(0,1fr); }
  .addapp > form { position:static; width:auto; margin-top:10px; }
  .addapp > summary { width:100%; }
}
@media (prefers-reduced-motion: no-preference) {
  .apps .co, .apps .card { animation:appin .32s var(--ease-out) both; }
  .apps .co:nth-of-type(2) { animation-delay:30ms; } .apps .co:nth-of-type(3) { animation-delay:60ms; } .apps .co:nth-of-type(n+4) { animation-delay:90ms; }
}
@keyframes appin { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:none; } }
`;
