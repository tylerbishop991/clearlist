// Server-side HTML for the daily page (design: docs/DESIGN.md). Pure functions of a model; every
// value from the store or the network goes through esc() (text) or safeUrl() (links). One inline
// <style> and one inline <script>, both allowed by a per-response nonce in the CSP, so nothing on
// the page may use a style="" attribute: geometry lives in SVG attributes or classes.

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
const REASON_LABEL = Object.fromEntries(NOT_FOR_ME_REASONS);

const TOKENS_LIGHT = '--desk:#D3C7B1; --desk-2:#DED4C2; --desk-ink:#1A1814; --desk-muted:#564F45; --desk-line:#CFC4B0; --paper:#FBF8F2; --paper-2:#F4EFE6; --ink:#1A1814; --muted:#5E574C; --rule:#E3DBCC; --verm:#B8321A; --green:#0F6B47; --blue:#23479E; --amber:#8A5A00; --green-soft:#E3EEE6; --amber-soft:#F5EAD3; --verm-soft:#F6E1DA; --card-shadow:0 28px 56px -22px rgba(60,45,20,.42), 0 2px 6px rgba(60,45,20,.16); --slip-shadow:0 1px 2px rgba(60,45,20,.10); --lamp:none; --focus:#1A1814; --tick-ap:#0F6B47; --tick-no:#B8321A; --desk-green:#0A5236; --desk-blue:#1F3F8C; --desk-amber:#5E3E00; --desk-verm:#8E2512;';
const TOKENS_DARK = '--desk:#100F0D; --desk-2:#1A1815; --desk-ink:#EDE6D8; --desk-muted:#A69E90; --desk-line:#2E2A24; --paper:#F3EDE2; --paper-2:#EAE3D6; --rule:#D9D0C0; --card-shadow:inset 0 1px 0 #fff, 0 30px 60px -20px rgba(0,0,0,.7), 0 8px 16px rgba(0,0,0,.35); --slip-shadow:0 2px 8px rgba(0,0,0,.35); --lamp:radial-gradient(60% 50% at 50% 30%, rgba(255,214,150,.10), transparent); --focus:#F3EDE2; --tick-ap:#3FB57E; --tick-no:#E0573B; --desk-green:#5CCB95; --desk-blue:#9DB4F5; --desk-amber:#E2B05E; --desk-verm:#F0806B; color-scheme:dark;';

