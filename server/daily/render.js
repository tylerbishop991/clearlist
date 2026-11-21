// Server-side HTML for the daily page. Pure functions of a model; every value from the store or
// the network goes through esc() (text) or safeUrl() (links). One small inline script, allowed by
// a per-response nonce in the Content-Security-Policy.

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Only http(s) links reach the page; anything else becomes "#". */
export function safeUrl(u) {
  try {
    const url = new URL(String(u));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '#';
  } catch {
    return '#';
  }
}

export const NOT_FOR_ME_REASONS = [
  ['too-senior', 'Too senior'], ['wrong-work', 'Wrong kind of work'], ['pay', 'Pay'], ['location', 'Location or commute'],
  ['company', 'Company'], ['applied-elsewhere', 'Already applied elsewhere'], ['other', 'Other'],
];

const CSS = `
:root { --bg:#f6f6f3; --card:#fff; --ink:#1b1b19; --muted:#66655f; --line:#e1e0da; --accent:#1f5fbf; --good:#1f7a4d; --warn:#9a5b00; --bad:#a8322d; --chip:#efeee9; }
@media (prefers-color-scheme: dark) { :root { --bg:#141413; --card:#1e1e1c; --ink:#ecebe6; --muted:#9b9a94; --line:#34332f; --accent:#7fb0ff; --good:#55c48f; --warn:#e3a94a; --bad:#ec6b63; --chip:#2a2a27; } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
a { color:var(--accent); }
:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
header.top { position:sticky; top:0; z-index:2; background:var(--bg); border-bottom:1px solid var(--line); }
header.top .in { max-width:860px; margin:0 auto; padding:12px 16px; display:flex; gap:16px; align-items:center; flex-wrap:wrap; }
.brand { font-weight:700; letter-spacing:.01em; }
nav a { color:var(--muted); text-decoration:none; padding:6px 10px; border-radius:8px; }
nav a.on { color:var(--ink); background:var(--chip); }
.meta { margin-left:auto; color:var(--muted); font-size:13px; }
main { max-width:860px; margin:0 auto; padding:16px 16px 96px; }
.banner { border:1px solid var(--warn); color:var(--warn); border-radius:10px; padding:10px 14px; margin-bottom:16px; }
.banner p { margin:2px 0; }
h1 { font-size:20px; margin:8px 0 4px; } h2 { font-size:15px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); margin:28px 0 8px; }
.lead { color:var(--muted); margin:0 0 16px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; margin:12px 0; }
.card.sel { border-color:var(--accent); box-shadow:0 0 0 1px var(--accent); }
.card h3 { margin:0 0 4px; font-size:18px; line-height:1.3; }
.card h3 a { color:var(--ink); text-decoration:none; } .card h3 a:hover { text-decoration:underline; }
.sub { color:var(--muted); font-size:14px; }
.chips { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0; padding:0; list-style:none; }
.chips li { font-size:12.5px; background:var(--chip); border-radius:999px; padding:3px 10px; }
.chips li.score { font-weight:700; } .chips li.warn { color:var(--warn); } .chips li.good { color:var(--good); }
.cols { display:grid; grid-template-columns:1fr 1fr; gap:12px 20px; }
.cols h4 { margin:8px 0 4px; font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
.cols ul { margin:0; padding-left:18px; font-size:14.5px; } .cols li { margin:2px 0; }
.acts { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
button { font:inherit; font-size:14px; border:1px solid var(--line); background:var(--card); color:var(--ink); border-radius:8px; padding:8px 14px; min-height:40px; cursor:pointer; }
button.applied { color:var(--good); border-color:var(--good); } button.nfm { color:var(--bad); } button.primary { background:var(--accent); color:var(--card); border-color:var(--accent); }
details.group { background:var(--card); border:1px solid var(--line); border-radius:12px; margin:10px 0; }
details.group summary { cursor:pointer; padding:12px 16px; font-weight:600; }
details.group summary span { color:var(--muted); font-weight:400; }
table.hidden { width:100%; border-collapse:collapse; font-size:14px; } table.hidden td { padding:6px 16px; border-top:1px solid var(--line); vertical-align:top; } table.hidden td.why { color:var(--muted); }
.done li { margin:6px 0; } .done .tag { font-size:12px; border-radius:999px; padding:2px 8px; background:var(--chip); margin-right:6px; }
form.settings fieldset { border:1px solid var(--line); border-radius:12px; padding:12px 16px; margin:12px 0; background:var(--card); }
form.settings legend { font-weight:600; padding:0 6px; } form.settings label { display:block; margin:6px 0; }
form.settings input[type=number] { width:80px; font:inherit; padding:4px 6px; }
.err { color:var(--bad); } .ok { color:var(--good); }
dialog { border:1px solid var(--line); border-radius:12px; background:var(--card); color:var(--ink); max-width:420px; width:calc(100% - 32px); }
dialog label { display:block; margin:4px 0; } dialog textarea { width:100%; font:inherit; min-height:60px; }
kbd { font-size:12px; border:1px solid var(--line); border-radius:4px; padding:0 4px; color:var(--muted); }
.empty { color:var(--muted); padding:24px 0; } .more { padding:8px 16px; }
@media (max-width:600px) { .cols { grid-template-columns:1fr; } .meta { margin-left:0; width:100%; } button { min-height:44px; } }
`;

