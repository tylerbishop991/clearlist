// The Jobs sorting rack: every open job as a slip, score up the page, place across. A show line
// you drag previews what Today would show at that score; "Use this line" saves it.
// Server-drawn SVG (works without script); RACK_JS adds the drag, peek and tray.
import { esc, reasonText } from './render.js';

export const PLACES = [
  ['dfw', 'DFW'], ['remote_us', 'Remote US'], ['texas', 'Texas'], ['us_other', 'Elsewhere US'],
  ['remote_other', 'Remote abroad'], ['non_us', 'Outside US'], ['unknown', 'Unclear'],
];
const band = (s) => (s >= 80 ? 'strong' : s >= 65 ? 'good' : 'fair');
// A job Today would show at some line: shown now, or hidden only because its score is low.
const lineable = (j) => j.status === 'shown' || j.group === 'low-score';

/** Compact rows for the client: [key, title, company, place, score, lineable, reason, action]. */
export function rackRows(jobs) {
  return jobs.map((j) => [j.key, j.title, j.company, j.place, j.score, lineable(j) ? 1 : 0, j.status === 'shown' ? '' : (j.reason || ''), j.action || '']);
}

/**
 * Slip positions. Desktop: columns side by side, score up (y), same-score slips stack right.
 * Phone: lanes stacked, score right (x), same-score slips stack down. Overflow shows "+n".
 */
function layout(jobs, eligible, phone) {
  const cols = PLACES.map(([id, name]) => ({ id, name, wide: eligible.has(id), jobs: jobs.filter((j) => j.place === id) }));
  const geo = phone
    ? { W: 358, axis: 0, lane: 44, gap: 6, top: 18, sw: 3, sh: 6, step: 3.3, x0: 18, x1: 348 }
    : { W: 1120, H: 520, axis: 48, top: 12, bottom: 12, sw: 10, sh: 4, stepX: 12 };
  const slips = [];
  const more = [];
  if (!phone) {
    const unit = (geo.W - geo.axis) / cols.reduce((n, c) => n + (c.wide ? 2 : 1), 0);
    let x = geo.axis;
    const y = (s) => geo.top + (100 - s) / 100 * (geo.H - geo.top - geo.bottom);
    for (const c of cols) {
      c.x = x; c.w = unit * (c.wide ? 2 : 1);
      // Same whole score stacks to the right; a row that will not fit ends in "+n".
      const room = Math.max(2, Math.floor((c.w - 12) / geo.stepX));
      const byScore = new Map();
      for (const j of c.jobs) { const k = Math.round(j.score); if (!byScore.has(k)) byScore.set(k, []); byScore.get(k).push(j); }
      for (const [k, list] of byScore) {
        const fits = list.length <= room ? list.length : room - 1;
        list.slice(0, fits).forEach((j, n) => slips.push({ j, x: c.x + 6 + n * geo.stepX, y: y(k) - geo.sh / 2, w: geo.sw, h: geo.sh }));
        if (fits < list.length) more.push({ x: c.x + 6 + fits * geo.stepX, y: y(k), n: list.length - fits });
      }
      x += c.w;
    }
    return { cols, slips, more, geo, y };
  }
  const x = (s) => geo.x0 + s / 100 * (geo.x1 - geo.x0);
  let y = geo.top;
  for (const c of cols) {
    c.y = y; c.h = geo.lane;
    const room = Math.floor((geo.lane - 16) / (geo.sh + 1));
    const row = new Map();
    for (const j of c.jobs) {
      const k = Math.round(j.score / 2);
      const n = row.get(k) || 0; row.set(k, n + 1);
      if (n < room) slips.push({ j, x: x(j.score) - geo.sw / 2, y: c.y + 14 + n * (geo.sh + 1), w: geo.sw, h: geo.sh });
    }
    y += geo.lane + geo.gap;
  }
  geo.H = y;
  return { cols, slips, more, geo, x };
}