// "The Docket" (docs/DESIGN.md): each job is a lit paper card on a desk, and you stamp it. The card
// is paper in both themes; only the desk changes. Fraunces for display, Geist for text, Geist Mono
// for labels, self-hosted from server/daily/fonts (OFL), with local fallbacks.
const CSS = `
@font-face { font-family:"Fraunces"; src:url("/fonts/fraunces.woff2") format("woff2"); font-weight:100 900; font-display:swap; }
@font-face { font-family:"Geist"; src:url("/fonts/geist.woff2") format("woff2"); font-weight:100 900; font-display:swap; }
@font-face { font-family:"Geist Mono"; src:url("/fonts/geist-mono.woff2") format("woff2"); font-weight:100 900; font-display:swap; }
:root { ${TOKENS_LIGHT} --serif:"Fraunces","Iowan Old Style","Palatino Linotype","Book Antiqua",Georgia,serif; --sans:"Geist","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; --mono:"Geist Mono","Cascadia Mono",Consolas,"DejaVu Sans Mono",monospace; --ease-out:cubic-bezier(0.23, 1, 0.32, 1); --ease:cubic-bezier(.2,.8,.2,1); }
@media (prefers-color-scheme: dark) { :root { ${TOKENS_DARK} } }
* { box-sizing:border-box; }
html { background:var(--desk); }
body { margin:0; min-height:100vh; background:var(--lamp), var(--desk); background-attachment:fixed; color:var(--desk-ink); font:16px/1.5 var(--sans); -webkit-font-smoothing:antialiased; }
a { color:inherit; }
:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.paper :focus-visible, .paper:focus-visible { outline-color:#1A1814; }
.num { font-variant-numeric:tabular-nums; }
.label { font:500 12px/1.4 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
.note { font-size:14px; color:var(--desk-muted); }
.vh { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
section.job { touch-action:pan-y; }
.grain { position:fixed; width:0; height:0; }
.paper { position:relative; background:var(--paper); color:var(--ink); }
.paper::after { content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none; filter:url(#grain); opacity:.05; mix-blend-mode:multiply; }
.top { position:sticky; top:0; z-index:5; background:color-mix(in oklab, var(--desk) 88%, transparent); backdrop-filter:blur(10px); border-bottom:1px solid var(--desk-line); }
.top .in { max-width:1200px; margin:0 auto; padding:0 24px; min-height:60px; display:flex; align-items:center; gap:24px; }
.brand { display:flex; align-items:center; gap:10px; font:600 22px/1 var(--serif); letter-spacing:-.02em; color:var(--desk-ink); text-decoration:none; flex:none; }
.tabs { margin:0 auto; display:flex; gap:2px; }
.tabs a { display:flex; align-items:center; gap:7px; white-space:nowrap; min-height:44px; padding:0 12px; color:var(--desk-muted); text-decoration:none; font:500 14px var(--sans); border-radius:8px; transition:color .16s var(--ease), background-color .16s var(--ease); }
.tabs a:hover { color:var(--desk-ink); background:var(--desk-2); }
.tabs a.on { color:var(--desk-ink); box-shadow:inset 0 -2px 0 var(--verm); border-radius:0; }
.tabs .n { font:500 12px var(--mono); color:var(--desk-muted); }
.fresh { display:flex; align-items:center; gap:8px; font:500 12px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--desk-muted); flex:none; }
.fresh i { width:7px; height:7px; border-radius:50%; background:#3FA672; }
.fresh.stale i { background:#D9952B; }
.banner { max-width:760px; margin:20px auto 0; display:flex; gap:12px; padding:12px 16px; border-radius:12px; background:var(--amber-soft); color:var(--ink); border-left:3px solid var(--amber); font-size:15px; }
.banner svg { flex:none; color:var(--amber); margin-top:3px; } .banner p { margin:0; }
main { max-width:1200px; margin:0 auto; padding:28px 24px 120px; }
.dateline { max-width:760px; margin:0 auto 22px; display:flex; justify-content:space-between; align-items:center; gap:12px 20px; flex-wrap:wrap; font:500 12px/1.4 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--desk-muted); }
.dateline > .ticks { flex-basis:100%; }
.ticks > div, .ticks .list { flex-wrap:nowrap; }
.ticks .list > [role=group] { display:flex; align-items:center; gap:2px; flex:none; }
.dateline b { color:var(--desk-ink); font-weight:500; }
.dateline a { color:var(--desk-muted); text-underline-offset:3px; display:inline-block; padding:5px 0; }
.ticks, .ticks > [role=group], .ticks .list { display:flex; align-items:center; gap:2px; flex-wrap:wrap; }
.ticks .label.sub { margin:0 6px 0 10px; color:var(--desk-muted); }
.tick { display:inline-grid; place-items:center; width:24px; height:28px; }
.tick i { display:block; width:14px; height:6px; border-radius:2px; background:var(--desk-line); }
.tick.ap i { background:var(--tick-ap); } .tick.no i { background:var(--tick-no); }
button.tick { border:0; background:none; padding:0; cursor:pointer; border-radius:6px; }
button.tick i { background:none; box-shadow:inset 0 0 0 1.5px var(--desk-muted); transition:background-color .16s var(--ease), transform .18s var(--ease-out); }
button.tick:hover i { transform:scaleY(1.6); }
button.tick[aria-selected="true"] i { background:var(--desk-ink); box-shadow:none; transform:scaleY(1.6); }
.deck { position:relative; max-width:760px; margin:0 auto 64px; }
.under { position:absolute; inset:0; border-radius:16px; border:1px solid var(--rule); transform-origin:50% 100%; box-shadow:var(--slip-shadow); }
.under.u1 { z-index:1; transform:translateY(26px) scale(.97) rotate(.6deg); }
.under.u2 { z-index:0; transform:translateY(50px) scale(.94) rotate(-.8deg); }
.under .peek span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.under .peek { position:absolute; left:28px; right:28px; bottom:4px; display:flex; justify-content:space-between; gap:12px; font:500 11px/16px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.under[hidden] { display:none; }
section.job { z-index:3; border-radius:16px; border:1px solid var(--rule); box-shadow:var(--card-shadow); }
section.job[hidden] { display:none; }
.cardhead { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:24px; padding:34px 36px 24px; }
.kicker { font:500 12px/1.4 var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin-bottom:12px; }
h2.title { font:500 40px/1.1 var(--serif); letter-spacing:-.02em; margin:0; font-optical-sizing:auto; }
h2.title a { text-decoration:none; color:var(--ink); }
h2.title a:hover { text-decoration:underline; text-decoration-thickness:2px; text-underline-offset:6px; }
.facts { display:flex; flex-wrap:wrap; gap:6px 20px; margin-top:16px; font:500 13px/1.5 var(--mono); color:var(--muted); }
.facts .pay { color:var(--green); } .facts b { font-weight:500; color:var(--ink); }
.score { text-align:right; min-width:170px; }
.score .big { display:block; font:600 128px/.82 var(--serif); letter-spacing:-.04em; font-variant-numeric:tabular-nums; }
.score .word { display:block; margin-top:12px; font:500 12px var(--mono); letter-spacing:.1em; text-transform:uppercase; }
.score.strong .big, .score.strong .word { color:var(--green); } .score.good .big, .score.good .word { color:var(--blue); } .score.fair .big, .score.fair .word { color:var(--amber); }
.ruler { display:block; margin:10px 0 0 auto; width:160px; height:10px; }
.ruler rect { fill:var(--rule); } .score.strong .ruler .on { fill:var(--green); } .score.good .ruler .on { fill:var(--blue); } .score.fair .ruler .on { fill:var(--amber); }
.sec { padding:22px 36px; border-top:1px solid var(--rule); }
.sec .label { margin-bottom:12px; }
.ev { padding:4px 0; }
.ev summary, .ev .line { display:flex; gap:10px; align-items:baseline; list-style:none; }
.ev summary { cursor:pointer; padding:2px 0; } .ev summary::-webkit-details-marker { display:none; }
.ev svg { flex:none; color:var(--green); transform:translateY(2px); }
.ev b { font-weight:600; white-space:nowrap; }
.ev span { color:var(--muted); }
.ev .orig { font-size:14px; color:var(--muted); margin:6px 0 6px 26px; padding-left:12px; border-left:2px solid var(--rule); }
.warnline { border-left:3px solid var(--amber); padding:2px 0 2px 12px; margin:6px 0; }
ul.asks { margin:0; padding-left:20px; } ul.asks li { margin:5px 0; } ul.asks li::marker { color:var(--muted); }
.skills .chips { display:flex; flex-wrap:wrap; gap:6px 18px; }
.chip { font-size:15px; color:var(--muted); }
.chip.have { color:var(--ink); text-decoration:underline; text-decoration-color:var(--green); text-decoration-thickness:2px; text-underline-offset:5px; }
.actions { position:sticky; bottom:0; z-index:2; display:flex; align-items:center; gap:10px; padding:16px 36px 18px; border-top:1px solid var(--rule); background:var(--paper-2); border-radius:0 0 16px 16px; box-shadow:0 -10px 24px -18px rgba(40,30,10,.35); }
.actions .spacer { flex:1; }
.actions.phonebar { display:none; }
.b { font:500 15px var(--sans); display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:0 16px; border-radius:10px; border:1px solid var(--rule); background:var(--paper); color:var(--ink); cursor:pointer; text-decoration:none; transition:transform .16s var(--ease-out), background-color .16s var(--ease), border-color .16s var(--ease), box-shadow .2s var(--ease); }
.b:active { transform:translateY(1px); transition-duration:.08s; }
@media (hover:hover) { .b:not([aria-disabled="true"]):hover { border-color:var(--ink); } .b.primary:hover { background:#000; } }
.b.primary { background:var(--ink); color:var(--paper); border-color:var(--ink); }
.b.applied { color:var(--green); border-color:var(--green); }
.b.nfm { color:var(--verm); border-color:transparent; background:transparent; }
.b.navb { width:44px; justify-content:center; padding:0; font-size:18px; }
.b.navb[aria-disabled="true"] { opacity:.4; cursor:default; }
.b.sm { min-height:36px; padding:0 12px; font-size:14px; }
kbd { font:500 11px var(--mono); border:1px solid currentColor; border-radius:4px; padding:0 4px; }
.stamp { position:absolute; z-index:4; top:44px; right:232px; padding:6px 14px; border:4px solid currentColor; border-radius:8px; font:500 22px var(--mono); letter-spacing:.12em; text-transform:uppercase; opacity:0; pointer-events:none; filter:url(#rough); background:color-mix(in oklab, var(--paper) 70%, transparent); transform:rotate(-8deg); }
.stamp.ap { color:var(--green); } .stamp.no { color:var(--verm); transform:rotate(6deg); } .stamp.sv { color:var(--amber); }
section.job.dragging { cursor:grabbing; transition:none; user-select:none; }
body.dragging { user-select:none; }
.caught { max-width:760px; margin:40px auto; text-align:center; }
.caught h2 { font:500 72px/1 var(--serif); letter-spacing:-.03em; margin:0 0 16px; color:var(--desk-ink); }
.caught p { font:500 13px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--desk-muted); margin:0 0 18px; }
.caught a { color:var(--desk-ink); margin:0 10px; text-underline-offset:4px; display:inline-block; padding:4px 0; }
.empty { color:var(--desk-muted); padding:16px 0; }
.page-h { max-width:820px; margin:0 auto 24px; }
.page-h h1 { font:500 28px/1.2 var(--serif); letter-spacing:-.01em; margin:0; }
.page-h p { color:var(--desk-muted); margin:6px 0 0; }
.lede { font:500 36px/1.15 var(--serif); letter-spacing:-.015em; margin:0; }
.pop { position:absolute; z-index:6; width:360px; max-width:calc(100vw - 16px); padding:14px; border-radius:12px; border:1px solid var(--rule); box-shadow:var(--card-shadow); }
.pop p { margin:0 0 10px; font:500 12px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
.pop .chips { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
.pop .chips button { font:500 14px var(--sans); text-align:left; min-height:40px; padding:6px 10px; border:1px solid var(--rule); border-radius:8px; background:var(--paper); color:var(--ink); cursor:pointer; }
.pop .chips button:hover { border-color:var(--verm); color:var(--verm); }
.pop input { width:100%; margin-top:10px; font:14px var(--sans); padding:8px 10px; border:1px solid var(--rule); border-radius:8px; background:var(--paper); color:var(--ink); }
.toast { position:fixed; left:50%; top:72px; transform:translateX(-50%); z-index:9; display:flex; align-items:center; gap:14px; max-width:calc(100vw - 32px); padding:8px 8px 8px 16px; border-radius:12px; background:var(--ink); color:var(--paper); box-shadow:0 12px 32px rgba(0,0,0,.35); font-size:14px; white-space:nowrap; }
.toast span { overflow:hidden; text-overflow:ellipsis; }
.toast button { font:600 14px var(--sans); color:var(--paper); background:none; border:1px solid color-mix(in oklab, var(--paper) 40%, transparent); border-radius:8px; min-height:32px; padding:0 10px; cursor:pointer; }
.toast[hidden] { display:none; }
.toast :focus-visible { outline-color:var(--paper); }
dialog.keys { width:min(400px, calc(100vw - 32px)); padding:20px 22px; border-radius:16px; border:1px solid var(--rule); background:var(--paper); color:var(--ink); box-shadow:var(--card-shadow); }
dialog.keys::backdrop { background:rgba(10,8,6,.45); }
dialog.keys h2 { font:500 24px var(--serif); margin:0; }
dialog.keys dl { display:grid; grid-template-columns:auto 1fr; gap:8px 16px; margin:14px 0 18px; } dialog.keys dt { text-align:right; } dialog.keys dd { margin:0; }
.ledger { max-width:820px; margin:0 auto; }
.ledger section { margin-bottom:30px; }
.ledger h2 { display:flex; align-items:center; gap:10px; font:500 12px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--desk-muted); margin:0 0 10px; }
.ledger h2 .n { color:var(--desk-ink); }
.slip { display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; gap:16px; align-items:center; min-height:64px; margin-top:8px; padding:12px 16px; border-radius:12px; border:1px solid var(--rule); box-shadow:var(--slip-shadow); }
.slip .t a { font:500 20px/1.25 var(--serif); color:var(--ink); text-decoration:none; display:inline-block; padding:2px 0; } .slip .t a:hover { text-decoration:underline; }
.slip .co { font-size:13px; color:var(--muted); }
.slip .sc { font:600 28px/1 var(--serif); font-variant-numeric:tabular-nums; }
.slip .when { display:block; font:500 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--muted); text-align:right; margin-bottom:4px; }
.status { display:inline-block; font:500 11px var(--mono); letter-spacing:.1em; text-transform:uppercase; border:2px solid currentColor; border-radius:5px; padding:3px 7px; transform:rotate(-4deg); background:none; }
.status.ap { color:var(--green); } .status.no { color:var(--verm); } .status.sv { color:var(--amber); }
button.status { cursor:pointer; min-height:32px; } button.status:hover { background:var(--verm-soft); }
.shred { max-width:760px; margin:0 auto; }
details.group { border-top:1px solid var(--desk-line); }
details.group:last-child { border-bottom:1px solid var(--desk-line); }
details.group > summary { display:flex; align-items:center; gap:16px; padding:14px 6px; min-height:56px; cursor:pointer; list-style:none; font:500 17px var(--sans); color:var(--desk-ink); border-radius:8px; transition:background-color .16s var(--ease); }
details.group > summary::-webkit-details-marker { display:none; }
details.group > summary:hover { background:var(--desk-2); }
details.group > summary .pill { order:-1; min-width:72px; font:600 44px/1 var(--serif); letter-spacing:-.03em; color:var(--desk-ink); }
details.group > summary svg.gbar { order:3; flex:1; height:4px; min-width:60px; }
details.group > summary svg.gbar .trk { fill:var(--desk-line); } details.group > summary svg.gbar .fil { fill:var(--desk-ink); }
details.group > summary a { order:4; font:500 13px var(--sans); color:var(--desk-muted); padding:4px 0; display:inline-block; }
.hrow { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,42%); gap:14px; margin:0 0 6px 88px; padding:10px 14px; border-radius:10px; background:var(--desk-2); }
.hrow .t a { color:var(--desk-ink); text-decoration:line-through; text-decoration-color:var(--desk-muted); display:inline-block; padding:2px 0; }
.hrow .t div { font-size:13px; color:var(--desk-muted); }
.reason { font:500 12px/1.5 var(--mono); color:var(--desk-muted); align-self:start; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.more { margin:0 0 10px 88px; }
.sheet { max-width:640px; margin:0 auto; border-radius:16px; border:1px solid var(--rule); box-shadow:var(--card-shadow); overflow:hidden; }
.sheet .head { padding:22px 24px 6px; }
.sheet .rule { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px 16px; align-items:start; padding:18px 24px; border-top:1px solid var(--rule); }
.sheet .rule:first-of-type { border-top:0; }
.sheet .n { font-weight:600; } .sheet .d { font-size:14px; color:var(--muted); } .sheet .hides { font:500 12px var(--mono); letter-spacing:.04em; color:var(--muted); margin-top:4px; }
.sheet .extra { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.sheet .extra .note { color:var(--muted); }
.switch { appearance:none; width:52px; height:32px; margin:0; border-radius:999px; background:var(--rule); position:relative; cursor:pointer; transition:background-color .16s var(--ease); }
.switch::after { content:""; position:absolute; top:4px; left:4px; width:24px; height:24px; border-radius:50%; background:#fff; box-shadow:0 1px 3px rgba(0,0,0,.3); transition:transform .18s var(--ease-out); }
.switch:checked { background:var(--ink); } .switch:checked::after { transform:translateX(20px); }
.tog { position:relative; }
.tog input { position:absolute; inset:0; opacity:0; margin:0; cursor:pointer; }
.tog span { display:inline-flex; align-items:center; min-height:32px; padding:0 12px; border-radius:8px; border:1px solid var(--rule); font-size:14px; color:var(--muted); }
.tog input:checked + span { background:var(--ink); border-color:var(--ink); color:var(--paper); }
.tog input:focus-visible + span { outline:2px solid #1A1814; outline-offset:2px; }
.stepper { display:inline-flex; align-items:center; border:1px solid var(--rule); border-radius:10px; overflow:hidden; }
.stepper button { width:36px; height:36px; border:0; background:var(--paper-2); color:var(--ink); font:500 18px var(--sans); cursor:pointer; }
.stepper input { width:48px; height:36px; border:0; text-align:center; font:600 16px var(--sans); background:var(--paper); color:var(--ink); -moz-appearance:textfield; }
.stepper input::-webkit-outer-spin-button, .stepper input::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }
.showline { padding:20px 24px 24px; border-top:1px solid var(--rule); }
.showline .row2 { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; }
.showat { width:110px; border:0; background:none; text-align:right; font:600 56px/1 var(--serif); letter-spacing:-.03em; color:var(--ink); -moz-appearance:textfield; }
.showat::-webkit-outer-spin-button, .showat::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }
.range { margin-top:14px; }
.range input[type=range] { width:100%; height:24px; accent-color:var(--ink); margin:0; }
.range svg { display:block; width:100%; height:6px; margin-top:2px; }
.range .fair { fill:#C38A1A; } .range .good { fill:#3D63C4; } .range .strong { fill:#2E9E6A; }
.range .ends { display:grid; grid-template-columns:65fr 15fr 20fr; font:500 11px var(--mono); color:var(--muted); margin-top:4px; }
.range .ends span:last-child { text-align:right; }
.savebar { display:flex; align-items:center; gap:14px; padding:18px 24px; border-top:1px solid var(--rule); background:var(--paper-2); }
.savebar .note { color:var(--muted); }
.ai-cfg { padding:20px 24px; border-top:1px solid var(--rule); display:grid; gap:12px; }
.ai-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; }
.ai-fld { display:grid; gap:5px; }
.ai-fld label { font:600 13px var(--sans); color:var(--ink); }
.ai-in { width:100%; max-width:100%; min-height:44px; box-sizing:border-box; padding:8px 12px; border-radius:10px; border:1px solid var(--rule); background:var(--paper); color:var(--ink); font:400 14px var(--sans); }
.ai-in:focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
.err { color:var(--verm); } .ok { color:var(--green); }
p.err { max-width:640px; margin:0 auto 16px; padding:10px 14px; border-radius:10px; background:var(--verm-soft); color:#7A1E0E; }
@keyframes rise { from { opacity:0; transform:translateY(12px); } }
@keyframes pop { from { opacity:0; transform:scale(.96); } }
@keyframes toastIn { from { opacity:0; transform:translate(-50%, -12px); } to { opacity:1; transform:translate(-50%, 0); } }
@keyframes peekIn { from { opacity:0; } }
@media (prefers-reduced-motion: no-preference) {
  .dateline, .page-h, .lede { animation:rise .3s var(--ease-out) both; }
  .deck section.job.first:not([hidden]) { animation:rise .34s var(--ease-out) 60ms both; }
  .under { animation:peekIn .3s var(--ease) 140ms both; }
  .ledger section, .shred details.group, .sheet { animation:rise .32s var(--ease-out) 60ms both; }
  .ledger section:nth-child(2) { animation-delay:110ms; } .ledger section:nth-child(3) { animation-delay:160ms; }
  .shred details.group:nth-child(2) { animation-delay:90ms; } .shred details.group:nth-child(n+3) { animation-delay:120ms; }
  .pop:not([hidden]) { animation:pop .14s var(--ease-out); transform-origin:bottom left; }
  dialog.keys[open] { animation:pop .16s var(--ease-out); }
  .toast:not([hidden]) { animation:toastIn .22s var(--ease-out); }
  .caught { animation:pop .3s var(--ease-out) both; }
  details.group[open] > .hrow { animation:rise .24s var(--ease-out) both; }
}
/* ---- Product pages: sheets (read and edit), registers (dense lists), folders, bulletin ---- */
.gear { display:grid; place-items:center; width:44px; height:44px; border-radius:10px; color:var(--desk-muted); flex:none; }
.gear:hover, .gear.on { color:var(--desk-ink); background:var(--desk-2); }
.subtabs { max-width:760px; margin:0 auto 16px; display:flex; gap:4px; font:500 12px var(--mono); letter-spacing:.08em; text-transform:uppercase; }
.subtabs a { display:inline-flex; align-items:center; gap:6px; min-height:32px; padding:0 10px; border-radius:6px; color:var(--desk-muted); text-decoration:none; border:1px solid transparent; }
.subtabs a:hover { color:var(--desk-ink); }
.subtabs a.on { color:var(--desk-ink); border-color:var(--desk-line); background:var(--desk-2); }
.crumbs { max-width:1120px; margin:0 auto 14px; font:500 12px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--desk-muted); }
.crumbs a { color:var(--desk-muted); display:inline-block; padding:4px 0; }
.crumbs span { color:var(--desk-ink); }
.muted { color:var(--muted); }
.sheet.wide { max-width:1120px; }
.sheethead { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:24px; padding:30px 34px 22px; border-bottom:1px solid var(--rule); }
.sheethead.single { grid-template-columns:1fr; }
.sheethead h1.title, .sheethead h2.title { font:500 38px/1.1 var(--serif); letter-spacing:-.02em; margin:0; }
.sheethead .kicker a { color:var(--muted); text-underline-offset:3px; display:inline-block; padding:4px 0; }
.row-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-top:18px; }
.cols { display:grid; grid-template-columns:minmax(0,1fr) 360px; }
.cols .main { border-right:1px solid var(--rule); min-width:0; }
.cols .side { min-width:0; }
.cols .side .sec:first-child, .cols .main .sec:first-child { border-top:0; }
.posting { font-size:15.5px; line-height:1.65; max-width:68ch; }
.posting h3 { font:600 15px var(--sans); margin:20px 0 6px; }
.posting p { margin:0 0 12px; } .posting ul { margin:0 0 12px; padding-left:20px; } .posting li { margin:4px 0; }
.ledgerline { padding:8px 0; border-top:1px solid var(--rule); } .ledgerline:first-of-type { border-top:0; }
.ledgerline .ask { font:500 12px var(--mono); letter-spacing:.04em; text-transform:uppercase; color:var(--muted); margin-bottom:4px; }
.ledgerline .have { display:flex; gap:8px; align-items:baseline; } .ledgerline .have svg { color:var(--green); flex:none; transform:translateY(2px); }
ol.timeline { list-style:none; margin:0; padding:0; }
ol.timeline li { display:grid; grid-template-columns:120px 1fr; gap:10px; padding:5px 0; border-top:1px dashed var(--rule); font-size:14px; }
ol.timeline li:first-child { border-top:0; }
ol.timeline .when { font:500 12px var(--mono); color:var(--muted); }
ul.plain { list-style:none; margin:0; padding:0; } ul.plain li { padding:6px 0; border-top:1px solid var(--rule); } ul.plain li:first-child { border-top:0; }
ul.plain a { color:var(--ink); display:inline-block; padding:2px 0; } ul.plain.struck a { text-decoration:line-through; text-decoration-color:var(--muted); }
.mono { font-family:var(--mono); font-size:12px; text-transform:uppercase; letter-spacing:.06em; }
a.quiet { color:inherit; text-decoration:none; } a.quiet:hover { text-decoration:underline; }
.filters { max-width:1120px; margin:0 auto 18px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:12px; }
.field { display:flex; flex-direction:column; gap:6px; }
.field.grow { flex:1 1 280px; }
.field .label { color:var(--desk-muted); }
.field input, .field select { min-height:44px; padding:0 12px; border-radius:10px; border:1px solid var(--desk-line); background:var(--desk-2); color:var(--desk-ink); font:15px var(--sans); }
.field input::placeholder { color:var(--desk-muted); }
.regwrap { max-width:1120px; margin:0 auto; overflow-x:auto; }
table.register { width:100%; border-collapse:collapse; font-size:14.5px; color:var(--desk-ink); }
table.register th { text-align:left; font:500 11px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--desk-muted); padding:10px 12px; border-bottom:1px solid var(--desk-line); white-space:nowrap; }
table.register td { padding:10px 12px; border-bottom:1px solid var(--desk-line); vertical-align:top; }
table.register tbody tr { transition:background-color .16s var(--ease); }
table.register tbody tr:hover { background:var(--desk-2); }
table.register a { color:var(--desk-ink); display:inline-block; padding:3px 0; }
table.register .sub { font-size:12.5px; color:var(--desk-muted); margin-top:2px; }
table.register .sc { font:600 22px/1 var(--serif); }
table.register.onpaper { color:var(--ink); }
table.register.onpaper th { color:var(--muted); border-bottom-color:var(--rule); padding-left:34px; }
table.register.onpaper td { border-bottom-color:var(--rule); }
table.register.onpaper td:first-child, table.register.onpaper th:first-child { padding-left:34px; }
table.register.onpaper tbody tr:hover { background:var(--paper-2); }
.sc.strong { color:var(--desk-green); } .sc.good { color:var(--desk-blue); } .sc.fair { color:var(--desk-amber); }
table.register:not(.onpaper) .status.ap { color:var(--desk-green); } table.register:not(.onpaper) .status.no { color:var(--desk-verm); } table.register:not(.onpaper) .status.sv { color:var(--desk-amber); }
.paper .sc.strong { color:var(--green); } .paper .sc.good { color:var(--blue); } .paper .sc.fair { color:var(--amber); }
.pager { max-width:1120px; margin:16px auto 0; display:flex; align-items:center; gap:14px; }
.pager .b { color:var(--desk-ink); background:var(--desk-2); border-color:var(--desk-line); }
.profilecols { max-width:1120px; margin:0 auto; display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:28px; align-items:start; }
.personnel .sec { border-top:1px solid var(--rule); }
.chip.have { color:var(--green); }
.gapcol .label { color:var(--desk-muted); margin-bottom:8px; }
ol.gaps { list-style:none; margin:10px 0 0; padding:0; }
ol.gaps li { display:flex; align-items:center; gap:10px; padding:8px 0; border-top:1px solid var(--desk-line); }
.gapn { display:block; font:500 12px var(--mono); color:var(--desk-muted); }
.paper ol.gaps li { border-top-color:var(--rule); }
/* The clean look (Jobs first): white, hairlines, one black action, colour only where it means something. */
body.clean { --desk:#FFFFFF; --desk-2:#F4F4F1; --desk-ink:#141413; --desk-muted:#5E5E58; --desk-line:#E7E7E3; --lamp:none; --focus:#141413; --desk-green:#0A6B41; --desk-blue:#23409A; --desk-amber:#7A4A00; --desk-verm:#A8321A; color-scheme:light; background:#FFFFFF; }
.board { max-width:1240px; margin:0 auto; padding:28px 24px 72px; color:var(--desk-ink); }
.bh1 { display:flex; justify-content:space-between; align-items:flex-end; gap:16px 32px; flex-wrap:wrap; margin-bottom:18px; }
.bh1 h1 { font:700 32px/1.15 var(--sans); letter-spacing:-.025em; margin:0; }
.bh1 .sub { margin:6px 0 0; color:var(--desk-muted); font-size:15px; }
.bh1 .sub a { color:var(--desk-ink); text-underline-offset:3px; }
.bsearch { display:flex; gap:8px; flex:1 1 340px; max-width:440px; }
.bsearch input { flex:1; min-width:0; height:44px; box-sizing:border-box; padding:0 14px; border:1px solid #D9D9D4; border-radius:10px; font:15px var(--sans); color:var(--desk-ink); background:#fff; transition:border-color .16s var(--ease); }
.bsearch input:focus { border-color:#141413; } .bsearch input:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.cb { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:44px; padding:0 18px; border-radius:10px; border:0; background:#141413; color:#fff; font:600 14px var(--sans); text-decoration:none; cursor:pointer; white-space:nowrap; transition:background-color .16s var(--ease), transform .16s var(--ease-out); }
.cb:hover { background:#3A3A37; } .cb:active { transform:scale(.97); }
.ob { display:inline-flex; align-items:center; min-height:44px; padding:0 16px; border-radius:10px; border:1px solid #D9D9D4; background:#fff; color:var(--desk-ink); font:600 14px var(--sans); cursor:pointer; transition:background-color .16s var(--ease), border-color .16s var(--ease), transform .16s var(--ease-out); }
.ob:hover { background:#F6F6F3; border-color:#C9C9C3; } .ob:active { transform:scale(.97); }
.ob[aria-pressed="true"] { background:#E2F2E9; border-color:#9CCFB2; color:#0A5F3A; }
.ob.quiet[aria-pressed="true"] { background:#F6E6E1; border-color:#E2B4A7; color:#8A2B14; }
.ob:disabled { opacity:.6; cursor:progress; }
.cb:focus-visible, .ob:focus-visible, .tab:focus-visible, .wc:focus-visible, .jl:focus-visible, .pane a:focus-visible, .bh1 .sub a:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.tabs2 { display:flex; gap:2px; border-bottom:1px solid var(--desk-line); }
.tab { display:inline-flex; align-items:center; gap:6px; min-height:44px; padding:0 14px; color:var(--desk-muted); text-decoration:none; font:600 14px var(--sans); border-bottom:2px solid transparent; margin-bottom:-1px; transition:color .16s var(--ease), border-color .16s var(--ease); }
.tab span { font-weight:500; font-variant-numeric:tabular-nums; }
.tab:hover { color:var(--desk-ink); } .tab.on { color:var(--desk-ink); border-bottom-color:#141413; }
.whyrow { display:flex; flex-wrap:wrap; gap:8px; margin:14px 0 0; }
.daterow { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin:12px 0 0; }
.daterow .wc { min-height:30px; padding:0 10px; font-size:12.5px; flex:none; }
.daterow .dsep { width:1px; height:18px; background:#D9D9D4; margin:0 2px; flex:none; }
/* Companies: Watching / Not read, and the searchable list of employers Clearlist can't read. */
.covtabs, .covsearch, .covlist, .page-h + .covtabs + .covsearch + .whyrow, .covtabs ~ .note { max-width:820px; margin-left:auto; margin-right:auto; }
.covtabs { display:flex; gap:8px; margin-bottom:16px; }
.covtabs a { display:inline-flex; align-items:center; gap:6px; min-height:44px; padding:0 14px; border-radius:10px; border:1px solid #D9D9D4; color:var(--desk-ink); text-decoration:none; font:600 14px var(--sans); }
.covtabs a span { color:var(--desk-muted); font-weight:500; font-variant-numeric:tabular-nums; }
.covtabs a[aria-current="page"] { background:#141413; border-color:#141413; color:#fff; } .covtabs a[aria-current="page"] span { color:#D9D9D4; }
.covsearch { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.covsearch label { font:500 13px var(--sans); color:var(--desk-muted); width:100%; }
.covsearch input { flex:1 1 220px; min-width:0; min-height:44px; padding:0 12px; border-radius:10px; border:1px solid #BDBDB6; background:transparent; color:var(--desk-ink); font:400 15px var(--sans); box-sizing:border-box; }
.covsearch button { min-height:44px; padding:0 16px; border-radius:10px; border:0; background:#141413; color:#fff; font:600 14px var(--sans); cursor:pointer; }
.covsearch input:focus-visible, .covsearch button:focus-visible, .covtabs a:focus-visible, .covlist a:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.covlist { list-style:none; padding:0; margin-top:16px; margin-bottom:0; }
.covlist li { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 0; border-top:1px solid #E2E2DD; }
.covlist li > div { min-width:0; } .covlist li > div > a { color:var(--desk-ink); font:600 15px var(--sans); overflow-wrap:anywhere; }
.covlist small { display:block; color:var(--desk-muted); font-size:13px; margin-top:2px; }
.covlist .covgo { flex:none; display:inline-flex; align-items:center; min-height:44px; color:var(--desk-ink); font:500 13.5px var(--sans); }
@media (max-width:600px) { .covlist li { flex-direction:column; align-items:flex-start; gap:2px; } }
.wc { display:inline-flex; align-items:center; gap:6px; min-height:36px; padding:0 12px; border-radius:999px; border:1px solid #D9D9D4; color:var(--desk-ink); text-decoration:none; font:500 13px var(--sans); transition:background-color .16s var(--ease); }
.wc span { color:var(--desk-muted); font-variant-numeric:tabular-nums; } .wc:hover { background:#F6F6F3; } .wc.on { background:#141413; border-color:#141413; color:#fff; } .wc.on span { color:#D9D9D4; }
.md { display:grid; grid-template-columns:minmax(320px, 420px) minmax(0,1fr); gap:28px; align-items:start; margin-top:16px; }
.jlist { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
.jl { display:grid; grid-template-columns:40px minmax(0,1fr) auto; gap:12px; align-items:start; padding:14px; border:1px solid transparent; border-radius:12px; color:inherit; text-decoration:none; transition:background-color .16s var(--ease), border-color .16s var(--ease); }
.jl:hover { background:#FAFAF8; }
.ji.sel .jl { background:#fff; border-color:#141413; box-shadow:0 1px 2px rgba(20,20,19,.06), 0 6px 18px -8px rgba(20,20,19,.18); }
.lg { width:40px; height:40px; border-radius:10px; display:grid; place-items:center; font:700 14px var(--sans); color:#fff; letter-spacing:.02em; }
.lg.big { width:56px; height:56px; border-radius:14px; font-size:19px; }
.lg.h0 { background:#2F5D50; } .lg.h1 { background:#4B3F8F; } .lg.h2 { background:#8A3B2E; } .lg.h3 { background:#245A86; } .lg.h4 { background:#6B4E16; } .lg.h5 { background:#7A2F5C; } .lg.h6 { background:#3D5A1E; } .lg.h7 { background:#4A4A46; }
.jm { display:flex; flex-direction:column; min-width:0; }
.jt { font:600 15px/1.35 var(--sans); color:var(--desk-ink); }
.jc { font-size:13.5px; color:var(--desk-muted); margin-top:2px; display:flex; flex-wrap:wrap; gap:0 6px; align-items:center; }
.jc i { font-style:normal; } .pay { color:#0A6B41; font-weight:600; }
.tgs { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; } .tgs:empty { display:none; }
.tg { font:500 12px/1.5 var(--sans); padding:1px 8px; border-radius:6px; background:#F1F1EE; color:#45453F; }
.tg[hidden] { display:none; }
.tg.ghost { background:#FCEFDF; color:#7A4300; } .tg.you { background:#E7ECFA; color:#23409A; }
.ms { text-align:center; min-width:40px; } .ms b { display:block; font:700 18px/1 var(--sans); font-variant-numeric:tabular-nums; } .ms small { display:block; font:500 11px var(--sans); color:var(--desk-muted); margin-top:4px; }
.ms.strong b { color:#0A6B41; } .ms.good b { color:#23409A; } .ms.fair b { color:#7A4A00; }
.cb.more { margin:16px 0 0; width:100%; background:#fff; color:var(--desk-ink); border:1px solid #D9D9D4; } .cb.more:hover { background:#F4F4F1; }
.dcol { position:sticky; top:84px; max-height:calc(100vh - 100px); overflow:auto; border:1px solid var(--desk-line); border-radius:16px; background:#fff; box-shadow:0 1px 2px rgba(20,20,19,.04); }
.pane { padding:28px 32px 24px; }
.ph { display:grid; grid-template-columns:56px minmax(0,1fr) auto; gap:16px; align-items:start; }
.pt h2 { font:700 24px/1.25 var(--sans); letter-spacing:-.015em; margin:0; text-wrap:balance; }
.pco { margin:4px 0 0; color:var(--desk-muted); font-size:15px; } .pco a { color:var(--desk-ink); font-weight:600; text-decoration:none; } .pco a:hover { text-decoration:underline; }
.score2 { text-align:right; } .score2 b { display:block; font:700 36px/1 var(--sans); font-variant-numeric:tabular-nums; letter-spacing:-.02em; } .score2 span { display:block; margin-top:4px; font:600 12px var(--sans); }
.score2.strong { color:#0A6B41; } .score2.good { color:#23409A; } .score2.fair { color:#7A4A00; }
.facts2 { display:flex; flex-wrap:wrap; gap:8px; margin:18px 0 0; }
.f { font:500 13px/1.5 var(--sans); padding:4px 10px; border-radius:8px; background:#F4F4F1; color:#3A3A35; } .f.pay { background:#E2F2E9; color:#0A5F3A; font-weight:600; }
.acts { display:flex; flex-wrap:wrap; gap:8px; margin:20px 0 4px; padding-bottom:22px; border-bottom:1px solid var(--desk-line); }
.ps { padding:18px 0 4px; }
.ps h3 { font:700 13px var(--sans); letter-spacing:.04em; text-transform:uppercase; color:var(--desk-muted); margin:0 0 10px; }
.evl, .warnl, .askl, .plainl { list-style:none; margin:0; padding:0; display:grid; gap:8px; font-size:14.5px; line-height:1.5; }
.evl li { display:flex; gap:10px; } .evl svg { flex:none; color:#0A6B41; margin-top:3px; } .evl b { font-weight:600; }
.warnl li { padding:8px 12px; border-radius:8px; background:#FCF3E6; color:#5C3A00; }
.askl li { padding-left:16px; position:relative; } .askl li::before { content:""; position:absolute; left:2px; top:.6em; width:6px; height:6px; border-radius:50%; background:#B9B9B2; }
.plainl li { padding:8px 12px; border-radius:8px; background:#F4F4F1; }
.chips2 { display:flex; flex-wrap:wrap; gap:6px; }
.ch { font:500 13px/1.5 var(--sans); padding:3px 10px; border-radius:999px; border:1px solid #DADAD5; color:#45453F; } .ch.have { border-color:#9CCFB2; background:#E2F2E9; color:#0A5F3A; }
.tiny { font-size:12px; color:var(--desk-muted); margin:8px 0 0; }
.full { margin:18px 0 0; padding-top:16px; border-top:1px solid var(--desk-line); font-size:14px; } .full a { color:var(--desk-ink); font-weight:600; }
.empty2 { padding:48px 0; color:var(--desk-muted); }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
@media (max-width:960px) {
  .md { grid-template-columns:minmax(0,1fr); }
  .dcol { display:none; }
  .ji.sel .jl { border-color:transparent; box-shadow:none; background:none; }
  .jl { border-bottom:1px solid var(--desk-line); border-radius:0; }
}
@media (max-width:600px) {
  .board { padding:20px 16px 56px; }
  .bh1 h1 { font-size:26px; }
  .bsearch { flex-basis:100%; max-width:none; }
  .tab { padding:0 10px; }
  .jl { padding:14px 4px; }
}
/* Jobs bento, Signal palette: neutral cool-white chrome; mint, sky and apricot appear only where they mean something. */
body.clean { --desk:#F6F7F9; --desk-2:#EEF0F3; --desk-ink:#101114; --desk-muted:#5A5F6B; --desk-line:#E6E8ED; background:#F6F7F9; }
/* Signal everywhere: the paper sheets become white cards, one sans family, cool neutrals, meaning-only colour. */
body.clean { --paper:#FFFFFF; --paper-2:#F6F7F9; --ink:#101114; --muted:#5A5F6B; --rule:#E6E8ED; --green:#0B6A47; --blue:#1D4FB0; --amber:#8A4306; --verm:#B42318; --green-soft:#D9F5E7; --amber-soft:#FFE6D0; --verm-soft:#FDE4E1; --serif:"Geist","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif; --card-shadow:0 1px 2px rgba(16,24,40,.04), 0 18px 40px -28px rgba(16,24,40,.25); --slip-shadow:0 1px 2px rgba(16,24,40,.05); --desk-green:#0B6A47; --desk-blue:#1D4FB0; --desk-amber:#8A4306; --desk-verm:#B42318; --tick-ap:#1FA873; --tick-no:#B4BAC5; }
body.clean .paper::after { display:none; }
body.clean .paper { border:1px solid #E6E8ED; }
body.clean h1, body.clean h2.title, body.clean h1.title, body.clean .lede { letter-spacing:-.02em; font-weight:700; }

body.clean .top { background:#FFFFFF; }
body.clean main { max-width:1440px; } body.clean .top .in { max-width:1392px; } .board { max-width:1400px; }
.board .md { grid-template-columns:minmax(320px, 430px) minmax(0,1fr); gap:24px; }
.board .jl { grid-template-columns:40px minmax(0,1fr) auto; align-items:center; padding:12px 14px; border-radius:14px; }
.board .jl:hover { background:#FFFFFF; }
.board .ji.sel .jl { border-color:#BDE7D2; background:linear-gradient(100deg,#E4F7EE,#F4FBF8); box-shadow:none; }
.board .ji.sel.b-mid .jl { border-color:#C7DAFB; background:linear-gradient(100deg,#E6EFFD,#F5F8FE); }
.board .ji.sel.b-lo .jl { border-color:#F5D0AC; background:linear-gradient(100deg,#FFEEDD,#FFF8F1); }
.board .lg { background:#ECEEF2; color:#2A2E37; }
.board .ji.sel .lg, .pane .lg { background:#101114; color:#FFFFFF; }
.board .jc em { font-style:normal; color:#0B6A47; font-weight:600; }
.dots { display:flex; align-items:center; gap:6px; margin-top:6px; }
.dd { display:inline-flex; gap:3px; } .dd i { width:7px; height:7px; border-radius:2px; background:#E1E4E9; } .dd i.h { background:#1FA873; }
.dots small { font:500 11.5px var(--mono); color:#5A5F6B; }
.rg { position:relative; width:44px; height:44px; flex:none; } .rg b { position:absolute; inset:0; display:grid; place-items:center; font:700 14px var(--sans); }
.f-hi { color:#0B6A47; } .f-mid { color:#1D4FB0; } .f-lo { color:#8A4306; }
.dcol { background:#FFFFFF; border-color:#E6E8ED; border-radius:20px; box-shadow:0 24px 48px -36px rgba(16,24,40,.22); }
.pane { padding:24px 28px 22px; }
.ph { grid-template-columns:56px minmax(0,1fr); }
.pt h2 { font:700 24px/1.25 var(--sans); }
.bento { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:12px; margin:20px 0 0; }
.tile { border:1px solid #E6E8ED; border-radius:18px; padding:14px 16px; background:#FFFFFF; min-width:0; color:#101114; }
.tile small { display:block; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin-bottom:8px; }
.tile .cap { font-size:12.5px; line-height:1.45; color:#5A5F6B; margin:8px 0 0; }
.tile .t2 { font:600 19px/1.25 var(--sans); letter-spacing:-.01em; margin:0; color:#101114; }
.s2 { grid-column:span 2; } .s4 { grid-column:span 4; }
.verdict { background:linear-gradient(150deg,#D6F4E5 0%,#E9F9F1 50%,#F6FCF9 100%); border-color:#BDE7D2; color:#0A3B28; }
.verdict.v-mid { background:linear-gradient(150deg,#DCE8FC 0%,#ECF2FD 50%,#F7F9FE 100%); border-color:#C7DAFB; color:#0E2B66; }
.verdict.v-lo { background:linear-gradient(150deg,#FFE4CC 0%,#FFF0E2 50%,#FFF8F2 100%); border-color:#F5D0AC; color:#5C2B05; }
.verdict.v-off { background:#F3F4F6; border-color:#E6E8ED; color:#101114; }
.verdict small { color:#0B6A47; } .verdict.v-mid small { color:#1D4FB0; } .verdict.v-lo small { color:#8A4306; } .verdict.v-off small { color:#5A5F6B; }
.verdict .vt { font:600 26px/1.2 var(--sans); letter-spacing:-.02em; margin:0 0 12px; }
.verdict .vres { margin:12px 0 0; font-size:14px; } .verdict .vres a { font-weight:600; color:inherit; text-underline-offset:3px; }
.verdict .rpick { display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; } .verdict .rpick label { font-weight:600; } .verdict .rpick a { display:inline-flex; align-items:center; min-height:44px; }
.verdict .rpick select { min-height:44px; max-width:100%; padding:0 10px; border:1px solid #C9CDD5; border-radius:10px; background:#FFFFFF; color:#101114; font:14px var(--sans); }
.verdict .tailored { margin:10px 0 0; padding:10px 12px; border:1px solid #CBE5D8; border-radius:12px; background:#F4FBF7; font-size:13.5px; display:grid; gap:6px; } .verdict .tailored .tlh { margin:0; font-weight:700; } .verdict .tailored ul { margin:0; padding-left:18px; display:grid; gap:3px; color:#393D47; text-wrap:pretty; } .verdict .tailored .cb { justify-self:start; min-height:44px; display:inline-flex; align-items:center; } .verdict .tailored small { color:#5A5F6B; }
.verdict .rpick select:focus-visible, .verdict .rpick .ob:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.verdict .rpick .ob { background:#FFFFFF; border-color:#CBE5D8; color:#101114; } .verdict .rpick .ob:hover { background:#F4FBF7; border-color:#8FCFB0; }
.verdict .lchk { margin:0 0 12px; padding:10px 12px; border-radius:12px; background:#FFF4E5; border:1px solid #F5D0AC; color:#4A2A0A; font-size:14px; line-height:1.45; } .verdict .lchk b { color:#7A3A06; }
.verdict ul { list-style:none; margin:0; padding:0; display:grid; gap:6px; font-size:14px; line-height:1.45; color:#1E3A30; }
.verdict.v-mid ul { color:#1C2E55; } .verdict.v-lo ul { color:#4A2A10; } .verdict.v-off ul { color:#393D47; }
.vb { display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; }
.go { display:inline-flex; align-items:center; min-height:44px; padding:0 18px; border-radius:10px; background:#101114; color:#FFFFFF; font:600 14px var(--sans); text-decoration:none; transition:background-color .16s var(--ease), transform .16s var(--ease-out); }
.go:hover { background:#2B2E35; } .go:active { transform:scale(.97); }
.vb .ob { background:#FFFFFF; border-color:#CBE5D8; color:#101114; } .vb .ob:hover { background:#F4FBF7; border-color:#8FCFB0; }
.v-mid .vb .ob { border-color:#C7DAFB; } .v-lo .vb .ob { border-color:#F5D0AC; }
.vb .ob[aria-pressed="true"] { background:#101114; border-color:#101114; color:#FFFFFF; }
.vb .ob.quiet { border-color:transparent; background:transparent; color:#393D47; }
.vb .ob.quiet[aria-pressed="true"] { background:#FFE6D0; color:#7A3A06; }
.go:focus-visible, .vb .ob:focus-visible, .bento .co a:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.gapt { background:linear-gradient(160deg,#FFE4CC 0%,#FFF3E7 100%); border-color:#F5D0AC; }
.gapt small { color:#8A4306; } .gapt .t2 { color:#5C2B05; } .gapt .cap { color:#6A3A14; }
.gapt.none { background:#FFFFFF; border-color:#E6E8ED; } .gapt.none small { color:#0B6A47; } .gapt.none .t2 { color:#101114; } .gapt.none .cap { color:#5A5F6B; }
.matcht { background:radial-gradient(140px 120px at 100% 0,#D6F4E5,transparent 70%),#FFFFFF; }
.bento .sm { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; } .bento .sm b { font:700 50px/1 var(--sans); letter-spacing:-.04em; } .bento .sm span { font-size:13px; color:#393D47; }
.evid .eh { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; } .evid .eh small { margin:0; }
.bento .tally { display:flex; flex-wrap:wrap; gap:6px; }
.bento .t { font:600 12px/1.6 var(--sans); padding:2px 10px; border-radius:999px; }
.bento .t.sup, .rq .sup .st { background:#D9F5E7; color:#0B5E3F; } .bento .t.part, .rq .part .st { background:#FFE6D0; color:#7A3A06; } .bento .t.none, .rq .none .st { background:#EEF0F3; color:#4A4F5A; }
.bar { display:flex; gap:4px; margin:12px 0 6px; } .bar i { flex:1; height:8px; border-radius:4px; } .bar .sup { background:#1FA873; } .bar .part { background:#F0A35E; } .bar .none { background:#D3D7DE; }
.rq { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:1fr 1fr; gap:0 24px; }
.rq li { display:grid; grid-template-columns:104px minmax(0,1fr); gap:12px; padding:11px 0; border-top:1px solid #EEF0F3; }
.rq .st { align-self:start; font:600 11.5px/1.5 var(--sans); padding:2px 8px; border-radius:7px; text-align:center; }
.rq b { font-weight:600; font-size:14px; line-height:1.35; } .rq p { margin:3px 0 0; font-size:13px; color:#5A5F6B; } .rq li.sup p { font-style:italic; color:#0B5E3F; }
.warnt { background:#FFF8F1; border-color:#F5D0AC; } .warnt small { color:#8A4306; } .warnt ul { margin:0; padding-left:18px; font-size:14px; color:#5C2B05; display:grid; gap:4px; }
.rhub { background:#FFFFFF; border-color:#C7DAFB; display:grid; gap:8px; } .rhub small { color:#23479E; }
.rhub .rhn { margin:0; display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; font-size:18px; color:#101114; }
.rhub .rhv { font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:6px; padding:2px 7px; background:#EEF0F3; color:#393D47; }
.rhub .rhv.apply { background:#E6F6EE; color:#0B5A3C; } .rhub .rhv.apply-with-gaps { background:#F5EAD3; color:#6B4500; } .rhub .rhv.skip, .rhub .rhv.no-track { background:#FDE4E1; color:#8A2B1D; }
.rhub [hidden] { display:none !important; } .rhub .rhwhy { margin:0; padding-left:18px; font-size:13.5px; color:#393D47; display:grid; gap:3px; }
.rhub .rhtune { display:grid; gap:6px; border-top:1px solid #E6E8ED; padding-top:10px; min-height:44px; }
.rhub .rhk { margin:0; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; }
.rhub .rhchg { list-style:none; margin:0; padding:0; display:grid; gap:6px; font-size:13.5px; color:#393D47; overflow-wrap:anywhere; } .rhub .rhchg span { display:block; font:500 11px var(--mono); color:#5A5F6B; } .rhub .rhchg b { color:#101114; }
.rhub .rhok { margin:0; font-size:13px; color:#0B5A3C; } .rhub .rhbad { margin:0; font-size:13px; color:#8A2B1D; font-weight:600; } .rhub .rhnote { margin:0; font-size:13px; color:#5A5F6B; }
.rhub .rhgaps { display:flex; flex-wrap:wrap; gap:6px; } .rhub .rhgaps a { display:inline-flex; align-items:center; text-decoration:none; font:600 12px var(--sans); border-radius:7px; padding:2px 8px; min-height:32px; background:#FFE6D0; color:#7A3A06; border:1px solid transparent; } .rhub .rhgaps a:hover { border-color:#7A3A06; } .rhub .rhgaps button { font:600 12px var(--sans); border-radius:7px; padding:2px 8px; min-height:32px; background:#FFE6D0; color:#7A3A06; border:1px solid transparent; cursor:pointer; } .rhub .rhgaps button:hover { border-color:#7A3A06; } .rhub .rhgaps button:focus-visible { outline:2px solid #101114; outline-offset:2px; } .rhub .rhgaps button:disabled { opacity:.6; cursor:default; }
.rq .rqclaim { margin-top:6px; } .rq .rqclaim .ob { min-height:32px; padding:0 12px; font-size:13px; }
@media (max-width:600px) { .rq .rqclaim .ob, .rhub .rhgaps button, .rhub .rhgaps a { min-height:44px; } }
.rhub .rhopen { display:inline-flex; align-items:center; min-height:44px; font-weight:600; color:#101114; text-underline-offset:3px; }
.pp { display:grid; grid-template-columns:1fr 1fr; gap:16px; } .pp b { font:600 14px var(--sans); } .pp p { margin:4px 0 0; font-size:13.5px; line-height:1.45; color:#393D47; }
.t2.dot::before { content:""; display:inline-block; width:9px; height:9px; border-radius:50%; margin-right:8px; vertical-align:2px; background:#B4BAC5; box-shadow:0 0 0 4px #EEF0F3; }
.t2.dot.ok::before { background:#1FA873; box-shadow:0 0 0 4px #D9F5E7; }
.bento .co { display:flex; align-items:center; gap:16px; flex-wrap:wrap; padding:10px 16px; } .bento .co small { margin:0; } .bento .co span { font-size:14px; color:#393D47; } .bento .co b { color:#101114; }
.bento .co a { margin-left:auto; display:inline-flex; align-items:center; min-height:44px; font:600 13px var(--sans); color:#101114; }
.pane .full { border-top:0; padding-top:0; margin-top:14px; }
@media (prefers-reduced-motion: no-preference) {
  .bar i { transform-origin:left; animation:barin .3s var(--ease-out) both; }
  .bar i:nth-child(2) { animation-delay:15ms; } .bar i:nth-child(3) { animation-delay:30ms; } .bar i:nth-child(4) { animation-delay:45ms; } .bar i:nth-child(n+5) { animation-delay:60ms; }
  .ring2 circle + circle { animation:ringin .34s var(--ease-out) both; }
}
@keyframes barin { from { transform:scaleX(0); } to { transform:none; } }
@keyframes ringin { from { stroke-dasharray:0 999; } }
.sheetbar { display:none; }
@media (max-width:960px) {
  .md.sheet-open .dcol { display:block; position:fixed; inset:0; z-index:30; max-height:none; border:0; border-radius:0; overflow:auto; overscroll-behavior:contain; box-shadow:none; }
  .md.sheet-open .sheetbar { display:flex; position:sticky; top:0; z-index:2; padding:8px 12px; background:rgba(255,255,255,.92); backdrop-filter:blur(10px); border-bottom:1px solid #E6E8ED; }
  .sheetbar .back { min-height:44px; padding:0 12px; border:0; border-radius:10px; background:transparent; font:600 15px var(--sans); color:#101114; cursor:pointer; }
  .sheetbar .back:focus-visible { outline:2px solid #101114; outline-offset:2px; }
  .md.sheet-open .pane { padding:18px 16px 40px; }
  html.locked, html.locked body { overflow:hidden; }
}
@media (max-width:1180px) { .bento { grid-template-columns:repeat(2, minmax(0,1fr)); } .s4 { grid-column:span 2; } .rq { grid-template-columns:1fr; } }
@media (max-width:600px) { .bento { grid-template-columns:minmax(0,1fr); } .s2, .s4 { grid-column:span 1; } .pp { grid-template-columns:1fr; } .rq li { grid-template-columns:1fr; gap:6px; } .rq .st { justify-self:start; } }
/* Today, Signal: one job at a time with the Jobs detail, a progress strip, and what's next. */
.today2 .tdhead { display:flex; justify-content:space-between; align-items:flex-end; gap:16px 24px; flex-wrap:wrap; margin:0 0 10px; }
.today2 .daterow { margin:0 0 12px; }
@media (max-width:700px) { .daterow { flex-wrap:nowrap; overflow-x:auto; scrollbar-width:none; padding-bottom:2px; } .daterow::-webkit-scrollbar { display:none; } }
.today2 .tdhead h1 { font:700 32px/1.15 var(--sans); letter-spacing:-.025em; margin:0; }
.today2 .tdhead p { margin:6px 0 0; color:#5A5F6B; font-size:15px; } .today2 .tdhead p b { color:#101114; }
.today2 .tdhead a { color:#101114; display:inline-block; padding:10px 2px; }
.prog { display:flex; flex-wrap:wrap; gap:2px; }
.prog2 { display:none; }
.dash { width:26px; height:24px; padding:8px 2px; border:0; background:transparent; cursor:pointer; border-radius:6px; }
.dash::before { content:""; display:block; height:8px; border-radius:4px; opacity:.4; transition:opacity .16s var(--ease), transform .2s var(--ease-out); }
.dash.b-hi::before { background:#1FA873; } .dash.b-mid::before { background:#5B97F2; } .dash.b-lo::before { background:#F0A35E; }
.dash[aria-current="true"]::before { opacity:1; transform:scaleY(1.5); }
.dash:hover::before { opacity:.8; }
.dash.d-ap::before, .dash.d-no::before, .dash.d-sv::before { opacity:1; background:#101114; }
.dash.d-no::before { background:#B4BAC5; } .dash.d-sv::before { background:repeating-linear-gradient(90deg,#101114 0 4px,#D3D7DE 4px 6px); }
.dash:focus-visible, .nx:focus-visible, .tdnav .ob:focus-visible, .today2 .tdhead a:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.tdwrap { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:20px; align-items:start; }
.tdcard { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:22px; box-shadow:0 30px 60px -40px rgba(16,24,40,.35); min-width:0; }
.tdcard .pane { padding:26px 30px 22px; }
.tdnext { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:18px; padding:14px 16px; position:sticky; top:84px; }
.tdnext small { display:block; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#5A5F6B; margin-bottom:4px; }
.tdnext ol { list-style:none; margin:0; padding:0; }
.nx { display:flex; gap:12px; width:100%; min-height:44px; padding:10px 6px; margin:0 -6px; border:0; border-top:1px solid #EEF0F3; background:transparent; text-align:left; cursor:pointer; border-radius:8px; font:inherit; color:inherit; transition:background-color .16s var(--ease); }
.tdnext li:first-child .nx { border-top:0; } .nx:hover { background:#F6F7F9; }
.nx b { font:700 18px/1.2 var(--sans); min-width:28px; } .nx span { font-size:13px; color:#5A5F6B; display:flex; flex-direction:column; } .nx strong { font:600 14px/1.35 var(--sans); color:#101114; }
.tdnext .tdend { margin:6px 0 0; }
.tdnav { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:16px; }
.kb { font:500 12px var(--mono); color:#5A5F6B; text-align:center; }
.tdempty { background:#FFFFFF; border:1px solid #E6E8ED; border-radius:22px; padding:40px 32px; text-align:center; color:#393D47; }
.tdempty a { color:#101114; display:inline-block; padding:10px 4px; }
@media (max-width:960px) {
  .tdwrap { grid-template-columns:minmax(0,1fr); } .tdnext { position:static; } .kb { display:none; }
  .tdcard .pane { padding:18px 16px; }
  .tdnav { padding:4px 0 12px; }
}
@media (max-width:720px) {
  .today2 .prog { display:none; } .prog2 { display:flex; gap:3px; flex-wrap:wrap; width:100%; } .prog2 i { flex:1; min-width:10px; height:8px; border-radius:4px; opacity:.4; }
  .prog2 i.b-hi { background:#1FA873; } .prog2 i.b-mid { background:#5B97F2; } .prog2 i.b-lo { background:#F0A35E; } .prog2 i.on { opacity:1; transform:scaleY(1.4); } .prog2 i.d-ap, .prog2 i.d-sv { opacity:1; background:#101114; } .prog2 i.d-no { opacity:1; background:#B4BAC5; }
  body.clean .toast { top:76px; bottom:auto; }
}
/* Today (owner, Nov 23): the score sits in the job header, posted and pay on the company line, and at
   most six requirements show (the rest a click away). Type and spacing stay at full size; the decision
   buttons are on screen without scrolling at every size. */
body.clean main:has(.today2) { padding-top:12px; padding-bottom:40px; }
.board.today2 { padding-top:16px; }
.phm { display:flex; align-items:center; gap:10px; } .phm b { font:700 48px/1 var(--sans); letter-spacing:-.04em; } .phm span { font-size:13px; line-height:1.35; color:#393D47; }
.today2 .ph { grid-template-columns:56px minmax(0,1fr) auto; align-items:center; }
.today2 .pt h2 a { color:#101114; text-decoration:none; } .today2 .pt h2 a:hover { text-decoration:underline; } .today2 .pt h2 a:focus-visible { outline:2px solid #101114; outline-offset:2px; } .today2 .pco .pay { color:#0B6A47; font-weight:600; }
.today2 .verdict, .today2 .gapt { grid-column:1 / -1; }
.today2 .rqmore { margin:8px 0 0; } .today2 .rqmore a { color:#101114; display:inline-block; padding:6px 0; }
/* No dead space (owner, Nov 23): the right column follows the scroll with this job's gap and heads-up, then
   what is next; the header is one line beside the progress strip. Narrow screens keep both notes in the card. */
@media (min-width:961px) { .today2 .tdwrap { grid-template-columns:minmax(0,1fr) 320px; } }
.today2 .tdrail { position:sticky; top:84px; display:grid; gap:12px; align-self:start; min-width:0; }
.today2 .tdrail .tdnext { position:static; }
.today2 .tdside { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; } .today2 .tdside[hidden] { display:none; } .today2 .tdside > .tile { grid-column:1 / -1; justify-self:stretch; }
.today2 .tile.inl { display:none; }
/* Follow-ups due: top of the right column on wide screens, a folded line above the job on narrow ones. */
.fuq { background:#FFFFFF; border:1px solid #F3C9C2; border-radius:18px; padding:12px 14px; min-width:0; }
.fuq > summary { display:flex; align-items:center; gap:8px; min-height:32px; padding-right:6px; font:700 15px var(--sans); color:#101114; cursor:pointer; list-style:none; }
.fuq > summary::-webkit-details-marker { display:none; }
.fuq > summary::after { content:""; margin-left:auto; width:7px; height:7px; border-right:2px solid #5A5F6B; border-bottom:2px solid #5A5F6B; transform:rotate(45deg); }
.fuq[open] > summary::after { transform:translateY(3px) rotate(-135deg); }
.fuq > summary:focus-visible, .fuq a:focus-visible, .fuq .ob:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.fudot { width:9px; height:9px; border-radius:50%; background:#B42318; box-shadow:0 0 0 4px #FDE4E1; }
.fuq:not([open]) > ol, .fuq:not([open]) > .fumore { display:none; }
.fuq ol { list-style:none; margin:8px 0 0; padding:0; display:grid; gap:8px; }
.fui { border-top:1px solid #EEF0F3; padding-top:8px; display:grid; gap:6px; }
.fui:first-child { border-top:0; padding-top:0; }
.fut b { display:block; font:600 14px/1.35 var(--sans); color:#101114; overflow-wrap:anywhere; }
.fut span { font-size:12.5px; color:#5A5F6B; overflow-wrap:anywhere; } .fut em { font-style:normal; font-weight:600; color:#7A3A06; } .fui.od .fut em { color:#B42318; }
.fua { display:flex; flex-wrap:wrap; gap:6px; }
.fua .ob { min-height:32px; padding:0 10px; font-size:13px; border-radius:8px; text-decoration:none; }
.fua .ob.quiet { border-color:#E6E8ED; }
.fumore { margin:8px 0 0; font-size:13px; } .fumore a { color:#101114; display:inline-block; padding:4px 0; }
@media (min-width:961px) {
  .today2 .tdwrap:has(> .fuq) { grid-template-rows:auto 1fr; }
  .today2 .tdwrap > .fuq { grid-column:2; grid-row:1; }
  .today2 .tdwrap:has(> .fuq) > .tdcard { grid-column:1; grid-row:1 / span 2; }
  .today2 .tdwrap:has(> .fuq) > .tdrail { grid-column:2; grid-row:2; }
}
@media (max-width:960px) { .today2 .fuq { margin-bottom:12px; } .fua .ob { min-height:44px; } }
.today2 > .fuq { margin-bottom:12px; }
/* Clearlist noticed (learned filters): atop the right column when wide, above the job when narrow. */
.lnc { background:#FFFFFF; border:1px solid #C7DAFB; border-radius:18px; padding:14px 16px; min-width:0; box-shadow:0 18px 40px -30px rgba(29,79,176,.45); }
.lnc .k { display:block; font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:#1D4FB0; margin:0 0 6px; }
.lnc h2 { font:700 16px/1.35 var(--sans); margin:0 0 6px; color:#101114; } .lnc p { font-size:13px; color:#393D47; margin:0 0 10px; line-height:1.45; }
.lnb { display:grid; gap:6px; } .lnb .cb, .lnb .ob { justify-content:flex-start; text-align:left; min-height:40px; white-space:normal; }
.lnb .cb span { font-weight:500; font-size:12px; color:#D9DCE2; margin-left:6px; }
.lnc button:focus-visible, .lnundo button:focus-visible, .lnundo a:focus-visible { outline:2px solid #101114; outline-offset:2px; }
.lnc-top { display:none; margin:0 0 12px; }
.lnundo { display:flex; align-items:center; gap:4px 10px; flex-wrap:wrap; margin:0 0 12px; padding:8px 12px; border-radius:12px; background:#F5F8FE; border:1px solid #C7DAFB; font-size:13.5px; color:#1C2E55; }
.lnundo .ob { min-height:36px; } .lnundo a { color:#101114; padding:8px 2px; }
@media (max-width:960px) { .lnc-rail { display:none; } .lnc-top { display:block; } .lnb .cb, .lnb .ob { min-height:44px; } .lnundo .ob { min-height:44px; } }
.learned .lrow { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.learned .lacts { display:flex; gap:8px; flex-wrap:wrap; } .learned .lempty { margin:0; padding:14px 0 4px; font-size:14px; color:var(--muted); }
.today2 .tdhead { align-items:center; }
.today2 .tdhead > div:first-child { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 16px; }
.today2 .tdhead p { margin:0; }
@media (max-width:960px) {
  .today2 .tdside { display:none; }
  .today2 .tile.inl { display:block; }
  .today2 .tdrail { position:static; }
}
@media (max-width:720px) {
  .today2 .ph { grid-template-columns:44px minmax(0,1fr) auto; }
  .phm b { font-size:34px; } .phm span { display:none; }
  .today2 .verdict, .today2 .gapt, .today2 .evid { grid-column:1 / -1; }
  /* Very long titles and places stop at three lines on a phone (all of it is on the full posting). */
  .today2 .pt h2 a, .today2 .pco { display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
  /* On a phone the decision comes straight after the verdict line, so it is on the first screen. */
  .today2 .verdict { display:flex; flex-direction:column; } .today2 .verdict .vb { order:1; margin:4px 0 12px; } .today2 .verdict ul, .today2 .verdict .lchk { order:2; } .today2 .verdict .vres { order:3; }
}
.gapstamp { font:500 10.5px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--desk-amber); border:2px solid currentColor; border-radius:4px; padding:1px 5px; transform:rotate(-4deg); display:inline-block; }
.paper .gapstamp { color:var(--amber); }
.gapcol .muted, .gapcol .num.muted { color:var(--desk-muted); }
.deskkicker { color:var(--desk-muted); margin:0 0 8px; }
.bulletin { max-width:1120px; margin:0 auto; display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px; }
.bulletin .panel { border-radius:14px; border:1px solid var(--rule); box-shadow:var(--slip-shadow); padding:18px 20px; }
.bulletin .span2 { grid-column:span 3; }
.bulletin .label { margin-bottom:12px; }
.note.onp { color:var(--muted); margin:10px 0 0; }
svg.payruler { display:block; width:100%; height:auto; }
svg.payruler .axis { fill:var(--rule); stroke:var(--muted); stroke-width:1; }
svg.payruler .axislabel { fill:var(--muted); font:500 13px var(--mono); }
svg.payruler .tickp { stroke:var(--ink); stroke-width:1.5; opacity:.55; }
svg.payruler .pin { fill:var(--verm); } svg.payruler .pinline { stroke:var(--verm); stroke-width:2; }
ol.tally { list-style:none; margin:0; padding:0; }
ol.tally li { display:grid; grid-template-columns:minmax(0,1fr) 90px 32px; gap:10px; align-items:center; padding:4px 0; font-size:14px; }
ol.tally .nm { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
ol.tally svg { width:100%; height:8px; } ol.tally .ms { fill:var(--muted); } ol.tally .hv { fill:var(--green); }
ol.tally li.have .nm { color:var(--green); font-weight:600; }
ol.tally .num { text-align:right; color:var(--muted); }
dl.funnel { display:grid; grid-template-columns:1fr 1fr; gap:14px 10px; margin:0; }
dl.funnel dt { font:500 11px var(--mono); letter-spacing:.08em; text-transform:uppercase; color:var(--muted); }
dl.funnel dd { margin:2px 0 0; font:600 34px/1 var(--serif); }
.folders { max-width:1120px; margin:0 auto; display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:22px 18px; }
.folder { border-radius:4px 14px 14px 14px; border:1px solid var(--rule); box-shadow:var(--slip-shadow); padding:18px 18px 14px; margin-top:16px; background:#EFE2C4; }
.folder .tab { position:absolute; top:-22px; left:-1px; height:22px; padding:3px 12px 0; border-radius:8px 8px 0 0; background:#EFE2C4; border:1px solid var(--rule); border-bottom:0; color:#5E4B22; }
.folder .kicker a { color:#5E4B22; display:inline-block; padding:4px 0; }
.folder .fhead { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; }
.folder .ftitle { font:500 22px/1.2 var(--serif); margin:2px 0 0; } .folder .ftitle a { color:var(--ink); text-decoration:none; display:inline-block; padding:2px 0; } .folder .ftitle a:hover { text-decoration:underline; }
.folder .sc { font:600 30px/1 var(--serif); }
ol.routing { list-style:none; margin:16px 0 8px; padding:0; display:grid; grid-template-columns:repeat(5, 1fr); border:1px solid #CDB98C; border-radius:6px; overflow:hidden; }
ol.routing li { font:500 10px var(--mono); letter-spacing:.06em; text-transform:uppercase; text-align:center; padding:8px 2px; color:#6E5A2C; border-left:1px dashed #CDB98C; }
ol.routing li:first-child { border-left:0; }
ol.routing li.on { color:var(--green); font-weight:600; background:rgba(15,107,71,.08); }
.folder .fnote { font-size:13px; margin:0; color:#6E5A2C; }
.folder .muted { color:#6E5A2C; }
ol.steps { list-style:none; max-width:760px; margin:0 auto; padding:0; display:grid; gap:14px; }
.step { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:18px; align-items:start; padding:20px 22px; border-radius:14px; border:1px solid var(--rule); box-shadow:var(--slip-shadow); }
.step .stepn { font:600 44px/1 var(--serif); color:var(--muted); }
.step.done .stepn { color:var(--green); }
.step h2 { font:500 22px var(--serif); margin:0 0 4px; } .step p { margin:0 0 6px; color:var(--muted); }
.step a { color:var(--ink); display:inline-block; padding:4px 0; }
@media (prefers-reduced-motion: no-preference) {
  .sheet.wide, .bulletin .panel, .folder, table.register, .step, .profilecols > * { animation:rise .32s var(--ease-out) 40ms both; }
  .bulletin .panel:nth-child(2), .folder:nth-child(2), .step:nth-child(2) { animation-delay:90ms; } .bulletin .panel:nth-child(n+3), .folder:nth-child(n+3), .step:nth-child(n+3) { animation-delay:140ms; }
}
@media (max-width:980px) {
  .cols, .profilecols { grid-template-columns:1fr; } .cols .main { border-right:0; }
  .bulletin { grid-template-columns:1fr; } .bulletin .span2 { grid-column:auto; }
}
@media (max-width:820px) {
  .sheethead { grid-template-columns:1fr; padding:22px 20px 18px; } .sheethead .score { order:-1; text-align:left; }
  .sheethead h1.title, .sheethead h2.title { font-size:28px; }
  .cols .sec { padding:18px 20px; }
  ol.timeline li { grid-template-columns:1fr; gap:2px; }
  table.register th:nth-child(4), table.register td:nth-child(4), table.register th:nth-child(5), table.register td:nth-child(5) { display:none; }
  .subtabs a, .crumbs a { min-height:44px; }
  .step { grid-template-columns:auto minmax(0,1fr); } .step > .status { grid-column:2; justify-self:start; }
}
@media (max-width:820px) {
  .top .in { flex-wrap:wrap; gap:0 12px; padding:8px 16px 0; }
  .tabs { order:3; width:100%; margin:4px -12px 0; overflow-x:auto; scrollbar-width:none; }
  .fresh { margin-left:auto; }
  .fresh .fwide { display:none; }
  main { padding:20px 12px 140px; }
  .dateline { margin-bottom:16px; }
  .tick, button.tick { width:44px; height:44px; }
  .dateline > .ticks { flex-wrap:nowrap; overflow-x:auto; scrollbar-width:none; margin:0 -12px; padding:0 12px; }
  .deck { margin-bottom:40px; }
  .under.u2 { display:none; }
  .cardhead { grid-template-columns:1fr; gap:6px; padding:22px 20px 18px; }
  .score { order:-1; text-align:left; display:flex; align-items:flex-end; gap:14px; flex-wrap:wrap; }
  .score .big { font-size:88px; }
  .score .word { margin:0 0 8px; }
  .ruler { margin:0 0 10px; width:120px; }
  h2.title { font-size:30px; line-height:34px; }
  .sec { padding:18px 20px; }
  .stamp { top:20px; right:20px; font-size:18px; }
  section.job .actions { display:none; }
  .actions.phonebar { display:flex; position:fixed; left:0; right:0; bottom:0; z-index:4; border-radius:0; padding:10px 12px calc(10px + env(safe-area-inset-bottom, 0px)); border-top:1px solid var(--rule); background:var(--paper-2); color:var(--ink); box-shadow:0 -8px 24px rgba(0,0,0,.18); }
  .ev summary, .ev .line { flex-wrap:wrap; row-gap:2px; } .ev summary span, .ev .line span { flex-basis:100%; padding-left:26px; }
  .actions .b { flex:1 1 0; justify-content:center; min-height:56px; padding:0 8px; }
  .actions .navb, .actions .spacer, .actions kbd, .actions .wide { display:none; }
  .pop .chips button { min-height:48px; }
  .toast { top:auto; bottom:96px; } .toast button { min-height:44px; }
  .slip { grid-template-columns:minmax(0,1fr) auto; } .slip .stampcell { grid-column:1 / -1; } .slip .when { text-align:left; }
  .b.sm, button.status { min-height:44px; }
  .hrow, .more { margin-left:0; grid-template-columns:1fr; }
  details.group > summary .pill { min-width:56px; font-size:36px; }
  details.group > summary svg.gbar { display:none; }
  .stepper button, .stepper input { height:44px; } .stepper button { width:44px; }
  .tog span { min-height:44px; }
  .lede { font-size:28px; }
  .caught h2 { font-size:52px; }
}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration:.01ms !important; animation-duration:.01ms !important; animation-delay:0s !important; } }
`;