function layout({ title, active, status, body, nonce, script = '' }) {
  const nav = [['/', 'Today'], ['/filtered', 'Filtered out'], ['/settings', 'Settings']]
    .map(([href, label]) => `<a href="${href}"${active === href ? ' class="on" aria-current="page"' : ''}>${label}</a>`).join('');
  const banner = status.problems.length
    ? `<div class="banner" role="alert">${status.problems.map((p) => `<p>${esc(p)}</p>`).join('')}</div>` : '';
  const last = status.lastMatchAt || status.lastRunAt;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Clearlist</title><style nonce="${nonce}">${CSS}</style></head><body>
<header class="top"><div class="in"><span class="brand">Clearlist</span><nav>${nav}</nav>
<span class="meta">${last ? `Updated ${esc(last.slice(0, 16).replace('T', ' '))} UTC` : 'No run yet'}${status.update?.current ? ` · ${esc(status.update.current)}` : ''}</span></div></header>
<main>${banner}${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;
}

// Long requirement lines read as walls of text on a card; the posting has the full wording.
// "why shown" lines are "<ask>: you have <evidence>", so the ask is cut and the evidence kept.
function shorten(s, max = 150) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.*?): (you have .*)$/);
  if (m && t.length > max) {
    const ask = m[1].length > 70 ? `${m[1].slice(0, 69).replace(/\s+\S*$/, '')}…` : m[1];
    return `${ask}: ${m[2]}`.slice(0, max * 1.5);
  }
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : t;
}

const daysAgo = (iso, now) => (iso ? Math.max(0, Math.floor((Date.parse(now) - Date.parse(iso)) / 86400000)) : null);

function card(r, i, now) {
  const s = r.summary;
  const age = daysAgo(r.posted_at || r.first_seen_at, now);
  const chips = [
    `<li class="score" title="Match score">${esc(r.score)}</li>`,
    r.confidence === 'limited' ? '<li class="warn">Limited details</li>' : '',
    s.setup ? `<li>${esc(s.setup)}</li>` : '',
    `<li>${s.pay ? esc(s.pay) : 'Pay not listed'}</li>`,
    age !== null ? `<li>${age === 0 ? 'Posted today' : `Posted ${age} day${age === 1 ? '' : 's'} ago`}</li>` : '',
    r.reposts ? `<li class="warn" title="Closed and posted again">Reposted ${r.reposts}x in 90 days</li>` : '',
    ...s.flags.map((f) => `<li class="warn">${esc(f)}</li>`),
    r.action?.action === 'saved' ? '<li class="good">Saved</li>' : '',
  ].join('');
  const list = (title, items) => (items.length ? `<div><h4>${title}</h4><ul>${items.map((x) => `<li>${esc(shorten(x))}</li>`).join('')}</ul></div>` : '');
  return `<article class="card" data-key="${esc(r.dedupe_key)}" data-i="${i}" tabindex="-1">
<h3><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></h3>
<div class="sub">${esc(r.company)} · ${esc(r.location || 'Location not listed')}</div>
<ul class="chips">${chips}</ul>
<div class="cols">${list('Why it is shown', r.shown_because)}${list('Watch out', r.watch_out)}${list('Must have', s.mustHave.slice(0, 3))}${s.skills.length ? list('Skills asked for', [s.skills.join(', ')]) : ''}</div>
<div class="acts"><button class="applied" data-act="applied">Applied <kbd>a</kbd></button>${r.action?.action === 'saved' ? '<button data-act="cleared" title="Remove from saved">Unsave <kbd>s</kbd></button>' : '<button data-act="saved">Save <kbd>s</kbd></button>'}<button class="nfm" data-act="not_for_me">Not for me <kbd>n</kbd></button></div>
</article>`;
}