function svg(jobs, eligible, showAt, phone, index) {
  const L = layout(jobs, eligible, phone);
  const { geo } = L;
  const out = [];
  out.push(`<svg class="rack-svg ${phone ? 'phone' : 'desk'}" viewBox="0 0 ${geo.W} ${geo.H}" aria-hidden="true" focusable="false">`);
  if (!phone) {
    for (const c of L.cols) out.push(`<rect class="lane${c.wide ? ' yours' : ''}" x="${(c.x + 2).toFixed(1)}" y="0" width="${(c.w - 4).toFixed(1)}" height="${geo.H}" rx="8"/>`);
    for (let s = 0; s <= 100; s += 5) {
      const yy = L.y(s).toFixed(1);
      out.push(`<rect class="tk${s % 20 ? '' : ' maj'}" x="${s % 20 ? 36 : 30}" y="${yy}" width="${s % 20 ? 8 : 14}" height="1"/>`);
      if (s % 20 === 0) out.push(`<text class="ax" x="26" y="${(L.y(s) + 4).toFixed(1)}" text-anchor="end">${s}</text>`);
    }
  } else {
    for (const c of L.cols) out.push(`<rect class="lane${c.wide ? ' yours' : ''}" x="0" y="${c.y}" width="${geo.W}" height="${c.h}" rx="8"/><text class="ln" x="10" y="${c.y + 11}">${esc(c.name)} · ${c.jobs.length}</text>`);
  }
  for (const s of L.slips) {
    const j = s.j;
    const cls = ['s', band(j.score), lineable(j) ? 'on' : 'off', j.action ? `a-${j.action}` : '', lineable(j) && j.score < showAt ? 'below' : ''].filter(Boolean).join(' ');
    out.push(`<rect class="${cls}" data-i="${index.get(j.key)}" x="${s.x.toFixed(1)}" y="${s.y.toFixed(1)}" width="${s.w}" height="${s.h}" rx="1"/>`);
  }
  for (const m of L.more) out.push(`<text class="more" x="${(m.x + 1).toFixed(1)}" y="${(m.y + 3).toFixed(1)}">+${m.n}</text>`);
  // The show line, drawn across every column (desktop) or down every lane (phone).
  if (!phone) {
    const yy = L.y(showAt).toFixed(1);
    out.push(`<g class="line" data-axis="y" data-a="${geo.top}" data-b="${geo.H - geo.bottom}"><rect class="hit" x="${geo.axis}" y="${(yy - 12).toFixed(1)}" width="${geo.W - geo.axis}" height="24"/><rect class="rule" x="${geo.axis}" y="${(yy - 1.5).toFixed(1)}" width="${geo.W - geo.axis}" height="3"/></g>`);
  } else {
    const xx = L.x(showAt).toFixed(1);
    out.push(`<g class="line" data-axis="x" data-a="${geo.x0}" data-b="${geo.x1}"><rect class="hit" x="${(xx - 14).toFixed(1)}" y="0" width="28" height="${geo.H}"/><rect class="rule" x="${(xx - 1.5).toFixed(1)}" y="0" width="3" height="${geo.H}"/></g>`);
  }
  out.push('</svg>');
  return out.join('');
}

const trayItem = (r) => `<li class="tcard"><a href="/job/${esc(encodeURIComponent(r.key))}"><span class="sc ${band(r.score)}">${Math.round(r.score)}</span><span class="tt"><b>${esc(r.title)}</b><span>${esc(r.company)} · ${esc((PLACES.find((p) => p[0] === r.place) || [, 'Unclear'])[1])}</span></span></a></li>`;