const SVG = {
  check: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
  dot: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="4"/></svg>',
  saved: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2h8v12l-4-3-4 3z"/></svg>',
  open: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 3H3v10h10v-3M9 3h4v4M13 3L7 9"/></svg>',
  alert: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1l7 13H1L8 1zm0 4.5a.9.9 0 0 0-.9.9v3.2a.9.9 0 1 0 1.8 0V6.4A.9.9 0 0 0 8 5.5zm0 6.1a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>',
  logo: '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke-linecap="round" stroke-width="2.5" aria-hidden="true"><path d="M2 5.5l2.2 2.2L9 3" stroke="var(--accent)"/><path d="M2 11h16M2 16.5h10" stroke="var(--ink)"/></svg>',
};

const band = (s) => (s >= 80 ? ['strong', 'Strong'] : s >= 65 ? ['good', 'Good'] : ['fair', 'Fair']);
function ring(score, limited, size) {
  const n = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  return `<svg class="ring ${band(n)[0]}${limited ? ' limited' : ''}" width="${size}" height="${size}" viewBox="0 0 36 36" role="img" aria-label="Match ${n} of 100"><circle class="track" cx="18" cy="18" r="15.9"/><circle class="val" cx="18" cy="18" r="15.9" stroke-dasharray="${n} 100"/><text x="18" y="22" text-anchor="middle" class="num">${n}</text></svg>`;
}