const ACTION_LABEL = { applied: 'Applied', not_for_me: 'Not for me', saved: 'Saved' };

export function renderToday({ status, shown, done, counts, now, nonce }) {
  const body = `<h1>Today</h1><p class="lead">${shown.length ? `${shown.length} job${shown.length === 1 ? '' : 's'} worth a look` : 'Nothing new to review'}${counts ? `, out of ${counts.total} checked. ${counts.hidden} were filtered out with a reason${counts.decidedEarlier ? `, and ${counts.decidedEarlier} you decided on before today ${counts.decidedEarlier === 1 ? 'is' : 'are'} not listed` : ''}.` : '.'}</p>
${shown.length ? shown.map((r, i) => card(r, i, now)).join('') : '<p class="empty">You are all caught up. Filtered-out jobs are one click away if you want to double-check.</p>'}
${done.length ? `<h2>Done</h2><ul class="done">${[...done].sort((a, b) => b.action.id - a.action.id).map((r) => `<li><span class="tag">${esc(ACTION_LABEL[r.action.action] || r.action.action)}${r.action.reason ? ` · ${esc(r.action.reason)}` : ''}</span><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a> <span class="sub">${esc(r.company)}</span> <button data-undo="${esc(r.dedupe_key)}">Undo</button></li>`).join('')}</ul>` : ''}
<dialog id="nfm"><form method="dialog"><p><strong>Why not?</strong> This helps tune what you see.</p>
${NOT_FOR_ME_REASONS.map(([v, l], i) => `<label><input type="radio" name="reason" value="${v}"${i === 0 ? ' checked' : ''}> ${l}</label>`).join('')}
<label>Note (optional)<textarea name="note" maxlength="500"></textarea></label>
<div class="acts"><button class="primary" value="ok">Save</button><button value="cancel">Cancel</button></div></form></dialog>
<p class="sub"><kbd>j</kbd>/<kbd>k</kbd> move · <kbd>o</kbd> open · <kbd>a</kbd> applied · <kbd>s</kbd> save · <kbd>n</kbd> not for me · <kbd>u</kbd> undo the latest decision</p>`;
  return layout({ title: 'Today', active: '/', status, body, nonce, script: TODAY_JS });
}

export function renderFiltered({ status, groups, total, nonce }) {
  const body = `<h1>Filtered out</h1><p class="lead">${total} job${total === 1 ? '' : 's'} hidden, each with the reason. If a group looks wrong, change it in Settings.</p>
${groups.map((g) => `<details class="group"><summary>${esc(g.label)} <span>${g.rows.length}</span></summary><table class="hidden">${g.rows.slice(0, 200).map((r) => `<tr><td><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><div class="sub">${esc(r.company)} · ${esc(r.location || '')}</div></td><td class="why">${esc(r.reasons[0] || '')}</td></tr>`).join('')}</table>${g.rows.length > 200 ? `<p class="sub more">and ${g.rows.length - 200} more</p>` : ''}</details>`).join('') || '<p class="empty">Nothing was filtered out.</p>'}`;
  return layout({ title: 'Filtered out', active: '/filtered', status, body, nonce });
}

export function renderSettings({ status, rules, showAt, levels, nonce, profileProblem }) {
  const rule = (id, name, extra = '') => `<fieldset><legend>${esc(name)}</legend><label><input type="checkbox" name="${id}.enabled"${rules[id].enabled ? ' checked' : ''}> Hide these jobs</label>${extra}</fieldset>`;
  const body = `<h1>Settings</h1><p class="lead">Filters hide a job before it is scored, and every hidden job shows which filter hid it. Saving re-checks today's jobs straight away.</p>
${profileProblem ? `<p class="err">${esc(profileProblem)}</p>` : ''}
<form class="settings" id="settings">
${rule('seniority', 'Seniority', `<div>${levels.map((l) => `<label><input type="checkbox" name="seniority.level" value="${l}"${rules.seniority.levels.includes(l) ? ' checked' : ''}> ${l[0].toUpperCase()}${l.slice(1)}</label>`).join('')}</div>`)}
${rule('chipHardware', 'Chip or hardware engineering')}
${rule('yearsAbove', 'Years of experience asked', `<label>Hide when more than <input type="number" name="yearsAbove.max" min="0" max="40" value="${esc(rules.yearsAbove.max)}"> years are required</label>`)}
${rule('secondLanguage', 'A second language required')}
${rule('mainframe', 'Mainframe roles')}
<fieldset><legend>Show line</legend><label>Show jobs scoring at least <input type="number" name="showAt" min="0" max="100" value="${esc(showAt)}"> out of 100</label></fieldset>
<div class="acts"><button class="primary" type="submit">Save and re-check</button> <span id="msg" role="status"></span></div></form>`;
  return layout({ title: 'Settings', active: '/settings', status, body, nonce, script: SETTINGS_JS });
}