/** The whole rack: headline, column heads, desktop and phone SVGs, line control, tray, data. */
export function rackHtml({ jobs, showAt, eligible: elig }) {
  const eligible = new Set(elig && elig.length ? elig : ['dfw', 'remote_us']);
  const index = new Map(jobs.map((j, i) => [j.key, i]));
  const onToday = jobs.filter((j) => lineable(j) && j.score >= showAt);
  const strongElse = jobs.filter((j) => !eligible.has(j.place) && j.score >= 65).length;
  const heads = PLACES.map(([id, name]) => {
    const n = jobs.filter((j) => j.place === id).length;
    return `<button type="button" class="head${eligible.has(id) ? ' yours' : ''}" data-place="${id}" aria-pressed="false"><span>${esc(name)}</span><span class="num">${n}</span></button>`;
  }).join('');
  const data = JSON.stringify({ rows: rackRows(jobs), showAt, places: PLACES }).replace(/</g, '\\u003c');
  return `<section class="rack" aria-labelledby="rack-h">
<div class="rack-top"><div><h2 id="rack-h" class="rack-h">Every open job, by score and place</h2>
<p class="rack-sub">${jobs.length} open · <span class="num">${strongElse}</span> score 65+ in places outside your search. The two wide columns are where you can work.</p></div>
<div class="linectl"><label class="label" for="rack-line">Show line</label><input id="rack-line" type="range" min="0" max="100" step="1" value="${showAt}" aria-describedby="rack-count"><output id="rack-val" class="num" for="rack-line">${showAt}</output></div></div>
<div class="rack-stage"><div class="heads" role="group" aria-label="Places">${heads}</div>
${svg(jobs, eligible, showAt, false, index)}${svg(jobs, eligible, showAt, true, index)}
<div class="tag num" id="rack-count" aria-live="polite">LINE ${showAt} · ${onToday.length} ON TODAY</div>
<div class="peekcard" id="rack-peek" hidden></div></div>
<div class="tray"><div class="trayhead"><p class="label" id="tray-h">On Today at ${showAt} · ${onToday.length}</p><button type="button" class="b sm" id="rack-use" hidden>Use this line</button></div>
<ol class="trayl" id="tray-l">${onToday.slice(0, 12).map((j) => trayItem(j)).join('')}</ol></div>
<script type="application/json" id="rack-data">${data}</script>
</section>`;
}