/** Local clock time ("8:02 AM") or, if not today, a short date. */
export function when(iso, now) {
  if (!iso) return '';
  const d = new Date(iso), n = new Date(now);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === n.toDateString() ? time : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
}

const daysAgo = (iso, now) => (iso ? Math.max(0, Math.floor((Date.parse(now) - Date.parse(iso)) / 86400000)) : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// "Troy, MI; Allen, TX; ..." becomes "Troy, MI and 9 more places".
function places(loc) {
  const p = String(loc || '').split(/;\s*/).filter(Boolean);
  if (!p.length) return 'Location not listed';
  return p.length > 2 ? `${p[0]} and ${p.length - 1} more places` : p.join('; ');
}
const LOC_SHORT = { dfw: 'DFW', remote_us: 'Remote', texas: 'Texas' };

// "<what the posting asks>: you have <evidence>" becomes a short label for the ask (its subject
// and years) plus the evidence; the full ask is kept for the expandable line.
const FILL = /\b(years?|yrs|of|experience|hands-on|knowledge|familiarity|proficiency|proficient|understanding|ability|to|with|in|and|or|both|the|a|an|across|using|developing|supporting|working|basic|strong|solid|deep|including|such|as|other|related|demonstrated|professional)\b/gi;
export function evidence(line) {
  const s = String(line).replace(/\s+/g, ' ').trim();
  const i = s.indexOf(': you have ');
  if (i < 0) return { label: null, ev: s, ask: s };
  const ask = s.slice(0, i).replace(/\.$/, ''), ev = s.slice(i + 11);
  const yrs = ask.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs)/i);
  const subject = ask.replace(/\d{1,2}\s*\+?\s*(years?|yrs)/gi, ' ').replace(FILL, ' ').replace(/[^\w/#+.-]+/g, ' ').trim().split(/\s+/).slice(0, 4).join(' ');
  let label = (subject || ask).replace(/[.,;:]+$/, '');
  if (label.length > 34) label = `${label.slice(0, 33).replace(/\s+\S*$/, '')}…`;
  label = label.charAt(0).toUpperCase() + label.slice(1) + (yrs ? ` · ${yrs[1]}+ yrs` : '');
  return { label, ev: ev.length > 90 ? `${ev.slice(0, 89).replace(/\s+\S*$/, '')}…` : ev, ask };
}

function shorten(s, max = 160) {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : t;
}

// Shared inline SVG: the deck logo, paper grain and the stamp's rough edge (no image files).
const LOGO = '<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect x="6" y="5" width="18" height="5" rx="2.5" fill="#B8321A"/><rect x="2" y="12" width="20" height="5" rx="2.5" fill="currentColor" opacity=".85"/><rect x="2" y="19" width="20" height="5" rx="2.5" fill="currentColor" opacity=".5"/></svg>';
const FILTERS = '<svg class="grain" aria-hidden="true" focusable="false"><filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter><filter id="rough"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1"/><feDisplacementMap in="SourceGraphic" scale="2"/></filter></svg>';

const GEAR = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="10" cy="10" r="2.6"/><path d="M10 1.8v2.4M10 15.8v2.4M1.8 10h2.4M15.8 10h2.4M4.2 4.2l1.7 1.7M14.1 14.1l1.7 1.7M4.2 15.8l1.7-1.7M14.1 5.9l1.7-1.7"/></svg>';

// Today's three views share one row of tabs: the desk, what you decided, what never reached it.
function subtabs(active, nav) {
  const t = [['/', 'Desk', nav?.today, 'today'], ['/done', 'Done', nav?.done, 'done'], ['/filtered', 'Filtered out', nav?.hidden, 'hidden']];
  return `<nav class="subtabs" aria-label="Today">${t.map(([href, label, n, key]) => `<a href="${href}"${active === href ? ' class="on" aria-current="page"' : ''}>${label}${n != null ? ` <span class="num" data-count="${key}">${n}</span>` : ''}</a>`).join('')}</nav>`;
}

function layout({ title, active, status, nav, now, body, nonce, script = '', theme = '' }) {
  const section = ['/done', '/filtered'].includes(active) ? '/' : active;
  const links = [['/', 'Today', nav?.today, 'today'], ['/applications', 'Applications', nav?.applied, 'applied'], ['/jobs', 'Jobs', null], ['/companies', 'Companies', null], ['/profile', 'Profile', null], ['/insights', 'Insights', null], ['/resumes', 'Résumés', null]] // Tune stays reachable at /tune for testing, off the menu
    .map(([href, label, n, key]) => `<a href="${href}"${section === href ? ' class="on" aria-current="page"' : ''}><span>${label}</span>${n != null ? `<span class="n num" data-count="${key}">${n}</span>` : ''}</a>`).join('');
  const banner = status.problems.length
    ? `<div class="banner" role="alert">${SVG.alert}<div>${status.problems.map((p) => `<p>${esc(p)}</p>`).join('')}</div></div>` : '';
  // Say which day the jobs were collected when it is not today: "Updated" alone would hide a
  // collection that stopped early behind a fresh matching time.
  const last = status.lastMatchAt || status.lastRunAt;
  const older = status.jobsFrom && new Date(status.jobsFrom).toDateString() !== new Date(now).toDateString();
  // Narrow screens drop the words in .fwide, so the header keeps to one row.
  const label = status.collecting ? 'Collecting<span class="fwide"> jobs now</span>'
    : older ? `<span class="fwide">Jobs from </span>${esc(new Date(status.jobsFrom).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }))}`
    : `Updated ${esc(when(last, now))}`;
  const fresh = last ? `<div class="fresh${status.problems.length ? ' stale' : ''}" title="${esc(status.update?.current || '')}"><i></i><span>${label}</span></div>` : '<div class="fresh stale"><i></i><span>No run yet</span></div>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Clearlist</title><style nonce="${nonce}">${CSS}</style></head><body${theme ? ` class="${theme}"` : ''}>${FILTERS}
<header class="top"><div class="in"><a class="brand" href="/" aria-label="Clearlist">${LOGO}<span>Clearlist</span></a><nav class="tabs" aria-label="Sections">${links}</nav>${fresh}<a class="gear${active === '/settings' ? ' on' : ''}" href="/settings" aria-label="Settings" title="Settings"${active === '/settings' ? ' aria-current="page"' : ''}>${GEAR}</a></div></header>
${banner}<main>${body}</main>
<div class="toast" id="toast" role="status" hidden><span id="toast-msg"></span><button type="button" id="toast-undo">Undo</button></div>
${script ? `<script nonce="${nonce}">${POST}\n${TOAST_JS}\n${script}</script>` : ''}</body></html>`;
}

const CO_NOISE = new Set(['inc', 'incorporated', 'llc', 'ltd', 'corp', 'corporation', 'co', 'company', 'group', 'the', 'of', 'and', 'plc', 'lp', 'llp']);
export function monogram(company) {
  const all = String(company || '').normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const words = all.filter((w) => !CO_NOISE.has(w.toLowerCase()));
  const first = (w) => Array.from(w)[0] || '';
  const raw = words.length > 1 ? first(words[0]) + first(words[1]) : Array.from(words[0] || '').slice(0, 2).join('');
  // Upper-casing must not grow the monogram ("ß" becomes "SS"), so keep at most two characters.
  const letters = Array.from(raw.toLocaleUpperCase('en-US')).slice(0, 2).join('') || '?';
  let h = 0; for (const c of words.join(' ').toLowerCase()) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return { letters, hue: h % 8 };
}

const scoreOf = (r) => Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
const peekText = (r) => `${r.company} · ${scoreOf(r)}`;

// One tick per job in today's progress row: decided ticks are coloured marks; jobs still to decide
// are buttons (a listbox), so the row doubles as the way to jump to any job.
function row(r, i, sel) {
  const n = scoreOf(r);
  const label = `${r.title} at ${r.company}, match ${n} of 100, ${band(n)[1]}${r.confidence === 'limited' ? ', limited details' : ''}`;
  return `<button type="button" class="row tick" role="option" id="row-${i}" aria-selected="${i === sel}" aria-controls="job-${i}" data-i="${i}" aria-label="${esc(label)}" title="${esc(`${r.title} · ${r.company} · ${n}`)}"><i></i></button>`;
}

// 20-tick ruler filled to the score.
function ruler(n) {
  const on = Math.round(n / 5);
  return `<svg class="ruler" viewBox="0 0 160 10" aria-hidden="true">${Array.from({ length: 20 }, (_, k) => `<rect x="${k * 8}" y="${k % 5 === 4 ? 0 : 3}" width="5" height="${k % 5 === 4 ? 10 : 7}" rx="1"${k < on ? ' class="on"' : ''}/>`).join('')}</svg>`;
}

// The paper card: kicker, title, facts line, the big score, ruled sections, and the action footer.
function detail(r, i, sel, now) {
  const s = r.summary;
  const url = esc(safeUrl(r.url));
  const age = daysAgo(r.posted_at || r.first_seen_at, now);
  const saved = r.action?.action === 'saved';
  const n = scoreOf(r);
  const [cls, word] = band(n);
  const evs = r.shown_because.map(evidence);
  // A skill is marked as yours when "why it's a match" names it (the evidence came from your profile).
  const why = r.shown_because.join(' ').toLowerCase();
  const hasSkill = (k) => k.toLowerCase().split('/').some((part) => part.length > 1 && why.includes(part.trim()));
  const warns = [...r.watch_out, ...s.flags, ...(r.reposts ? [`Reposted ${r.reposts}x in 90 days (closed and posted again)`] : [])];
  const facts = [
    s.pay ? `<span class="pay">${esc(s.pay)}</span>` : '<span>Pay not listed</span>',
    `<span>${esc(s.setup || LOC_SHORT[r.loc_class] || 'Setup not listed')}</span>`,
    s.years ? `<span><b>${esc(s.years)}+</b> yrs</span>` : '',
    s.degree ? `<span>Degree ${esc(s.degree)}</span>` : '',
    age !== null ? `<span>${age === 0 ? 'Posted today' : `Posted ${plural(age, 'day')} ago`}</span>` : '',
  ].filter(Boolean).join('');
  return `<section class="job paper${i === sel ? ' first' : ''}" id="job-${i}" data-i="${i}" data-key="${esc(r.dedupe_key)}" data-peek="${esc(peekText(r))}" aria-label="${esc(r.title)}"${i === sel ? '' : ' hidden'}${i === sel ? '' : ''}>
<div class="stamp" aria-hidden="true"></div>
<div class="cardhead"><div><div class="kicker">${esc(r.company)} · ${esc(places(r.location))}</div>
<h2 class="title"><a href="${url}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></h2>
<div class="facts num">${facts}</div></div>
<div class="score ${cls}" role="img" aria-label="Match ${n} of 100, ${word}${r.confidence === 'limited' ? ', limited details' : ''}"><span class="big" aria-hidden="true">${n}</span><span class="word" aria-hidden="true">${r.confidence === 'limited' ? `${word} · few details` : word}</span>${ruler(n)}</div></div>
${evs.length ? `<div class="sec why"><div class="label">Why it matches</div>${evs.map((e) => (e.label
    ? `<details class="ev"><summary>${SVG.check}<b>${esc(e.label)}</b><span>${esc(e.ev)}</span></summary><div class="orig">Posting asks: ${esc(shorten(e.ask, 300))}</div></details>`
    : `<div class="ev"><div class="line">${SVG.check}<span>${esc(shorten(e.ev))}</span></div></div>`)).join('')}</div>` : ''}
${warns.length ? `<div class="sec watch"><div class="label">Watch out</div>${warns.map((w) => `<div class="warnline">${esc(shorten(w))}</div>`).join('')}</div>` : ''}
${s.mustHave.length ? `<div class="sec asks"><div class="label">They ask for</div><ul class="asks">${s.mustHave.slice(0, 6).map((m) => `<li>${esc(shorten(m))}</li>`).join('')}</ul></div>` : ''}
${s.skills.length ? `<div class="sec skills"><div class="label">Skills</div><div class="chips">${s.skills.map((k) => `<span class="chip${hasSkill(k) ? ' have' : ''}">${esc(k)}</span>`).join('')}</div></div>` : ''}
<div class="actions dock"><button type="button" class="b navb" data-nav="-1" aria-label="Previous job" title="Previous job (k)">←</button><button type="button" class="b navb" data-nav="1" aria-label="Next job" title="Next job (j)">→</button><span class="spacer"></span>
<button type="button" class="b nfm" data-act="not_for_me">Pass <kbd>n</kbd></button>${saved ? '<button type="button" class="b" data-act="cleared" title="Remove from saved">Unsave <kbd>s</kbd></button>' : '<button type="button" class="b" data-act="saved">Save <kbd>s</kbd></button>'}<button type="button" class="b applied" data-act="applied">Applied <kbd>a</kbd></button><a class="b primary" href="${url}" target="_blank" rel="noopener noreferrer"><span>Open<span class="wide"> posting</span></span> ↗</a></div>
</section>`;
}

const REASON_POP = `<div class="pop paper" id="pop" role="dialog" aria-label="Why pass?" hidden><p>Why pass? Press 1 to 7</p><div class="chips">${NOT_FOR_ME_REASONS.map(([v, l], i) => `<button type="button" data-r="${v}">${i + 1} · ${l}</button>`).join('')}</div><input id="pop-note" maxlength="500" placeholder="Note (optional), then pick a reason" aria-label="Note (optional)"></div>`;

const KEYS = `<dialog class="keys paper" id="keys" aria-labelledby="keys-h"><h2 id="keys-h">Keyboard</h2><dl>
<dt><kbd>j</kbd> <kbd>k</kbd></dt><dd>Next / previous job (or <kbd>→</kbd> <kbd>←</kbd>)</dd><dt><kbd>o</kbd></dt><dd>Open the posting</dd>
<dt><kbd>a</kbd></dt><dd>Stamp Applied</dd><dt><kbd>s</kbd></dt><dd>Save / unsave</dd><dt><kbd>n</kbd></dt><dd>Pass, then <kbd>1</kbd>–<kbd>7</kbd> for the reason</dd>
<dt><kbd>u</kbd></dt><dd>Undo the last decision</dd><dt><kbd>Esc</kbd></dt><dd>Close</dd><dt><kbd>?</kbd></dt><dd>This list</dd></dl>
<form method="dialog"><button class="b primary">Close</button></form></dialog>`;

const bar = (part, whole, cls = 'gbar') => { const w = whole ? Math.max(0, Math.min(100, (100 * part) / whole)) : 0; return `<svg class="${cls}" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="trk" width="100" height="4" rx="2"/>${w ? `<rect class="fil" width="${w.toFixed(2)}" height="4" rx="2"/>` : ''}</svg>`; };

// Today: the dateline with one tick per job, then the deck: the top card and two cards beneath it.
export function renderToday({ status, shown, done, counts, now, nonce, nav }) {
  const open = shown.filter((r) => r.action?.action !== 'saved');
  const saved = shown.filter((r) => r.action?.action === 'saved');
  const ordered = [...open, ...saved];
  const sel = 0;
  const count = (a) => done.filter((r) => r.action.action === a).length;
  const strong = open.filter((r) => r.score >= 80).length;
  const day = new Date(now).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
  const decided = [...done].sort((a, b) => a.action.id - b.action.id).map((r) => `<span class="tick ${r.action.action === 'applied' ? 'ap' : 'no'}" title="${esc(r.title)}"><i></i></span>`).join('');
  const options = (open.length ? `<div role="group" aria-label="To review">${open.map((r, i) => row(r, i, sel)).join('')}</div>` : '')
    + (saved.length ? `<div role="group" aria-labelledby="saved-l"><div class="label sub" id="saved-l">Saved</div>${saved.map((r, j) => row(r, open.length + j, sel)).join('')}</div>` : '');
  const total = open.length + done.length;
  const progress = counts && (total || ordered.length) ? `<div class="ticks">${total ? `<span class="vh" id="prog-l">${done.length} of ${total} decided</span><div role="progressbar" aria-labelledby="prog-l" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done.length}" class="ticks">${decided}</div>` : ''}${ordered.length ? `<div class="list queue" role="listbox" aria-orientation="horizontal" aria-label="Jobs worth a look" id="list">${options}</div>` : ''}</div>` : '';
  const line = counts
    ? `<div class="dateline"><span>${esc(day)} — <b class="num">${open.length}</b> left${strong ? ` · <b class="num">${strong}</b> strong` : ''} · <span class="num">${counts.total}</span> checked · <a href="/filtered"><span class="num">${counts.hidden}</span> filtered out</a></span>${progress}</div>`
    : '<div class="dateline"><span>No results yet. The daily run fills this page each morning.</span></div>';
  const caught = counts && !open.length ? `<div class="caught"><h2>Desk clear.</h2>
<p><span class="num">${done.length}</span> decided · <span class="num">${count('applied')}</span> applied · <span class="num">${saved.length}</span> saved · <span class="num">${count('not_for_me')}</span> passed</p>
<a href="/done">See what you decided</a><a href="/filtered">Look through filtered out</a></div>` : '';
  const peek = (k) => (ordered[k] ? `<div class="under u${k} paper" aria-hidden="true"><div class="peek"><span>Next · ${esc(peekText(ordered[k]))}</span></div></div>` : `<div class="under u${k} paper" aria-hidden="true" hidden><div class="peek"><span></span></div></div>`);
  const body = `${subtabs('/', nav)}${line}
${caught}
${ordered.length ? `<div class="today" id="today"><div class="deck" id="deck">${peek(1)}${peek(2)}<div class="focus" role="region" aria-label="Selected job">${ordered.map((r, i) => detail(r, i, sel, now)).join('')}</div></div></div>
<div class="actions phonebar" aria-label="Decide" role="group"><button type="button" class="b nfm" data-act="not_for_me">Pass</button><button type="button" class="b" data-act="saved" data-save>Save</button><button type="button" class="b applied" data-act="applied">Applied</button><a class="b primary" data-open href="${esc(safeUrl(ordered[sel].url))}" target="_blank" rel="noopener noreferrer">Open ↗</a></div>` : ''}
${REASON_POP}${KEYS}`;
  return layout({ title: 'Today', active: '/', status, nav, now, body, nonce, script: TODAY_JS });
}

// Done: a ledger of stamped slips.
export function renderDone({ status, done, saved, decidedEarlier, now, nonce, nav }) {
  const sorted = [...done].sort((a, b) => b.action.id - a.action.id);
  const slip = (r, stamp, action) => `<div class="slip paper"><span class="stampcell">${stamp}</span><div><div class="t"><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></div><div class="co">${esc(r.company)}</div></div><span class="sc ${band(scoreOf(r))[0]}" aria-label="Match ${scoreOf(r)}">${scoreOf(r)}</span><div>${`<span class="when">${r.action && r.action.action !== 'saved' ? esc(when(r.action.at, now)) : 'On Today'}</span>`}${action}</div></div>`;
  const undo = (r, label = 'Undo') => `<button type="button" class="b sm" data-undo="${esc(r.dedupe_key)}">${label}</button>`;
  const applied = sorted.filter((r) => r.action.action === 'applied').map((r) => slip(r, '<span class="status ap">Applied</span>', undo(r)));
  const nfm = sorted.filter((r) => r.action.action === 'not_for_me').map((r) => slip(r, `<button type="button" class="status no" data-chg="${esc(r.dedupe_key)}" title="Change the reason">Not for me${r.action.reason ? ` · ${esc(REASON_LABEL[r.action.reason] || r.action.reason)}` : ''} ▾</button>`, undo(r)));
  const keep = saved.map((r) => slip(r, '<span class="status sv">Saved</span>', undo(r, 'Unsave')));
  const part = (title, items) => (items.length ? `<section aria-label="${title}"><h2>${title} <span class="n num">${items.length}</span></h2>${items.join('')}</section>` : '');
  const body = `${subtabs('/done', nav)}<div class="page-h"><h1>Done</h1><p>What you stamped today, and what you saved. Undo puts a job back on the desk; click a "Not for me" stamp to change the reason.</p></div>
${applied.length || nfm.length || keep.length ? `<div class="ledger">${part('Applied', applied)}${part('Passed', nfm)}${part('Saved', keep)}</div>` : '<div class="page-h"><p class="empty">Nothing decided yet today.</p></div>'}
${decidedEarlier ? `<div class="page-h"><p class="note">${decidedEarlier} you decided on before today ${decidedEarlier === 1 ? 'is' : 'are'} not listed.</p></div>` : ''}${REASON_POP}`;
  return layout({ title: 'Done', active: '/done', status, nav, now, body, nonce, script: DONE_JS, theme: 'clean' });
}

// Stored reasons carry location class ids ("location: Toronto (non_us)"); show them in words.
const LOC_WORDS = { non_us: 'outside the US', unknown: 'place unclear', remote_other: 'remote, not US', us_other: 'elsewhere in the US', texas: 'Texas, outside DFW', dfw: 'DFW', remote_us: 'remote, US' };
export function reasonText(s) {
  return String(s || '').replace(/^location:\s*/i, '').replace(/\((non_us|unknown|remote_other|us_other|texas|dfw|remote_us)\)/g, (_, id) => `(${LOC_WORDS[id]})`);
}

// Filtered out: what never reached the desk, by reason, with struck-through slips.
export function renderFiltered({ status, groups, total, now, nonce, nav }) {
  const ruleOf = (g) => (g.id?.startsWith('rule:') ? `#rule-${esc(encodeURIComponent(g.id.slice(5)))}` : g.id === 'learned' ? '#lh' : '');
  const gid = (g) => `g-${esc(String(g.id || 'other').replace(/[^\w-]+/g, '-'))}`;
  const body = `${subtabs('/filtered', nav)}<div class="page-h"><p class="lede">${total ? `${plural(total, 'job')} never reached your desk.` : 'Nothing was filtered out.'}</p><p>Each with the reason, biggest groups first. If a group looks wrong, change it in Settings.</p></div>
${groups.length ? `<div class="shred">${groups.map((g) => `<details class="group" id="${gid(g)}"><summary>${bar(g.rows.length, total)}${esc(g.label)} <span class="pill num">${g.rows.length}</span>${ruleOf(g) ? `<a href="/settings${ruleOf(g)}">Change this rule →</a>` : ''}</summary>${g.rows.slice(0, 200).map((r) => `<div class="hrow"><div class="t"><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><div>${esc(r.company)}${r.location ? ` · ${esc(places(r.location))}` : ''}</div></div><span class="reason" title="${esc(reasonText(r.reasons[0]))}">${esc(reasonText(r.reasons[0]))}</span></div>`).join('')}${g.rows.length > 200 ? `<p class="note more">and ${g.rows.length - 200} more</p>` : ''}</details>`).join('')}</div>` : ''}`;
  return layout({ title: 'Filtered out', active: '/filtered', status, nav, now, body, nonce, script: FILTERED_JS, theme: 'clean' });
}

const RULES = [
  ['seniority', 'Seniority', 'Titles above your level.'],
  ['yearsAbove', 'Years of experience', 'Postings that require more years than you set.'],
  ['secondLanguage', 'A second language', 'Roles that require speaking another language.'],
  ['chipHardware', 'Chip or hardware engineering', 'RTL, FPGA, ASIC and similar design work.'],
  ['mainframe', 'Mainframe', 'COBOL, JCL and z/OS roles.'],
];

// Learned filters (matching/traits.js): what each does, a switch, how many jobs it kept off Today.
function learnedSection(learned) {
  if (!learned) return '';
  const rows = learned.filters.map((f) => `<div class="rule lrow"><div><div class="n">${esc(f.label)}</div><div class="d">${f.mode === 'hide' ? 'Hidden from Today' : 'Shown less: they move down, great matches still appear'} · learned from your choices</div><div class="hides">${f.on ? (f.count ? `Keeping ${plural(f.count, 'job')} off Today` : 'Keeping none off Today right now') : 'Off'}</div></div>
<div class="lacts"><button type="button" class="ob" data-learn="${f.on ? 'off' : 'on'}" data-trait="${esc(f.id)}" aria-pressed="${f.on}">${f.on ? 'Switch off' : 'Switch on'}</button><button type="button" class="ob quiet" data-learn="${f.mode === 'hide' ? 'lower' : 'hide'}" data-trait="${esc(f.id)}">${f.mode === 'hide' ? 'Show fewer instead' : 'Hide instead'}</button></div></div>`).join('');
  return `<section class="sheet paper learned" aria-labelledby="lh"><div class="head"><span class="label" id="lh">Learned from your choices</span></div>
${rows || `<p class="lempty">As you pass on jobs, Clearlist spots what they have in common and asks before changing anything. A suggestion appears after ${learned.minPasses} Not for me picks that share something.</p>`}
${(learned.dismissed || []).length ? `<div class="rule lrow"><div><div class="n">Not asked about again</div><div class="d">You said to keep showing these: ${esc(learned.dismissed.map((d) => d.label).join(', '))}</div></div><div class="lacts">${learned.dismissed.map((d) => `<button type="button" class="ob quiet" data-learn="undismiss" data-trait="${esc(d.id)}">Ask about ${esc(d.label.toLowerCase())} again</button>`).join('')}</div></div>` : ''}</section>`;
}

import { PROVIDERS } from '../resume/llm.js';
// Settings: one paper sheet of ruled rows, AI provider selector, and the show line as a ruler.
export function renderSettings({ status, rules, showAt, ai = { provider: 'auto', model: null, baseUrl: null }, levels, nonce, profileProblem, hiddenBy = {}, now, nav, learned = null }) {
  const curProv = ai?.provider || 'auto';
  const aiBlock = `<div class="ai-cfg"><div class="n">AI provider &amp; model (Résumés &amp; Tuning)</div><div class="d">Auto-Detect uses whichever signed-in CLI plan (Codex, Claude Code, Gemini CLI) or API key is ready on this PC, or pick any cloud/local provider directly.</div><div class="ai-fld"><label for="ai-prov">Provider</label><select id="ai-prov" name="ai.provider" class="ai-in">${PROVIDERS.map((p) => `<option value="${esc(p.id)}"${p.id === curProv ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div><div class="ai-grid"><div class="ai-fld"><label for="ai-mod">Model override (optional)</label><input id="ai-mod" name="ai.model" class="ai-in" maxlength="120" placeholder="Default for chosen provider" value="${esc(ai?.model || '')}"></div><div class="ai-fld"><label for="ai-url">Custom / Local Base URL (optional)</label><input id="ai-url" name="ai.baseUrl" class="ai-in" maxlength="300" placeholder="http://127.0.0.1:8080/v1" value="${esc(ai?.baseUrl || '')}"></div></div></div>`;
  const extra = {
    seniority: `<div class="extra" role="group" aria-label="Levels to hide">${levels.map((l) => `<label class="tog"><input type="checkbox" name="seniority.level" value="${l}"${rules.seniority.levels.includes(l) ? ' checked' : ''}><span>${l[0].toUpperCase()}${l.slice(1)}</span></label>`).join('')}</div>`,
    yearsAbove: `<div class="extra"><span class="note" id="yrs-l">Hide when more than</span><span class="stepper"><button type="button" data-step="-1" aria-label="Fewer years">−</button><input type="number" name="yearsAbove.max" min="0" max="40" value="${esc(rules.yearsAbove.max)}" aria-labelledby="yrs-l yrs-r" class="num"><button type="button" data-step="1" aria-label="More years">+</button></span><span class="note" id="yrs-r">years are required</span></div>`,
  };
  const rule = ([id, name, desc]) => `<div class="rule" id="rule-${id}"><div><div class="n" id="rn-${id}">${esc(name)}</div><div class="d">${esc(desc)}</div><div class="hides">${hiddenBy[id] != null ? `Hides ${hiddenBy[id]} today` : 'Hides 0 today'}</div></div><input type="checkbox" class="switch" role="switch" name="${id}.enabled" aria-labelledby="rn-${id}"${rules[id].enabled ? ' checked' : ''}>${extra[id] || ''}</div>`;
  const body = `<div class="page-h"><h1>Settings</h1><p>Filters hide a job before it is scored, and every hidden job shows which filter hid it. Saving re-checks today's jobs straight away.</p></div>
${profileProblem ? `<p class="err">${esc(profileProblem)}</p>` : ''}
<form class="settings" id="settings"><div class="sheet paper">
<div class="head"><span class="label">Hide before scoring</span></div>${RULES.map(rule).join('')}
<div class="showline"><div class="row2"><div><div class="label" id="sa-l">Show jobs scoring at least</div><div class="d">Lower it to see more jobs; raise it to see fewer.</div></div><input type="number" class="showat num" name="showAt" min="0" max="100" value="${esc(showAt)}" aria-labelledby="sa-l"></div>
<div class="range"><input type="range" id="showAt-range" min="0" max="100" value="${esc(showAt)}" aria-labelledby="sa-l"><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="fair" x="0" width="65" height="6"/><rect class="good" x="65" width="15" height="6"/><rect class="strong" x="80" width="20" height="6"/></svg><div class="ends"><span>Fair · 0–64</span><span>Good</span><span>Strong · 80+</span></div></div></div>
${aiBlock}
<div class="savebar"><button class="b primary" type="submit">Save and re-check</button><span id="msg" role="status" class="note"></span></div>
</div></form>${learnedSection(learned)}`;
  return layout({ title: 'Settings', active: '/settings', status, nav, now, body, nonce, script: `${SETTINGS_JS}\n${LEARN_JS}`, theme: 'clean' });
}

// Client script: JSON posts to our own origin, then reload so the page shows what was stored.
const POST = `async function post(url, body) {
  const token = document.querySelector('meta[name="clearlist-csrf"]')?.content || '';
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-clearlist-csrf': token }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data;
}
const store = { get(k) { try { const v = JSON.parse(sessionStorage.getItem(k)); sessionStorage.removeItem(k); return v; } catch { return null; } }, set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} } };`;

// Toast that survives the reload: { msg, undo: { key, prev } | null }. Paused while hovered or
// focused. A decision's undo target is stored only after the server has recorded it.
const TOAST_JS = `const toastEl = document.getElementById('toast'), toastUndo = document.getElementById('toast-undo');
let tt = null, tLeft = 0, tStart = 0, tPaused = false, undoTarget = null, busy = false;
function arm(ms) { clearTimeout(tt); tLeft = ms; tStart = Date.now(); tt = setTimeout(() => { toastEl.hidden = true; undoTarget = null; }, ms); }
function pause() { if (tPaused || toastEl.hidden) return; tPaused = true; clearTimeout(tt); tLeft -= Date.now() - tStart; }
function resume() { if (!tPaused) return; tPaused = false; arm(Math.max(1500, tLeft)); }
toastEl.addEventListener('mouseenter', pause); toastEl.addEventListener('focusin', pause);
toastEl.addEventListener('mouseleave', resume); toastEl.addEventListener('focusout', resume);
function toast(msg, target) { document.getElementById('toast-msg').textContent = msg; undoTarget = target || null; toastUndo.hidden = !undoTarget; toastEl.hidden = false; tPaused = false; arm(6000); }
// The latest decision in this tab, for u: { key, prev } where prev is 'saved' if the job was saved before.
const today = new Date().toDateString();
function readLast() { try { const v = JSON.parse(sessionStorage.getItem('clearlist.last')); return v && v.day === today ? v : null; } catch { return null; } }
function writeLast(v) { try { if (v) sessionStorage.setItem('clearlist.last', JSON.stringify({ ...v, day: today })); else sessionStorage.removeItem('clearlist.last'); } catch {} }
// opts: { last (undefined = leave as is, null = forget), place, toast }. Nothing is remembered unless the POST succeeded.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
// Numbers tick from what this tab last showed to the new value (450 ms).
(function tick() {
  let seen = {}; try { seen = JSON.parse(sessionStorage.getItem('clearlist.counts')) || {}; } catch {}
  const now = {};
  document.querySelectorAll('[data-count]').forEach((el) => {
    const to = Number(el.textContent); const k = el.dataset.count; now[k] = to;
    const from = seen[k];
    if (calm.matches || typeof from !== 'number' || from === to) return;
    const t0 = performance.now();
    const step = (t) => { const f = Math.min(1, (t - t0) / 450); el.textContent = String(Math.round(from + (to - from) * (1 - (1 - f) ** 3))); if (f < 1) requestAnimationFrame(step); };
    el.textContent = String(from); requestAnimationFrame(step);
  });
  try { sessionStorage.setItem('clearlist.counts', JSON.stringify(now)); } catch {}
})();
// opts.wait: a leaving animation to finish before the reload; opts.undoAnim: put the card back on failure.
async function send(body, opts = {}) {
  if (busy) return; busy = true;
  try { await post('/api/action', body); }
  catch (e) { busy = false; if (opts.undoAnim) opts.undoAnim(); toast('Could not save: ' + e.message); return; }
  if (opts.wait) { try { await opts.wait; } catch {} }
  if (opts.last !== undefined) writeLast(opts.last);
  if (opts.place) store.set('clearlist.place', opts.place);
  if (opts.toast) store.set('clearlist.toast', opts.toast);
  location.reload();
}
function undo() {
  const t = undoTarget || readLast();
  if (!t) return toast('Nothing to undo');
  // Undo restores what was there before: a job that was saved goes back to Saved.
  send({ key: t.key, action: t.prev === 'saved' ? 'saved' : 'cleared' }, { last: null, place: t.place, toast: { msg: 'Undone' } });
}
toastUndo.addEventListener('click', undo);
const pending = store.get('clearlist.toast'); if (pending) toast(pending.msg, pending.undo);
const pop = document.getElementById('pop');
let popDone = null, popFrom = null;
function openPop(btn, done) {
  if (!pop || !btn) return;
  popDone = done; popFrom = btn; pop.hidden = false; document.getElementById('pop-note').value = '';
  const r = btn.getBoundingClientRect(), h = pop.offsetHeight;
  // Below the button, or above it when there is no room (the phone action bar sits at the bottom).
  const top = r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6;
  pop.style.left = Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(scrollY + 8, top + scrollY) + 'px';
  pop.querySelector('button').focus({ preventScroll: true });
}
function closePop() {
  if (!pop || pop.hidden) return;
  pop.hidden = true; popDone = null;
  if (popFrom && popFrom.isConnected) popFrom.focus({ preventScroll: true });
  popFrom = null;
}
if (pop) pop.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { const done = popDone; const note = document.getElementById('pop-note').value || null; closePop(); done(b.dataset.r, note); } });
document.addEventListener('click', (e) => { if (pop && !pop.hidden && !e.target.closest('#pop, [data-act="not_for_me"], [data-chg]')) closePop(); });
const REASONS = ${JSON.stringify(NOT_FOR_ME_REASONS)};
const REASON_NAMES = Object.fromEntries(REASONS);
// While the reason popover is open it owns the keyboard: Esc closes, 1 to 7 pick, everything else
// (j, k, a, s...) is ignored so a decision can never land on another job.
function popKeys(e) {
  if (!pop || pop.hidden) return false;
  if (e.key === 'Escape') { e.preventDefault(); closePop(); }
  else if (/^[1-7]$/.test(e.key) && !e.target.closest('input')) {
    e.preventDefault();
    const done = popDone, note = document.getElementById('pop-note').value || null;
    closePop(); done(REASONS[Number(e.key) - 1][0], note);
  }
  return true;
}`;

const TODAY_JS = `const list = document.getElementById('list');
const rows = [...document.querySelectorAll('.row')], jobs = [...document.querySelectorAll('section.job')];
const unders = [document.querySelector('.under.u1'), document.querySelector('.under.u2')];
let sel = 0;
// The two cards beneath the top one show what is next.
function peeks() { unders.forEach((u, k) => { if (!u) return; const j = jobs[sel + k + 1]; u.hidden = !j; if (j) u.querySelector('.peek span').textContent = 'Next · ' + j.dataset.peek; }); }
function ends() { document.querySelectorAll('[data-nav]').forEach((b) => b.setAttribute('aria-disabled', String(b.dataset.nav === '-1' ? sel === 0 : sel === rows.length - 1))); }
function select(i, { focus = true } = {}) {
  if (!rows.length || busy) return;
  const was = sel;
  sel = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach((r, j) => r.setAttribute('aria-selected', String(j === sel)));
  jobs.forEach((s, j) => { s.hidden = j !== sel; s.classList.remove('first'); });
  ends(); peeks(); phonebar();
  if (sel !== was && !calm.matches) {
    const dir = sel > was ? 1 : -1;
    jobs[sel].animate([{ opacity: 0, transform: 'translateX(' + (dir * 24) + 'px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: EASE });
    rows[sel].animate([{ transform: 'scale(.7)' }, { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 200, easing: EASE });
  }
  if (focus) rows[sel].focus({ preventScroll: true });
}
const job = () => jobs[sel];
// The phone decision bar follows the selected job (Save or Unsave, and its posting link).
function phonebar() {
  const bar = document.querySelector('.phonebar'); const s = job(); if (!bar || !s) return;
  const saved = !!s.querySelector('[data-act="cleared"]'); const sv = bar.querySelector('[data-save]');
  sv.dataset.act = saved ? 'cleared' : 'saved'; sv.textContent = saved ? 'Unsave' : 'Save';
  bar.querySelector('[data-open]').href = s.querySelector('h2.title a').href;
}
const STAMP = { ap: ['Applied', 'rotate(-8deg)'], no: ['Passed', 'rotate(6deg)'], sv: ['Saved', 'rotate(-4deg)'] };
// The stamp slams onto the card (scale 1.6 to 1, 140 ms).
function stamp(s, kind) {
  const st = s.querySelector('.stamp'); st.getAnimations().forEach((a) => a.cancel());
  st.className = 'stamp ' + kind; st.textContent = STAMP[kind][0]; st.style.opacity = '';
  if (calm.matches) { st.style.opacity = '1'; return Promise.resolve(); }
  return st.animate([{ opacity: 0, transform: STAMP[kind][1] + ' scale(1.6)' }, { opacity: 1, transform: STAMP[kind][1] + ' scale(1)' }], { duration: 140, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }).finished;
}
function decide(action, reason, note, s = job()) {
  if (busy || !s) return;
  const key = s.dataset.key, wasSaved = !!s.querySelector('[data-act="cleared"]');
  const title = s.querySelector('h2.title a').textContent;
  const msg = action === 'applied' ? 'Stamped applied' : action === 'saved' ? 'Saved for later' : action === 'cleared' ? 'Removed from saved' : 'Passed · ' + REASON_NAMES[reason];
  // What Undo puts back: unsaving is undone by saving again; anything else by restoring the saved state (or none).
  const place = { sel: jobs.indexOf(s), y: scrollY };
  const last = { key, place, prev: action === 'cleared' ? 'saved' : action === 'saved' ? null : wasSaved ? 'saved' : null };
  const kind = { applied: 'ap', not_for_me: 'no', saved: 'sv', cleared: 'sv' }[action];
  let cancelled = false, fly = null, wait = null;
  if (calm.matches) stamp(s, kind);
  else {
    // Stamp, the card dips and holds, then it flies: Applied right, Pass left, Save up behind the deck.
    const dir = { applied: [1, 0], not_for_me: [-1, 0], saved: [0, -1], cleared: [0, -1] }[action];
    const from = s.style.transform || 'none';
    s.animate([{ transform: from }, { transform: from + ' translateY(3px)', offset: 0.5 }, { transform: from }], { duration: 240, easing: 'ease-out' });
    wait = (async () => {
      // (a failed save cancels the stamp, which rejects here; that is expected)
      await stamp(s, kind);
      await new Promise((r) => setTimeout(r, 100));
      if (cancelled) return;
      fly = s.animate([{ transform: from, opacity: 1 }, { transform: 'translate(' + (dir[0] * 120) + '%,' + (dir[1] * 60) + 'px) rotate(' + (dir[0] * 9) + 'deg)', opacity: 0 }], { duration: 260, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
      await fly.finished;
    })().catch(() => {});
    store.set('clearlist.enter', 1);
  }
  const undoAnim = () => {
    cancelled = true; if (fly) fly.cancel();
    const st = s.querySelector('.stamp'); st.getAnimations().forEach((a) => a.cancel()); st.style.opacity = '';
    s.style.transform = '';
    try { sessionStorage.removeItem('clearlist.enter'); } catch {}
  };
  send({ key, action, reason: reason || null, note: note || null }, { last, place, wait, undoAnim, toast: { msg: msg + ' · ' + title, undo: last } });
}
function askWhy(s) { if (s) openPop(s.querySelector('[data-act="not_for_me"]'), (r, n) => decide('not_for_me', r, n, s)); }
if (list) list.addEventListener('click', (e) => { const r = e.target.closest('.row'); if (r) select(Number(r.dataset.i), { focus: false }); });
document.addEventListener('click', (e) => {
  const nb = e.target.closest('[data-nav]');
  if (nb) { const d = nb.dataset.nav; select(sel + Number(d), { focus: false }); job().querySelector('[data-nav="' + d + '"]').focus({ preventScroll: true }); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const s = b.closest('section.job') || job();
  if (b.dataset.act === 'not_for_me') askWhy(s); else decide(b.dataset.act, null, null, s);
});
// Drag or flick the card: right past 110 px (or fast) stamps Applied, left asks why you pass.
let drag = null;
function springBack(s) {
  const from = s.style.transform; s.style.transform = ''; s.classList.remove('dragging'); document.body.classList.remove('dragging');
  const st = s.querySelector('.stamp'); st.style.opacity = '';
  if (!calm.matches && from) return s.animate([{ transform: from }, { transform: 'none' }], { duration: 200, easing: EASE }).finished.catch(() => {});
  return Promise.resolve();
}
document.addEventListener('pointerdown', (e) => {
  const s = e.target.closest('section.job');
  drag = null;
  // Text (evidence, requirements, watch-outs, the kicker and facts) stays selectable: drag from the rest of the card.
  if (!s || s.hidden || busy || e.button !== 0 || e.target.closest('a, button, input, summary, details, .pop, li, .ev, .warnline, .kicker, .facts, .chip')) return;
  drag = { s, x: e.clientX, y: e.clientY, id: e.pointerId, dx: 0, on: false, trail: [] };
});
addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy)) return;
    drag.on = true; drag.s.classList.add('dragging'); document.body.classList.add('dragging');
    try { getSelection().removeAllRanges(); drag.s.setPointerCapture(e.pointerId); } catch {}
  }
  drag.dx = dx;
  const t = performance.now(); drag.trail.push([t, dx]); while (drag.trail.length > 2 && t - drag.trail[0][0] > 80) drag.trail.shift();
  drag.s.style.transform = 'translateX(' + dx + 'px) rotate(' + Math.max(-12, Math.min(12, dx / 20)) + 'deg)';
  const st = drag.s.querySelector('.stamp'); const k = dx > 0 ? 'ap' : 'no';
  st.className = 'stamp ' + k; st.textContent = STAMP[k][0]; st.style.opacity = String(Math.min(1, Math.abs(dx) / 110));
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (!d.on) return;
  d.s.classList.remove('dragging');
  document.body.classList.remove('dragging');
  // Flick speed over the last 80 ms; a flick still has to travel 40 px, so a nudge never decides.
  const [t0, x0] = d.trail[0] || [performance.now(), 0];
  const v = Math.abs(d.dx - x0) / Math.max(16, performance.now() - t0);
  if (e.type === 'pointerup' && (Math.abs(d.dx) > 110 || (v > 0.5 && Math.abs(d.dx) > 40))) {
    if (d.dx > 0) decide('applied', null, null, d.s);
    else springBack(d.s).then(() => askWhy(d.s));
  } else springBack(d.s);
}
addEventListener('pointerup', endDrag); addEventListener('pointercancel', endDrag); addEventListener('lostpointercapture', endDrag);
const keys = document.getElementById('keys');
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || keys.open) return;
  if (popKeys(e)) return;
  if (e.target.closest('input, textarea')) return;
  const onPage = e.target === document.body || e.target.closest('.row, section.job');
  if (e.key === '?') { e.preventDefault(); keys.showModal(); }
  else if (e.key === 'u') undo();
  else if (!jobs.length) return;
  else if (e.key === 'j' || (onPage && (e.key === 'ArrowRight' || e.key === 'ArrowDown'))) { e.preventDefault(); select(sel + 1); }
  else if (e.key === 'k' || (onPage && (e.key === 'ArrowLeft' || e.key === 'ArrowUp'))) { e.preventDefault(); select(sel - 1); }
  else if (onPage && e.key === 'Home') { e.preventDefault(); select(0); }
  else if (onPage && e.key === 'End') { e.preventDefault(); select(rows.length - 1); }
  else if (e.key === 'a') decide('applied');
  else if (e.key === 's') decide(job().querySelector('[data-act="cleared"]') ? 'cleared' : 'saved');
  else if (e.key === 'n') askWhy(job());
  else if (e.key === 'o' && onPage) { const a = job().querySelector('h2.title a'); if (a.getAttribute('href') !== '#') window.open(a.href, '_blank', 'noopener'); }
});
ends(); peeks(); phonebar();
const place = store.get('clearlist.place');
if (place && rows.length) { select(Math.min(place.sel, rows.length - 1), { focus: false }); scrollTo(0, place.y); }
// After a decision the next card rises off the deck.
const enter = store.get('clearlist.enter');
if (enter && jobs[sel] && !calm.matches) jobs[sel].animate([{ opacity: 0, transform: 'translateY(26px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });`;

const FILTERED_JS = `function openTarget() { const d = location.hash && document.getElementById(location.hash.slice(1)); if (d && d.tagName === 'DETAILS') { d.open = true; d.querySelector('summary').focus({ preventScroll: true }); } }
addEventListener('hashchange', openTarget); openTarget();`;

const DONE_JS = `document.addEventListener('click', (e) => {
  const u = e.target.closest('[data-undo]');
  if (u) {
    // Undoing here also retires it as the target of u on Today, so it cannot be undone twice.
    const k = u.dataset.undo, l = readLast();
    return send({ key: k, action: 'cleared' }, { last: l && l.key === k ? null : undefined, toast: { msg: u.textContent === 'Unsave' ? 'Removed from saved' : 'Back on Today' } });
  }
  const c = e.target.closest('[data-chg]');
  if (c) openPop(c, (r, n) => send({ key: c.dataset.chg, action: 'not_for_me', reason: r, note: n }, { toast: { msg: 'Reason changed to ' + REASON_NAMES[r] } }));
});
document.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey) popKeys(e); });`;

const SETTINGS_JS = `const f = document.getElementById('settings'), msg = document.getElementById('msg');
const range = document.getElementById('showAt-range');
range.addEventListener('input', () => { f.elements.showAt.value = range.value; });
f.elements.showAt.addEventListener('input', () => { range.value = f.elements.showAt.value; });
f.addEventListener('click', (e) => {
  const b = e.target.closest('[data-step]'); if (!b) return;
  const n = f.elements['yearsAbove.max'];
  n.value = Math.max(0, Math.min(40, (Number(n.value) || 0) + Number(b.dataset.step)));
});
f.addEventListener('submit', async (e) => {
  e.preventDefault();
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
    ai: {
      provider: f.elements['ai.provider'].value,
      model: f.elements['ai.model'].value.trim() || null,
      baseUrl: f.elements['ai.baseUrl'].value.trim() || null,
    },
  };
  msg.className = 'note'; msg.textContent = 'Saving...';
  try {
    const r = await post('/api/settings', body);
    msg.className = r.warning ? 'err' : 'ok';
    msg.textContent = r.warning || ('Saved. ' + r.shown + ' job' + (r.shown === 1 ? '' : 's') + ' shown now.' + (levels.length ? '' : ' Seniority is off because no level is ticked.'));
  }
  catch (err) { msg.className = 'err'; msg.textContent = err.message; }
});`;

// Learned filters: the buttons on Today's "Clearlist noticed" card, its Undo, and Settings' switches.
export const LEARN_JS = `document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-learn]'); if (!b) return;
  const action = b.dataset.learn, trait = b.dataset.trait;
  const group = [...(b.closest('.lnc, .lacts, .lnundo') || b.parentElement).querySelectorAll('button')];
  group.forEach((x) => { x.disabled = true; });
  let r;
  try { r = await post('/api/learned', { trait, action }); }
  catch (err) { toast('Not saved: ' + err.message); group.forEach((x) => { x.disabled = false; }); return; }
  const said = { lower: 'Showing fewer of these now.', hide: 'Hiding these from Today now.', dismiss: 'Got it: Clearlist keeps showing these.', undismiss: 'Clearlist may ask about these again.', off: 'Switched off.', on: 'Switched on.', undo: 'Undone.' };
  store.set('clearlist.toast', { msg: r && r.warning ? r.warning : (said[action] || 'Saved.') });
  location.reload();
});`;

export { layout as pageLayout, band, places, plural, daysAgo, shorten, scoreOf, ruler, LOC_SHORT, SVG, REASON_LABEL };