// Client script: JSON posts to our own origin, then reload. No external code.
const POST = `async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}`;

const TODAY_JS = `${POST}
const cards = [...document.querySelectorAll('article.card')];
let sel = 0, busy = false;
function remember() { try { sessionStorage.setItem('clearlist.place', JSON.stringify({ sel, y: scrollY })); } catch {} }
function select(i) { if (!cards.length) return; sel = Math.max(0, Math.min(cards.length - 1, i)); cards.forEach((c, j) => c.classList.toggle('sel', j === sel)); cards[sel].focus({ preventScroll: true }); cards[sel].scrollIntoView({ block: 'nearest' }); }
async function act(card, action) {
  if (busy || !card) return;
  const key = card.dataset.key;
  let reason = null, note = null;
  if (action === 'not_for_me') {
    const d = document.getElementById('nfm');
    d.querySelector('form').reset();
    d.returnValue = '';
    d.showModal();
    const v = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue), { once: true }));
    if (v !== 'ok') return;
    reason = d.querySelector('input[name=reason]:checked').value;
    note = d.querySelector('textarea').value || null;
  }
  busy = true;
  try { await post('/api/action', { key, action, reason, note }); remember(); location.reload(); }
  catch (e) { busy = false; alert('Could not save: ' + e.message); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (b) { sel = Number(b.closest('article.card').dataset.i); act(b.closest('article.card'), b.dataset.act); }
  const u = e.target.closest('button[data-undo]');
  if (u && !busy) { busy = true; post('/api/action', { key: u.dataset.undo, action: 'cleared' }).then(() => { remember(); location.reload(); }, (err) => { busy = false; alert(err.message); }); }
});
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.target.closest('dialog, input, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  const c = cards[sel];
  if (e.key === 'j') select(sel + 1); else if (e.key === 'k') select(sel - 1);
  else if (c && e.key === 'o') { const a = c.querySelector('h3 a'); if (a.getAttribute('href') !== '#') window.open(a.href, '_blank', 'noopener'); }
  else if (c && e.key === 'a') act(c, 'applied');
  else if (c && e.key === 's') act(c, c.querySelector('button[data-act="cleared"]') ? 'cleared' : 'saved');
  else if (c && e.key === 'n') act(c, 'not_for_me');
  else if (e.key === 'u') { const u = document.querySelector('button[data-undo]'); if (u) u.click(); }
});
let place = null;
try { place = JSON.parse(sessionStorage.getItem('clearlist.place')); sessionStorage.removeItem('clearlist.place'); } catch {}
if (place && cards.length) { scrollTo(0, place.y); select(Math.min(place.sel, cards.length - 1)); }
else if (cards.length) cards[0].classList.add('sel');`;

const SETTINGS_JS = `${POST}
document.getElementById('settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, msg = document.getElementById('msg');
  const on = (id) => f.elements[id + '.enabled'].checked;
  const levels = [...f.querySelectorAll('input[name="seniority.level"]:checked')].map((x) => x.value);
  const body = {
    rejectRules: {
      // No level ticked means the rule is off; the stored levels are kept for next time.
      seniority: levels.length ? { enabled: on('seniority'), levels } : { enabled: false },
      chipHardware: { enabled: on('chipHardware') },
      yearsAbove: { enabled: on('yearsAbove'), max: Number(f.elements['yearsAbove.max'].value) },
      secondLanguage: { enabled: on('secondLanguage') },
      mainframe: { enabled: on('mainframe') },
    },
    showAt: Number(f.elements.showAt.value),
  };
  msg.className = ''; msg.textContent = 'Saving...';
  try {
    const r = await post('/api/settings', body);
    msg.className = r.warning ? 'err' : 'ok';
    msg.textContent = r.warning || ('Saved. ' + r.shown + ' job' + (r.shown === 1 ? '' : 's') + ' shown now.' + (levels.length ? '' : ' Seniority is off because no level is ticked.'));
  }
  catch (err) { msg.className = 'err'; msg.textContent = err.message; }
});`;