export const RACK_JS = `(() => {
const root = document.querySelector('.rack'); if (!root) return;
const D = JSON.parse(document.getElementById('rack-data').textContent);
const rows = D.rows, saved = D.showAt, placeName = Object.fromEntries(D.places);
const range = document.getElementById('rack-line'), val = document.getElementById('rack-val'), tag = document.getElementById('rack-count');
const trayH = document.getElementById('tray-h'), trayL = document.getElementById('tray-l'), use = document.getElementById('rack-use'), peek = document.getElementById('rack-peek');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const slips = [...root.querySelectorAll('rect.s')];
let line = saved, place = null;
const band = (s) => s >= 80 ? 'strong' : s >= 65 ? 'good' : 'fair';
function li(r) {
  const el = document.createElement('li'); el.className = 'tcard';
  const a = document.createElement('a'); a.href = '/job/' + encodeURIComponent(r[0]);
  const sc = document.createElement('span'); sc.className = 'sc ' + band(r[4]); sc.textContent = Math.round(r[4]);
  const tt = document.createElement('span'); tt.className = 'tt';
  const b = document.createElement('b'); b.textContent = r[1];
  const sub = document.createElement('span'); sub.textContent = r[2] + ' · ' + (placeName[r[3]] || 'Unclear') + (r[6] ? ' · ' + r[6] : '');
  tt.append(b, sub); a.append(sc, tt); el.append(a); return el;
}
function fill(title, list) {
  trayH.textContent = title;
  trayL.replaceChildren(...list.slice(0, 12).map(li));
  if (!reduce) for (const [n, el] of [...trayL.children].entries()) el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 160, delay: Math.min(n, 5) * 20, easing: 'cubic-bezier(0.23,1,0.32,1)', fill: 'backwards' });
}
const above = (L) => rows.filter((r) => r[5] && r[4] >= L);
function setLine(L, settle) {
  line = Math.max(0, Math.min(100, Math.round(L)));
  range.value = line; val.textContent = line;
  for (const g of root.querySelectorAll('g.line')) {
    const ax = g.dataset.axis, a = +g.dataset.a, b = +g.dataset.b;
    const pos = ax === 'y' ? a + (100 - line) / 100 * (b - a) : a + line / 100 * (b - a);
    for (const r of g.children) if (ax === 'y') r.setAttribute('y', (pos - (r.classList.contains('hit') ? 12 : 1.5)).toFixed(1)); else r.setAttribute('x', (pos - (r.classList.contains('hit') ? 14 : 1.5)).toFixed(1));
  }
  for (const s of slips) { const r = rows[+s.dataset.i]; s.classList.toggle('below', !!r[5] && r[4] < line); }
  const n = above(line).length;
  tag.textContent = 'LINE ' + line + ' · ' + n + ' ON TODAY';
  use.hidden = line === saved;
  if (!settle) return;
  if (line === saved) { place = null; markHeads(); return fill('On Today at ' + line + ' · ' + n, above(line)); }
  const lo = Math.min(line, saved), hi = Math.max(line, saved);
  const moved = rows.filter((r) => r[5] && r[4] >= lo && r[4] < hi);
  fill((line < saved ? 'Line ' + line + ' adds ' : 'Line ' + line + ' drops ') + moved.length + (moved.length === 1 ? ' job' : ' jobs'), moved);
}
range.addEventListener('input', () => setLine(+range.value, false));
range.addEventListener('change', () => setLine(+range.value, true));
// Drag the line itself.
for (const g of root.querySelectorAll('g.line')) {
  g.addEventListener('pointerdown', (e) => {
    const svg = g.ownerSVGElement, ax = g.dataset.axis, a = +g.dataset.a, b = +g.dataset.b;
    g.setPointerCapture(e.pointerId); g.classList.add('held'); e.preventDefault();
    const at = (ev) => { const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); return ax === 'y' ? 100 - (p.y - a) / (b - a) * 100 : (p.x - a) / (b - a) * 100; };
    const move = (ev) => setLine(at(ev), false);
    const up = (ev) => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.classList.remove('held'); setLine(at(ev), true); };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
}
// Place heads: list that place's jobs above the line.
function markHeads() { for (const h of root.querySelectorAll('.head')) h.setAttribute('aria-pressed', String(h.dataset.place === place)); }
for (const h of root.querySelectorAll('.head')) h.addEventListener('click', () => {
  place = place === h.dataset.place ? null : h.dataset.place; markHeads();
  if (!place) return setLine(line, true);
  const list = rows.filter((r) => r[3] === place && r[4] >= line);
  fill(placeName[place] + ' · ' + list.length + ' at ' + line + ' or above', list);
});
// Peek on hover; click a slip to put it first in the tray.
const stage = root.querySelector('.rack-stage');
function showPeek(s) {
  const r = rows[+s.dataset.i];
  peek.replaceChildren();
  const sc = document.createElement('b'); sc.className = 'sc ' + band(r[4]); sc.textContent = Math.round(r[4]);
  const t = document.createElement('span'); t.className = 'pt'; t.textContent = r[1];
  const c = document.createElement('span'); c.className = 'pc'; c.textContent = r[2] + ' · ' + (placeName[r[3]] || 'Unclear') + (r[6] ? ' · ' + r[6] : '');
  peek.append(sc, t, c); peek.hidden = false;
  const sb = stage.getBoundingClientRect(), rb = s.getBoundingClientRect();
  const w = peek.offsetWidth, x = Math.max(4, Math.min(sb.width - w - 4, rb.left - sb.left + rb.width / 2 - w / 2));
  const y = rb.top - sb.top - peek.offsetHeight - 10;
  peek.style.left = x + 'px'; peek.style.top = (y < 0 ? rb.bottom - sb.top + 10 : y) + 'px';
  for (const o of root.querySelectorAll('rect.s.hot')) o.classList.remove('hot');
  s.classList.add('hot');
}
stage.addEventListener('pointerover', (e) => { if (e.target.matches && e.target.matches('rect.s')) showPeek(e.target); });
stage.addEventListener('pointerleave', () => { peek.hidden = true; for (const o of root.querySelectorAll('rect.s.hot')) o.classList.remove('hot'); });
stage.addEventListener('click', (e) => {
  if (!e.target.matches || !e.target.matches('rect.s')) return;
  const r = rows[+e.target.dataset.i];
  const rest = rows.filter((o) => o !== r && o[3] === r[3] && Math.abs(o[4] - r[4]) <= 3);
  fill(r[1], [r, ...rest]);
  trayL.firstElementChild?.classList.add('picked');
  if (matchMedia('(max-width: 720px)').matches) trayH.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
});
use.addEventListener('click', async () => {
  use.disabled = true;
  try {
    const r = await post('/api/settings', { showAt: line });
    store.set('clearlist.toast', { msg: r.warning || ('Show line saved at ' + line + '. Today now shows ' + (r.shown ?? above(line).length) + '.') });
    location.reload();
  } catch (err) { use.disabled = false; toast('Not saved: ' + err.message); }
});
if (!reduce) root.querySelector('.rack-stage').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.23,1,0.32,1)' });

})();`;
