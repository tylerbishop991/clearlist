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

const TOKENS_LIGHT = '--bg:#f4f3ef; --surface:#ffffff; --surface-2:#fbfaf8; --raised:#ffffff; --ink:#16171a; --ink-2:#3b3c40; --muted:#5b5a55; --line:#e5e2db; --chip:#f0eee9; --accent:#2a46bd; --accent-2:#5b3fd0; --on-accent:#ffffff; --accent-soft:#e9edfc; --good:#177a4c; --good-soft:#e2f4ea; --warn:#8f5600; --warn-soft:#fcf0d9; --bad:#b0352f; --bad-soft:#fbe9e7; --shadow:0 1px 2px rgba(20,20,15,.05); --shadow-sm:0 1px 2px rgba(20,20,15,.05); --shadow-md:0 6px 18px -8px rgba(20,20,15,.18); --shadow-lg:0 18px 48px -24px rgba(20,20,15,.28); --pop:0 12px 32px rgba(20,20,15,.16); --glow:radial-gradient(1100px 420px at 12% -10%, rgba(51,84,209,.10), transparent 70%); --mono-bg:15%; --mono-fg:78%; --mono-ink:#000; --glow-panel:radial-gradient(520px 200px at 0% 0%, rgba(51,84,209,.08), transparent 70%);';
const TOKENS_DARK = '--bg:#0d0e10; --surface:#15171a; --surface-2:#191b1f; --raised:#1d2024; --ink:#f1f0ec; --ink-2:#d3d2cd; --muted:#9a9ba1; --line:#272a2f; --chip:#22252a; --accent:#7c9dff; --accent-2:#a27cff; --on-accent:#0b0d14; --accent-soft:#1c2541; --good:#4fd39a; --good-soft:#12301f; --warn:#f0b35a; --warn-soft:#352711; --bad:#f2766d; --bad-soft:#3d1c1a; --shadow:none; --shadow-sm:0 1px 0 rgba(255,255,255,.02); --shadow-md:0 10px 24px -12px rgba(0,0,0,.7); --shadow-lg:0 24px 60px -28px rgba(0,0,0,.9); --pop:0 12px 32px rgba(0,0,0,.6); --glow:radial-gradient(1100px 460px at 12% -12%, rgba(124,157,255,.16), transparent 70%); --mono-bg:32%; --mono-fg:45%; --mono-ink:#fff; --glow-panel:radial-gradient(560px 220px at 0% 0%, rgba(124,157,255,.12), transparent 70%); color-scheme:dark;';

const CSS = `
:root { ${TOKENS_LIGHT} --font:"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,Roboto,sans-serif; --display:"Segoe UI Variable Display","Segoe UI",system-ui,-apple-system,Roboto,sans-serif; }
@media (prefers-color-scheme: dark) { :root { ${TOKENS_DARK} } }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.45 var(--font); }
a { color:var(--accent); }
:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.wrap { max-width:1280px; margin:0 auto; padding:0 16px; }
.num { font-variant-numeric:tabular-nums; }
.label { font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); }
.note { font-size:13px; color:var(--muted); }
.vh { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
header.top { position:sticky; top:0; z-index:5; background:var(--surface); border-bottom:1px solid var(--line); }
header.top .wrap { min-height:56px; display:flex; align-items:center; gap:24px; }
.brand { display:flex; align-items:center; gap:8px; font-size:17px; font-weight:700; letter-spacing:-.01em; white-space:nowrap; color:var(--ink); text-decoration:none; flex:none; }
.brand .wm { color:var(--accent); }
nav { display:flex; gap:4px; overflow-x:auto; scrollbar-width:none; }
nav a { display:flex; align-items:center; gap:6px; padding:6px 10px; border-radius:8px; color:var(--muted); text-decoration:none; font-size:14px; white-space:nowrap; }
nav a:hover { color:var(--ink); }
nav a.on { background:var(--accent-soft); color:var(--ink); font-weight:600; }
nav .pill { font-size:12px; border-radius:999px; padding:0 7px; background:var(--bg); border:1px solid var(--line); color:var(--muted); font-weight:400; }
.fresh { margin-left:auto; display:flex; align-items:center; gap:6px; font-size:13px; color:var(--muted); white-space:nowrap; }
.fresh i { width:8px; height:8px; border-radius:50%; background:var(--good); display:inline-block; }
.fresh.stale i { background:var(--warn); }
.banner { background:var(--warn-soft); border-left:3px solid var(--warn); padding:10px 14px; border-radius:0 10px 10px 0; margin:16px 0 0; font-size:14px; display:flex; gap:10px; }
.banner svg { flex:none; color:var(--warn); margin-top:2px; } .banner p { margin:0; }
main { padding:20px 0 96px; }
.head h1 { font-size:28px; line-height:1.25; margin:0; }
.head p { margin:4px 0 20px; color:var(--muted); } .head p b { color:var(--ink); }
.today { display:grid; grid-template-columns:minmax(340px,420px) 1fr; gap:24px; align-items:start; }
.col { min-width:0; display:flex; flex-direction:column; gap:8px; }
.list, .list > [role=group] { display:flex; flex-direction:column; gap:4px; min-width:0; }
.row { display:grid; grid-template-columns:32px 1fr auto; gap:10px; align-items:center; padding:8px 12px; border-radius:10px; background:var(--surface); border:1px solid var(--line); cursor:pointer; text-align:left; font:inherit; color:inherit; width:100%; transition:background .12s ease-out, border-color .12s ease-out; }
.row:hover { border-color:var(--muted); }
.row[aria-selected="true"] { background:var(--accent-soft); border-color:var(--accent); box-shadow:inset 3px 0 0 var(--accent); }
.row > div { min-width:0; }
.row .t { font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.row .f { font-size:13px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.row .pay { color:var(--ink); font-weight:600; } .row .pay.none { color:var(--muted); font-weight:400; }
.dot { margin:0 5px; }
.glyph { color:var(--muted); display:flex; } .glyph.warn { color:var(--warn); } .glyph.saved { color:var(--accent); }
.sub { margin:14px 0 2px; }
.hints { font-size:12px; color:var(--muted); margin:4px 2px 0; }
.caught { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:16px 18px; }
.caught h2 { margin:0 0 4px; font-size:17px; } .caught p { margin:0 0 10px; color:var(--muted); font-size:14px; }
.caught a { margin-right:16px; font-size:14px; }
.ring circle { fill:none; stroke-width:3.5; }
.ring .track { stroke:var(--line); } .ring.limited .track { stroke-dasharray:2 3; }
.ring .val { stroke-linecap:round; transform:rotate(-90deg); transform-origin:50% 50%; }
.ring text { font-size:11px; font-weight:700; fill:var(--ink); font-family:var(--font); }
.ring.strong .val { stroke:var(--good); } .ring.good .val { stroke:var(--accent); } .ring.fair .val { stroke:var(--muted); }
.detail { position:sticky; top:72px; max-height:calc(100vh - 88px); overflow:auto; background:var(--surface); border:1px solid var(--line); border-radius:14px; box-shadow:var(--shadow); min-width:0; }
.dh { padding:20px 24px 12px; display:grid; grid-template-columns:1fr 56px; gap:16px; }
.dh h2 { font-size:22px; line-height:1.25; margin:0; font-weight:650; }
.dh h2 a { color:var(--ink); text-decoration:none; } .dh h2 a:hover { text-decoration:underline; }
.dh .c { color:var(--muted); margin-top:4px; }
.band { font-size:12px; font-weight:600; text-align:center; color:var(--muted); margin-top:2px; }
.facts { display:grid; grid-template-columns:repeat(5, minmax(0,1fr)); gap:1px; background:var(--line); border-block:1px solid var(--line); margin:0; }
.facts div { background:var(--surface); padding:10px 12px; min-width:0; }
.facts dt { font-size:12px; color:var(--muted); } .facts dd { margin:0; font-weight:600; font-size:14px; overflow-wrap:anywhere; }
.facts dd.none { color:var(--muted); font-weight:400; }
.actions { position:sticky; top:0; z-index:1; display:flex; gap:8px; flex-wrap:wrap; padding:12px 24px; background:var(--surface); border-bottom:1px solid var(--line); }
.b { font:inherit; font-size:14px; border-radius:10px; padding:8px 14px; min-height:40px; border:1px solid var(--line); background:var(--surface); color:var(--ink); cursor:pointer; display:inline-flex; align-items:center; gap:8px; text-decoration:none; }
.b:hover { border-color:var(--muted); }
.b.primary { background:var(--accent); border-color:var(--accent); color:var(--surface); }
.b.applied { border-color:var(--good); color:var(--good); }
.b.nfm { border-color:transparent; color:var(--muted); } .b.nfm:hover { background:var(--bg); color:var(--ink); border-color:var(--line); }
.b.sm { min-height:32px; padding:4px 10px; font-size:13px; }
.b.back { display:none; }
.b:disabled { opacity:.6; cursor:default; }
kbd { font:11px var(--font); color:inherit; border:1px solid currentColor; border-radius:5px; padding:0 4px; }
.sec { padding:16px 24px; border-bottom:1px solid var(--line); } .sec:last-child { border-bottom:0; }
.sec .label { margin-bottom:8px; }
.ev { padding:3px 0; }
.ev summary, .ev .line { display:flex; gap:8px; align-items:baseline; list-style:none; }
.ev summary { cursor:pointer; } .ev summary::-webkit-details-marker { display:none; }
.ev svg { flex:none; color:var(--good); transform:translateY(2px); }
.ev b { font-weight:600; font-size:14px; white-space:nowrap; }
.ev span { color:var(--muted); font-size:14px; }
.ev .orig { font-size:13px; color:var(--muted); margin:4px 0 4px 24px; padding-left:10px; border-left:2px solid var(--line); }
.warnline { display:flex; gap:8px; color:var(--warn); font-size:14px; padding:3px 0; } .warnline svg { flex:none; margin-top:3px; }
ul.asks { margin:0; padding-left:18px; font-size:14px; } ul.asks li { margin:3px 0; }
.chips { display:flex; flex-wrap:wrap; gap:6px; }
.chip { font-size:12.5px; border-radius:6px; padding:2px 8px; background:var(--bg); border:1px solid var(--line); }
.chip.have { background:var(--good-soft); border-color:transparent; color:var(--good); font-weight:600; }
.pop { position:absolute; z-index:6; background:var(--raised); border:1px solid var(--line); border-radius:12px; box-shadow:var(--pop); padding:12px; width:310px; max-width:calc(100vw - 16px); }
.pop p { margin:0 0 8px; font-size:13px; color:var(--muted); }
.pop .chips button { font:inherit; font-size:13px; border:1px solid var(--line); background:var(--surface); color:var(--ink); border-radius:999px; padding:5px 10px; cursor:pointer; }
.pop .chips button:hover { border-color:var(--accent); background:var(--accent-soft); }
.pop input { width:100%; margin-top:10px; font:inherit; font-size:13px; padding:6px 8px; border:1px solid var(--line); border-radius:8px; background:var(--surface); color:var(--ink); }
.toast { position:fixed; left:50%; bottom:20px; transform:translateX(-50%); background:var(--ink); color:var(--bg); padding:10px 14px; border-radius:10px; box-shadow:var(--pop); display:flex; gap:14px; align-items:center; font-size:14px; z-index:9; white-space:nowrap; max-width:calc(100vw - 32px); }
.toast span { overflow:hidden; text-overflow:ellipsis; }
.toast button { font:inherit; font-weight:700; color:var(--bg); background:none; border:0; cursor:pointer; text-decoration:underline; padding:0; }
.toast[hidden] { display:none; }
dialog.keys { border:1px solid var(--line); border-radius:14px; background:var(--raised); color:var(--ink); box-shadow:var(--pop); padding:16px 18px; width:min(380px, calc(100vw - 32px)); }
dialog.keys::backdrop { background:rgba(0,0,0,.3); }
dialog.keys h2 { margin:0; font-size:16px; }
dialog.keys dl { display:grid; grid-template-columns:auto 1fr; gap:6px 14px; margin:10px 0 14px; font-size:14px; } dialog.keys dt { text-align:right; } dialog.keys dd { margin:0; }
.page-h h1 { font-size:28px; margin:0; } .page-h p { color:var(--muted); margin:4px 0 16px; }
.narrow { max-width:820px; }
.done-row { display:grid; grid-template-columns:auto 1fr auto auto; gap:12px; align-items:center; background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:10px 14px; margin:6px 0; }
.done-row .t { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .done-row .t a { color:var(--ink); font-weight:600; text-decoration:none; } .done-row .t a:hover { text-decoration:underline; }
.done-row .when { color:var(--muted); font-size:13px; }
.status { font-size:12px; font-weight:600; border-radius:999px; padding:2px 10px; white-space:nowrap; border:1px solid transparent; }
.status.ap { background:var(--good-soft); color:var(--good); } .status.no { background:var(--bg); border-color:var(--line); color:var(--muted); } .status.sv { background:var(--accent-soft); color:var(--accent); }
button.status { font:inherit; font-size:12px; font-weight:600; cursor:pointer; } button.status:hover { border-color:var(--muted); color:var(--ink); }
details.group { background:var(--surface); border:1px solid var(--line); border-radius:14px; margin:8px 0; }
details.group > summary { padding:12px 16px; cursor:pointer; display:flex; gap:10px; align-items:center; font-weight:600; }
details.group > summary .pill { font-size:12px; border-radius:999px; padding:0 8px; background:var(--bg); border:1px solid var(--line); color:var(--muted); }
details.group > summary a { margin-left:auto; font-weight:400; font-size:13px; }
.hrow { display:grid; grid-template-columns:1fr minmax(0,44%); gap:16px; padding:8px 16px; border-top:1px solid var(--line); font-size:14px; }
.hrow .t { min-width:0; } .hrow .t a { color:var(--ink); text-decoration:none; } .hrow .t a:hover { text-decoration:underline; } .hrow .t div { color:var(--muted); font-size:13px; }
.reason { font-size:12.5px; background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:2px 8px; align-self:start; justify-self:start; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.more { padding:8px 16px 12px; border-top:1px solid var(--line); }
.empty { color:var(--muted); padding:16px 0; }
.card { background:var(--surface); border:1px solid var(--line); border-radius:14px; margin:12px 0; }
.card > .label { padding:14px 18px 0; display:block; }
.rule { display:grid; grid-template-columns:1fr auto; gap:6px 16px; padding:14px 18px; border-top:1px solid var(--line); align-items:start; }
.card > .label + .rule { border-top:0; }
.rule .n { font-weight:600; } .rule .d { color:var(--muted); font-size:13px; } .rule .hides { font-size:12.5px; color:var(--muted); margin-top:2px; }
.rule .extra { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.switch { appearance:none; width:44px; height:24px; border-radius:999px; background:var(--line); position:relative; cursor:pointer; transition:background .12s; margin:0; }
.switch::after { content:""; position:absolute; top:3px; left:3px; width:18px; height:18px; border-radius:50%; background:var(--surface); box-shadow:0 1px 2px rgba(0,0,0,.3); transition:transform .12s; }
.switch:checked { background:var(--accent); } .switch:checked::after { transform:translateX(20px); }
.tog { position:relative; }
.tog input { position:absolute; opacity:0; inset:0; margin:0; cursor:pointer; }
.tog span { display:inline-block; font-size:13px; border:1px solid var(--line); background:var(--surface); color:var(--muted); border-radius:999px; padding:4px 12px; }
.tog input:checked + span { background:var(--accent-soft); color:var(--ink); border-color:var(--accent); font-weight:600; }
.tog input:focus-visible + span { outline:2px solid var(--accent); outline-offset:2px; }
.stepper { display:inline-flex; align-items:center; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
.stepper button { width:32px; height:32px; border:0; background:var(--bg); color:var(--ink); font:inherit; font-size:16px; cursor:pointer; }
.stepper input { width:44px; border:0; text-align:center; font:inherit; font-weight:600; background:var(--surface); color:var(--ink); -moz-appearance:textfield; }
.stepper input::-webkit-outer-spin-button, .stepper input::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }
.range { display:flex; gap:12px; align-items:center; padding:0 18px 16px; } .range input[type=range] { flex:1; accent-color:var(--accent); }
.showat { width:56px; font:inherit; font-weight:600; text-align:center; border:1px solid var(--line); border-radius:8px; padding:4px; background:var(--surface); color:var(--ink); }
.savebar { display:flex; gap:12px; align-items:center; margin-top:12px; flex-wrap:wrap; }
.err { color:var(--bad); } .ok { color:var(--good); }
p.err { background:var(--bad-soft); padding:10px 14px; border-radius:10px; }
/* ---- Visual layer: hierarchy, identity and depth (docs/DESIGN.md "Look") ---- */
body { font:15px/1.5 var(--font); background:var(--bg) var(--glow) no-repeat; background-size:100% 520px; }
h1, h2, h3, .brand, .stat b, .score b { font-family:var(--display); }
header.top { background:color-mix(in oklab, var(--surface) 82%, transparent); backdrop-filter:saturate(1.4) blur(12px); }
header.top .wrap { min-height:60px; }
.brand { font-size:18px; gap:10px; }
.brand .logo { width:30px; height:30px; border-radius:9px; display:grid; place-items:center; background:var(--accent); color:var(--on-accent); box-shadow:0 4px 14px -4px var(--accent); }
.brand .logo svg path { stroke:currentColor; }
nav { background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:3px; gap:2px; }
nav a { border-radius:9px; padding:6px 12px; font-weight:500; }
nav a.on { background:var(--surface); box-shadow:var(--shadow-sm); color:var(--ink); }
nav a.on .pill { background:var(--accent); border-color:var(--accent); color:var(--on-accent); }
main { padding-top:28px; }
.hero { display:flex; justify-content:space-between; align-items:flex-end; gap:24px; flex-wrap:wrap; margin-bottom:22px; }
.hero h1 { font-size:34px; line-height:1.1; letter-spacing:-.025em; margin:0; font-weight:700; }
.hero .date { color:var(--muted); margin:6px 0 0; font-size:14px; }
.hero .date a { color:var(--muted); text-decoration:underline; text-decoration-color:var(--line); text-underline-offset:3px; }
.hero .date a:hover { color:var(--ink); }
.stats { display:flex; gap:10px; flex-wrap:wrap; }
.stat { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:10px 16px 11px; min-width:118px; box-shadow:var(--shadow-sm); }
.stat b { display:block; font-size:26px; line-height:1.1; letter-spacing:-.02em; font-variant-numeric:tabular-nums; }
.stat span { font-size:12.5px; color:var(--muted); }
.stat.lead { background:linear-gradient(140deg, var(--accent), var(--accent-2)); border-color:transparent; color:var(--on-accent); box-shadow:0 10px 24px -12px var(--accent); }
.stat.lead span { color:color-mix(in oklab, var(--on-accent) 80%, transparent); }
.stat.good b { color:var(--good); }
.list, .list > [role=group] { gap:8px; }
.row { grid-template-columns:40px 1fr auto; gap:12px; padding:12px 14px; border-radius:14px; box-shadow:var(--shadow-sm); transition:background .15s ease-out, border-color .15s ease-out, box-shadow .15s ease-out, transform .15s ease-out; }
.row:hover { border-color:color-mix(in oklab, var(--accent) 40%, var(--line)); transform:translateY(-1px); box-shadow:var(--shadow-md); }
.row[aria-selected="true"] { background:var(--surface); border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in oklab, var(--accent) 22%, transparent), var(--shadow-md); }
.row .t { font-size:15px; letter-spacing:-.005em; }
.row .co { font-size:13px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:1px; }
.row .f { display:flex; flex-wrap:wrap; gap:6px; margin-top:7px; }
.tag { display:inline-flex; align-items:center; gap:4px; font-size:12px; font-weight:500; line-height:1; padding:4px 8px; border-radius:7px; background:var(--chip); color:var(--ink-2); white-space:nowrap; }
.tag.pay { background:var(--good-soft); color:var(--good); font-weight:650; }
.tag.nopay { color:var(--muted); background:transparent; border:1px dashed var(--line); }
.tag.warn { background:var(--warn-soft); color:var(--warn); }
.tag.saved { background:var(--accent-soft); color:var(--accent); }
.tag svg { width:12px; height:12px; }
.score { display:flex; flex-direction:column; align-items:center; justify-content:center; min-width:46px; height:46px; border-radius:12px; font-variant-numeric:tabular-nums; }
.score b { font-size:17px; line-height:1; font-weight:700; letter-spacing:-.02em; }
.score i { font-style:normal; font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:.05em; margin-top:3px; }
.score.strong { background:var(--good-soft); color:var(--good); }
.score.good { background:var(--accent-soft); color:var(--accent); }
.score.fair { background:var(--chip); color:var(--muted); }
.mono { width:40px; height:40px; border-radius:11px; display:grid; place-items:center; font:700 14px/1 var(--display); letter-spacing:.01em; background:linear-gradient(145deg, var(--hue), color-mix(in oklab, var(--hue) 80%, #000)); color:#fff; text-shadow:0 1px 1px rgba(0,0,0,.18); box-shadow:inset 0 0 0 1px rgba(255,255,255,.12), 0 4px 10px -6px var(--hue); }
.mono.sm { width:28px; height:28px; border-radius:8px; font-size:11px; flex:none; }
.done-row .t { display:flex; align-items:center; gap:10px; }
.done-row .t a { overflow:hidden; text-overflow:ellipsis; }
.mono.lg { width:60px; height:60px; border-radius:16px; font-size:21px; }
.h0 { --hue:#3253c4; } .h1 { --hue:#0e7650; } .h2 { --hue:#b14d14; } .h3 { --hue:#7a3fc0; } .h4 { --hue:#b52e4f; } .h5 { --hue:#0b6a8c; } .h6 { --hue:#4a43c0; } .h7 { --hue:#8c5a0c; }
.detail { border-radius:20px; box-shadow:var(--shadow-lg); top:80px; max-height:calc(100vh - 96px); }
.dh { padding:24px 26px 18px; grid-template-columns:auto 1fr auto; gap:18px; align-items:center; background:var(--glow-panel) no-repeat; border-radius:20px 20px 0 0; }
.dh h2 { font-size:25px; letter-spacing:-.02em; line-height:1.2; }
.dh .c { margin-top:5px; font-size:14px; }
.dial { text-align:center; }
.dial .band { margin-top:4px; font-size:12px; }
.dial .band.strong { color:var(--good); } .dial .band.good { color:var(--accent); }
.meta { display:flex; flex-wrap:wrap; gap:8px; padding:0 26px 18px; }
.meta .tag { font-size:13px; padding:7px 11px; border-radius:9px; }
.meta .tag b { font-weight:650; }
.meta .tag .k { color:var(--muted); font-weight:500; }
.actions { padding:14px 26px; gap:10px; border-top:1px solid var(--line); background:color-mix(in oklab, var(--surface) 92%, transparent); backdrop-filter:blur(8px); }
.b { border-radius:11px; font-weight:550; padding:9px 16px; min-height:42px; transition:background .12s, border-color .12s, transform .12s; }
.b:active { transform:translateY(1px); }
.b.primary { background:linear-gradient(180deg, color-mix(in oklab, var(--accent) 92%, #fff), var(--accent)); color:var(--on-accent); box-shadow:0 6px 16px -8px var(--accent); }
.b.applied { background:var(--good-soft); border-color:transparent; color:var(--good); }
.b.applied:hover { border-color:var(--good); }
.panes { padding:6px 20px 22px; display:grid; gap:12px; }
.sec { padding:16px 18px; border:1px solid var(--line); border-radius:14px; background:var(--surface-2); }
.sec:last-child { border-bottom:1px solid var(--line); }
.sec .label { display:flex; align-items:center; gap:8px; margin-bottom:10px; color:var(--ink-2); letter-spacing:.05em; }
.sec .label i { width:22px; height:22px; border-radius:7px; display:grid; place-items:center; font-style:normal; }
.sec.why { background:color-mix(in oklab, var(--good) 7%, var(--surface)); border-color:color-mix(in oklab, var(--good) 22%, var(--line)); }
.sec.why .label i { background:var(--good-soft); color:var(--good); }
.sec.watch { background:color-mix(in oklab, var(--warn) 7%, var(--surface)); border-color:color-mix(in oklab, var(--warn) 25%, var(--line)); }
.sec.watch .label i { background:var(--warn-soft); color:var(--warn); }
.sec.asks .label i, .sec.skills .label i { background:var(--chip); color:var(--muted); }
.ev { padding:5px 0; }
.ev b { font-size:14.5px; } .ev span { font-size:14px; }
.warnline { font-size:14.5px; color:var(--ink); } .warnline svg { color:var(--warn); }
ul.asks { font-size:14.5px; } ul.asks li { margin:5px 0; } ul.asks li::marker { color:var(--muted); }
.chip { font-size:13px; padding:4px 10px; border-radius:8px; background:var(--chip); border-color:transparent; }
.hints { margin-top:8px; }
.ev summary { padding:2px 0; }
.hrow .t a, details.group > summary a, .done-row .t a { display:inline-block; padding:3px 0; }
.range input[type=range] { height:24px; }
.caught { border-radius:18px; padding:22px; background:linear-gradient(140deg, var(--good-soft), var(--surface)); }
.caught h2 { font-size:20px; }
.page-h h1 { font-size:34px; letter-spacing:-.025em; }
.done-row, details.group, .card { border-radius:14px; box-shadow:var(--shadow-sm); }
.toast { border-radius:12px; padding:8px 8px 8px 16px; bottom:104px; }
.toast button { min-height:32px; padding:4px 10px; border-radius:8px; }
/* ---- Layout v2: app shell, focus card, board (docs/DESIGN.md "Layout v2") ---- */
.shell { display:grid; grid-template-columns:248px minmax(0,1fr); min-height:100vh; }
.side { position:sticky; top:0; height:100vh; display:flex; flex-direction:column; gap:20px; padding:22px 16px 18px; border-right:1px solid var(--line); background:color-mix(in oklab, var(--surface) 72%, transparent); backdrop-filter:saturate(1.3) blur(12px); z-index:5; }
.side .brand { padding:2px 8px; }
.side nav { flex-direction:column; background:none; border:0; padding:0; gap:2px; overflow:visible; }
.side nav a { padding:9px 10px; border-radius:10px; font-size:14.5px; gap:10px; min-height:40px; }
.side nav a.on { background:var(--surface); box-shadow:var(--shadow-sm), inset 0 0 0 1px var(--line); }
.side nav a .pill { margin-left:auto; }
.runcard { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:14px; box-shadow:var(--shadow-sm); }
.runcard dl { display:grid; grid-template-columns:1fr 1fr; gap:12px 8px; margin:10px 0 0; }
.runcard dt { font-size:12px; color:var(--muted); } .runcard dd { margin:0; font:700 20px/1.15 var(--display); letter-spacing:-.01em; }
.side-foot { margin-top:auto; display:flex; flex-direction:column; gap:12px; }
.side-foot .fresh { margin:0; }
.keyline { font-size:12.5px; color:var(--muted); line-height:2; margin:0; }
.content { min-width:0; padding:0 36px; }
.content main { max-width:1120px; margin:0 auto; padding:30px 0 96px; }
.content > .banner { max-width:1120px; margin:20px auto 0; }
.todayhead { display:flex; justify-content:space-between; align-items:flex-end; gap:24px; flex-wrap:wrap; margin-bottom:20px; }
.todayhead h1 { font-size:34px; line-height:1.1; letter-spacing:-.025em; margin:0; font-weight:700; }
.todayhead .date { color:var(--muted); margin:6px 0 0; font-size:14px; }
.todayhead .date a { color:var(--muted); text-decoration:underline; text-decoration-color:var(--line); text-underline-offset:3px; }
.progress { min-width:300px; }
.progress .pl { display:flex; justify-content:space-between; gap:12px; font-size:13px; color:var(--muted); margin-bottom:7px; }
.progress .pl b { color:var(--ink); }
svg.bar { display:block; width:100%; height:8px; }
svg.bar .trk { fill:var(--chip); } svg.bar .fil { fill:var(--good); }
.today { display:flex; flex-direction:column; gap:14px; align-items:stretch; }
.queue-wrap { min-width:0; }
.qhead { margin:0 2px 8px; }
.queue, .queue > [role=group] { display:flex; flex-direction:row; gap:8px; }
.queue > [role=group] { flex:none; }
.queue { overflow-x:auto; padding:3px 3px 10px; scroll-snap-type:x proximity; scrollbar-width:thin; }
.queue .label.sub { align-self:center; margin:0 4px 0 12px; flex:none; white-space:nowrap; }
.row { flex:none; width:244px; grid-template-columns:28px minmax(0,1fr) auto; gap:10px; padding:10px 12px; border-radius:12px; scroll-snap-align:start; }
.row:hover { transform:none; }
.row .qt { display:flex; flex-direction:column; min-width:0; }
.row .t { font-size:13.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.row .co { font-size:12px; margin:0; }
.qs { font:700 14px/1 var(--display); padding:7px 7px; border-radius:8px; min-width:34px; text-align:center; }
.qs.strong { background:var(--good-soft); color:var(--good); } .qs.good { background:var(--accent-soft); color:var(--accent); } .qs.fair { background:var(--chip); color:var(--muted); }
.focus { min-width:0; }
section.job { background:var(--surface); border:1px solid var(--line); border-radius:22px; box-shadow:var(--shadow-lg); }
section.job .dh { border-radius:22px 22px 0 0; padding:26px 26px 18px; }
section.job .meta { padding:0 26px 20px; }
.grid2 { display:grid; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:14px; padding:0 22px; align-items:start; }
.grid2 .stack { display:grid; gap:14px; }
.actions.dock { position:sticky; bottom:16px; top:auto; z-index:3; margin:18px 14px 14px; display:flex; align-items:center; gap:10px; padding:10px; border:1px solid var(--line); border-radius:16px; background:color-mix(in oklab, var(--raised) 92%, transparent); backdrop-filter:blur(10px); box-shadow:var(--shadow-md); flex-wrap:nowrap; }
.dock .spacer { flex:1; }
.dock .navb { width:42px; justify-content:center; padding:0; font-size:17px; }
.dock .navb[aria-disabled="true"] { opacity:.45; cursor:default; }
.caught { margin-bottom:14px; }
.page-h { margin-bottom:18px; }
.board { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px; align-items:start; }
.lane { background:var(--surface-2); border:1px solid var(--line); border-radius:18px; padding:12px; min-width:0; }
.lane-h { display:flex; align-items:center; gap:8px; font-size:15px; margin:4px 6px 4px; font-weight:650; }
.lane-h .dotc { width:10px; height:10px; border-radius:50%; flex:none; }
.lane-h.ap .dotc { background:var(--good); } .lane-h.no .dotc { background:var(--muted); } .lane-h.sv .dotc { background:var(--accent); }
.lane-h .pill { margin-left:auto; font-size:12px; border-radius:999px; padding:0 8px; background:var(--bg); border:1px solid var(--line); color:var(--muted); font-weight:500; }
.lane .empty { padding:10px 6px 6px; font-size:13.5px; margin:0; }
.ditem { background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:12px; margin-top:8px; box-shadow:var(--shadow-sm); display:grid; grid-template-columns:28px minmax(0,1fr); gap:10px; }
.ditem .dbody { min-width:0; }
.ditem .t a { font-weight:600; color:var(--ink); text-decoration:none; display:inline-block; padding:2px 0; } .ditem .t a:hover { text-decoration:underline; }
.ditem .co { font-size:12.5px; color:var(--muted); }
.ditem .row2 { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-top:8px; }
.ditem .when { font-size:12.5px; color:var(--muted); margin-left:auto; }
.split { display:grid; grid-template-columns:290px minmax(0,1fr); gap:20px; align-items:start; }
.reasons { position:sticky; top:20px; margin:0; padding:14px 10px; }
.reasons .label { padding:0 8px 6px; display:block; }
.rbar { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px 8px; padding:8px; border-radius:10px; color:var(--ink); text-decoration:none; font-size:14px; }
.rbar:hover { background:var(--chip); }
.rbar svg.bar { grid-column:1 / -1; height:6px; } .rbar svg.bar .fil { fill:var(--accent); }
.groups details.group:first-child { margin-top:0; }
.settings-grid { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); gap:16px; align-items:start; }
.settings-grid .card { margin:0; }
.settings-side { display:grid; gap:16px; }
.howto p { margin:8px 18px 16px; font-size:14px; color:var(--ink-2); line-height:1.55; }
.settings-side .savebar { margin:0; }
/* ---- Motion (docs/DESIGN.md "Motion"): timings measured on Linear, Raycast, Superhuman and
   Levels.fyi. Hover 120-200 ms; movement 160-320 ms on a strong ease-out; entrances under 560 ms;
   the progress bar and count tick take 450-500 ms. Everything is off under prefers-reduced-motion. ---- */
:root { --ease-out:cubic-bezier(0.23, 1, 0.32, 1); --ease:cubic-bezier(0.25, 0.46, 0.45, 0.94); interpolate-size:allow-keywords; }
.b { transition:transform .16s var(--ease-out), background-color .16s var(--ease), border-color .16s var(--ease), box-shadow .2s var(--ease), color .16s var(--ease), filter .16s var(--ease); }
.b:active { transform:scale(.96); transition-duration:.08s; }
.b.primary:hover { filter:brightness(1.07) saturate(1.06); }
.row { transition:transform .18s var(--ease-out), border-color .16s var(--ease), box-shadow .2s var(--ease), background-color .16s var(--ease); }
.row:active { transform:scale(.98); }
@media (hover:hover) {
  .b:not(:disabled):not([aria-disabled="true"]):hover { transform:translateY(-1px); box-shadow:var(--shadow-md); }
  .b:not(:disabled):not([aria-disabled="true"]):hover:active { transform:scale(.96); transition-duration:.08s; }
  .row:hover { transform:translateY(-2px); }
  .row:hover:active { transform:scale(.98); transition-duration:.08s; }
  .ditem, .rbar { transition:transform .18s var(--ease-out), box-shadow .2s var(--ease), background-color .16s var(--ease); }
  .ditem:hover { transform:translateY(-2px); box-shadow:var(--shadow-md); }
}
.side nav a, .tag, .chip, .switch, .switch::after, .tog span { transition:background-color .16s var(--ease), color .16s var(--ease), border-color .16s var(--ease), transform .18s var(--ease-out); }
.queue { scroll-behavior:smooth; }
svg.bar .fil { transform-box:fill-box; transform-origin:left center; }
details.group > summary { transition:background-color .16s var(--ease); border-radius:14px; }
details.group > summary:hover { background:var(--chip); }
@keyframes rise { from { opacity:0; transform:translateY(10px); } }
@keyframes pop { from { opacity:0; transform:scale(.96); } }
@keyframes toastIn { from { opacity:0; transform:translate(-50%, 14px); } to { opacity:1; transform:translate(-50%, 0); } }
@keyframes draw { from { stroke-dasharray:0 100; } }
@media (prefers-reduced-motion: no-preference) {
  .todayhead, .page-h, .runcard { animation:rise .32s var(--ease-out) both; }
  .queue .row { animation:rise .3s var(--ease-out) both; }
  .queue .row:nth-child(2) { animation-delay:30ms; } .queue .row:nth-child(3) { animation-delay:60ms; } .queue .row:nth-child(4) { animation-delay:90ms; }
  .queue .row:nth-child(5) { animation-delay:120ms; } .queue .row:nth-child(n+6) { animation-delay:150ms; }
  .focus, .board .lane, .reasons, .groups, .settings-grid > * { animation:rise .34s var(--ease-out) 80ms both; }
  .board .lane:nth-child(2), .settings-grid > :nth-child(2) { animation-delay:130ms; } .board .lane:nth-child(3) { animation-delay:180ms; }
  section.job .dial .ring .val { animation:draw .4s var(--ease-out) both; }
  .pop:not([hidden]) { animation:pop .14s var(--ease-out); transform-origin:top left; }
  dialog.keys[open] { animation:pop .16s var(--ease-out); }
  .toast:not([hidden]) { animation:toastIn .22s var(--ease-out); }
  .caught { animation:pop .3s var(--ease-out) both; }
  details.group[open] > .hrow, details.group[open] > .more { animation:rise .24s var(--ease-out) both; }
}
@media (max-width:959px) {
  .shell { grid-template-columns:1fr; }
  .side { height:auto; flex-direction:row; flex-wrap:wrap; align-items:center; gap:4px 12px; padding:8px 16px 4px; border-right:0; border-bottom:1px solid var(--line); background:color-mix(in oklab, var(--surface) 88%, transparent); }
  .side nav { order:3; width:100%; flex-direction:row; overflow-x:auto; margin:0 -8px; scrollbar-width:none; }
  .side nav a { min-height:44px; padding:6px 10px; font-size:14px; gap:6px; }
  .side nav a svg { display:none; }
  .runcard, .keyline { display:none; }
  .side-foot { margin:0 0 0 auto; }
  .content { padding:0 16px; }
  .content main { padding:20px 0 120px; }
  .b, .b.sm { min-height:44px; } .stepper button { width:44px; height:44px; }
  .toast button { min-height:44px; }
  .actions.dock { position:fixed; left:0; right:0; bottom:0; margin:0; border-radius:0; border-width:1px 0 0; padding:10px 12px; z-index:4; }
  .dock .b { min-height:44px; flex:1 1 auto; justify-content:center; padding:8px 10px; white-space:nowrap; gap:6px; }
  .dock kbd, .dock .wide, .dock .spacer, .dock .navb { display:none; }
  .grid2 { grid-template-columns:1fr; padding:0 14px; }
  section.job { margin-bottom:8px; }
  .row { width:214px; min-height:52px; }
  .pop .chips button, button.status { min-height:44px; padding:6px 12px; }
  .toast { bottom:84px; }
  .board, .split, .settings-grid { grid-template-columns:1fr; }
  .reasons { position:static; }
  .progress { min-width:0; width:100%; }
}
@media (max-width:560px) {
  section.job .dh { padding:16px; grid-template-columns:1fr auto; } .dh .mono.lg { display:none; } section.job .meta { padding:0 16px 14px; }
  .todayhead h1, .page-h h1 { font-size:30px; }
  .side-foot .fresh span { display:none; }
  .hrow { grid-template-columns:1fr; gap:6px; }
  .ev summary, .ev .line { flex-wrap:wrap; row-gap:0; } .ev summary span, .ev .line span { flex-basis:100%; padding-left:24px; }
}
@media (max-width:389px) { .side nav a { padding:6px 7px; font-size:13px; } .side nav .pill { padding:0 5px; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration:.01ms !important; animation-duration:.01ms !important; animation-delay:0s !important; } .queue { scroll-behavior:auto; } }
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

const ICON = {
  today: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="3.5" width="13" height="12" rx="2.5"/><path d="M2.5 7.5h13M6 2v3M12 2v3"/></svg>',
  done: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="9" r="6.5"/><path d="M6 9.2l2 2 4-4.2"/></svg>',
  filtered: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h13l-5 6v5l-3-1.5V9.5z"/></svg>',
  settings: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 5h7M13 5h2M3 13h2M8 13h7"/><circle cx="11.5" cy="5" r="1.5"/><circle cx="6.5" cy="13" r="1.5"/></svg>',
};

// App shell: a sidebar (brand, views, today's run, keys) beside the page. On a phone the sidebar
// becomes a sticky top bar with the views in a row.
function layout({ title, active, status, nav, now, body, nonce, script = '' }) {
  const links = [['/', 'Today', nav?.today, ICON.today], ['/done', 'Done', nav?.done, ICON.done], ['/filtered', 'Filtered out', nav?.hidden, ICON.filtered], ['/settings', 'Settings', null, ICON.settings]]
    .map(([href, label, n, icon]) => `<a href="${href}"${active === href ? ' class="on" aria-current="page"' : ''}>${icon}<span>${label}</span>${n != null ? `<span class="pill num">${n}</span>` : ''}</a>`).join('');
  const banner = status.problems.length
    ? `<div class="banner" role="alert">${SVG.alert}<div>${status.problems.map((p) => `<p>${esc(p)}</p>`).join('')}</div></div>` : '';
  const last = status.lastMatchAt || status.lastRunAt;
  const fresh = last ? `<div class="fresh${status.problems.length ? ' stale' : ''}" title="${esc(status.update?.current || '')}"><i></i><span>Updated ${esc(when(last, now))}</span></div>` : '<div class="fresh stale"><i></i><span>No run yet</span></div>';
  const run = nav && nav.total != null ? `<div class="runcard"><span class="label">Today's run</span><dl>
<div><dt>Checked</dt><dd class="num" data-count="total">${nav.total}</dd></div><div><dt>Worth a look</dt><dd class="num" data-count="today">${nav.today}</dd></div>
<div><dt>Filtered out</dt><dd class="num" data-count="hidden">${nav.hidden}</dd></div><div><dt>Decided</dt><dd class="num" data-count="decided">${nav.decided}</dd></div></dl></div>` : '';
  const keyline = active === '/' ? '<p class="keyline"><kbd>j</kbd>/<kbd>k</kbd> move · <kbd>a</kbd> applied · <kbd>s</kbd> save · <kbd>n</kbd> not for me · <kbd>u</kbd> undo · <kbd>?</kbd> all keys</p>' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Clearlist</title><style nonce="${nonce}">${CSS}</style></head><body>
<div class="shell">
<header class="side"><a class="brand" href="/" aria-label="Clearlist"><span class="logo">${SVG.logo}</span><span>clear<span class="wm">list</span></span></a>
<nav aria-label="Views">${links}</nav>${run}<div class="side-foot">${keyline}${fresh}</div></header>
<div class="content">${banner}<main>${body}</main></div>
</div>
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
const mono = (company, size = '') => { const m = monogram(company); return `<span class="mono h${m.hue}${size === true ? ' lg' : size ? ` ${size}` : ''}" aria-hidden="true">${esc(m.letters)}</span>`; };
// "Up next" chip in the queue strip: avatar, title, company and score.
function row(r, i, sel) {
  const n = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
  const [cls, word] = band(n);
  const label = `Match ${n} of 100, ${word}${r.confidence === 'limited' ? ', limited details' : ''}`;
  return `<button type="button" class="row" role="option" id="row-${i}" aria-selected="${i === sel}" aria-controls="job-${i}" data-i="${i}">${mono(r.company, 'sm')}<span class="qt"><span class="t">${esc(r.title)}</span><span class="co">${esc(r.company)}</span></span><span class="qs ${cls} num" role="img" aria-label="${label}">${n}</span></button>`;
}

// The focus card: one job, with everything needed to decide, and the decision dock.
function detail(r, i, sel, now) {
  const s = r.summary;
  const url = esc(safeUrl(r.url));
  const age = daysAgo(r.posted_at || r.first_seen_at, now);
  const saved = r.action?.action === 'saved';
  const fact = (k, v, cls = '') => `<span class="tag${v && cls ? ` ${cls}` : ''}"><span class="k">${k}</span> <b>${v ? esc(v) : 'not listed'}</b></span>`;
  const evs = r.shown_because.map(evidence);
  // A skill is marked as yours when "why it's a match" names it (the evidence came from your profile).
  const why = r.shown_because.join(' ').toLowerCase();
  const hasSkill = (k) => k.toLowerCase().split('/').some((part) => part.length > 1 && why.includes(part.trim()));
  const warns = [...r.watch_out, ...s.flags, ...(r.reposts ? [`Reposted ${r.reposts}x in 90 days (closed and posted again)`] : [])];
  const whyBox = evs.length ? `<div class="sec why"><div class="label"><i>${SVG.check}</i>Why it's a match</div>${evs.map((e) => (e.label
    ? `<details class="ev"><summary>${SVG.check}<b>${esc(e.label)}</b><span>${esc(e.ev)}</span></summary><div class="orig">Posting asks: ${esc(shorten(e.ask, 300))}</div></details>`
    : `<div class="ev"><div class="line">${SVG.check}<span>${esc(shorten(e.ev))}</span></div></div>`)).join('')}</div>` : '';
  const watchBox = warns.length ? `<div class="sec watch"><div class="label"><i>!</i>Watch out</div>${warns.map((w) => `<div class="warnline">${SVG.dot}<span>${esc(shorten(w))}</span></div>`).join('')}</div>` : '';
  const asksBox = s.mustHave.length ? `<div class="sec asks"><div class="label"><i>≡</i>They ask for</div><ul class="asks">${s.mustHave.slice(0, 6).map((m) => `<li>${esc(shorten(m))}</li>`).join('')}</ul></div>` : '';
  const skillsBox = s.skills.length ? `<div class="sec skills"><div class="label"><i>#</i>Skills</div><div class="chips">${s.skills.map((k) => { const h = hasSkill(k); return `<span class="chip${h ? ' have' : ''}">${h ? '✓ ' : ''}${esc(k)}</span>`; }).join('')}</div></div>` : '';
  return `<section class="job" id="job-${i}" data-i="${i}" data-key="${esc(r.dedupe_key)}" aria-label="${esc(r.title)}"${i === sel ? '' : ' hidden'}>
<div class="dh">${mono(r.company, true)}<div><h2><a href="${url}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></h2><div class="c" title="${esc(r.location || '')}">${esc(r.company)} · ${esc(places(r.location))}</div></div>
<div class="dial">${ring(r.score, r.confidence === 'limited', 64)}<div class="band ${band(r.score)[0]}">${r.confidence === 'limited' ? 'Limited details' : `${band(r.score)[1]} match`}</div></div></div>
<div class="meta">${fact('Pay', s.pay, 'pay')}${fact('Setup', s.setup)}${fact('Experience', s.years ? `${s.years}+ yrs` : null)}${fact('Degree', s.degree)}${fact('Posted', age === null ? null : age === 0 ? 'Today' : `${plural(age, 'day')} ago`)}</div>
<div class="grid2"><div class="stack">${whyBox}${skillsBox}</div><div class="stack">${watchBox}${asksBox}</div></div>
<div class="actions dock"><button type="button" class="b navb" data-nav="-1" aria-label="Previous job" title="Previous job (k)">←</button><button type="button" class="b navb" data-nav="1" aria-label="Next job" title="Next job (j)">→</button><span class="spacer"></span>
<button type="button" class="b nfm" data-act="not_for_me">Not for me <kbd>n</kbd></button>${saved ? '<button type="button" class="b" data-act="cleared" title="Remove from saved">Unsave <kbd>s</kbd></button>' : '<button type="button" class="b" data-act="saved">Save <kbd>s</kbd></button>'}<button type="button" class="b applied" data-act="applied">Applied <kbd>a</kbd></button><a class="b primary" href="${url}" target="_blank" rel="noopener noreferrer"><span>Open<span class="wide"> posting</span></span>${SVG.open}</a></div>
</section>`;
}

const REASON_POP = `<div class="pop" id="pop" role="dialog" aria-label="Why not?" hidden><p>Why not? Pick one (or press 1 to 7).</p><div class="chips">${NOT_FOR_ME_REASONS.map(([v, l], i) => `<button type="button" data-r="${v}">${i + 1} · ${l}</button>`).join('')}</div><input id="pop-note" maxlength="500" placeholder="Note (optional), then pick a reason" aria-label="Note (optional)"></div>`;

const KEYS = `<dialog class="keys" id="keys" aria-labelledby="keys-h"><h2 id="keys-h">Keyboard shortcuts</h2><dl>
<dt><kbd>j</kbd> <kbd>k</kbd></dt><dd>Next / previous job (or <kbd>→</kbd> <kbd>←</kbd>)</dd><dt><kbd>o</kbd></dt><dd>Open the posting</dd>
<dt><kbd>a</kbd></dt><dd>Applied</dd><dt><kbd>s</kbd></dt><dd>Save / unsave</dd><dt><kbd>n</kbd></dt><dd>Not for me, then <kbd>1</kbd>–<kbd>7</kbd> for the reason</dd>
<dt><kbd>u</kbd></dt><dd>Undo the last decision</dd><dt><kbd>Esc</kbd></dt><dd>Close</dd><dt><kbd>?</kbd></dt><dd>This list</dd></dl>
<form method="dialog"><button class="b">Close</button></form></dialog>`;

const bar = (part, whole, cls = 'fil') => { const w = whole ? Math.max(0, Math.min(100, (100 * part) / whole)) : 0; return `<svg class="bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="trk" width="100" height="8" rx="4"/>${w ? `<rect class="${cls}" width="${w.toFixed(2)}" height="8" rx="4"/>` : ''}</svg>`; };

// Today: a progress line, the "up next" strip, and one job at a time in a focus card.
export function renderToday({ status, shown, done, counts, now, nonce, nav }) {
  const open = shown.filter((r) => r.action?.action !== 'saved');
  const saved = shown.filter((r) => r.action?.action === 'saved');
  const ordered = [...open, ...saved];
  const sel = 0;
  const count = (a) => done.filter((r) => r.action.action === a).length;
  const lead = counts
    ? `<span class="num">${counts.total}</span> checked · <a href="/filtered"><span class="num">${counts.hidden}</span> filtered out</a>${saved.length ? ` · <span class="num">${saved.length}</span> saved` : ''}`
    : 'No results yet. The daily run fills this page each morning.';
  const day = new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const total = open.length + done.length;
  const strong = open.filter((r) => r.score >= 80).length;
  const progress = counts && total ? `<div class="progress">
<div class="pl"><span><b class="num">${open.length}</b> left to review${strong ? ` · <b class="num">${strong}</b> strong` : ''}</span><span class="num" id="prog-l">${done.length} of ${total} decided</span></div><div role="progressbar" aria-labelledby="prog-l" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done.length}">${bar(done.length, total)}</div></div>` : '';
  const caught = counts && !open.length ? `<div class="caught"><h2>All caught up for today</h2>
<p><span class="num">${done.length}</span> decided today · <span class="num">${count('applied')}</span> applied · <span class="num">${saved.length}</span> saved · <span class="num">${count('not_for_me')}</span> not for me</p>
<a href="/done">See what you decided</a><a href="/filtered">Look through filtered out</a></div>` : '';
  const chips = (open.length ? `<div role="group" aria-label="To review">${open.map((r, i) => row(r, i, sel)).join('')}</div>` : '')
    + (saved.length ? `<div role="group" aria-labelledby="saved-l"><div class="label sub" id="saved-l">Saved</div>${saved.map((r, j) => row(r, open.length + j, sel)).join('')}</div>` : '');
  const body = `<div class="todayhead"><div><h1>Today</h1><p class="date">${esc(day)} · ${lead}</p></div>${progress}</div>
${caught}
${ordered.length ? `<div class="today" id="today">
<div class="queue-wrap"><div class="qhead"><span class="label">Up next</span></div><div class="list queue" role="listbox" aria-orientation="horizontal" aria-label="Jobs worth a look" id="list">${chips}</div></div>
<div class="focus" role="region" aria-label="Selected job">${ordered.map((r, i) => detail(r, i, sel, now)).join('')}</div>
</div>` : ''}
${REASON_POP}${KEYS}`;
  return layout({ title: 'Today', active: '/', status, nav, now, body, nonce, script: TODAY_JS });
}

// Done: a board with a lane per decision.
export function renderDone({ status, done, saved, decidedEarlier, now, nonce, nav }) {
  const sorted = [...done].sort((a, b) => b.action.id - a.action.id);
  const item = (r, pill, action) => `<div class="ditem">${mono(r.company, 'sm')}<div class="dbody"><div class="t"><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a></div><div class="co">${esc(r.company)}</div>
<div class="row2">${pill}<span class="when num">${r.action && r.action.action !== 'saved' ? esc(when(r.action.at, now)) : 'On Today'}</span>${action}</div></div></div>`;
  const undo = (r, label = 'Undo') => `<button type="button" class="b sm" data-undo="${esc(r.dedupe_key)}">${label}</button>`;
  const applied = sorted.filter((r) => r.action.action === 'applied').map((r) => item(r, '<span class="status ap">Applied</span>', undo(r)));
  const nfm = sorted.filter((r) => r.action.action === 'not_for_me').map((r) => item(r, `<button type="button" class="status no" data-chg="${esc(r.dedupe_key)}" title="Change the reason">Not for me${r.action.reason ? ` · ${esc(REASON_LABEL[r.action.reason] || r.action.reason)}` : ''} ▾</button>`, undo(r)));
  const keep = saved.map((r) => item(r, '<span class="status sv">Saved</span>', undo(r, 'Unsave')));
  const lane = (cls, title, items, empty) => `<section class="lane" aria-label="${title}"><h2 class="lane-h ${cls}"><span class="dotc" aria-hidden="true"></span>${title}<span class="pill num">${items.length}</span></h2>${items.join('') || `<p class="empty">${empty}</p>`}</section>`;
  const body = `<div class="page-h"><h1>Done</h1><p>What you applied to and passed on today, and the jobs you saved. Undo puts a job back on Today; click a "Not for me" reason to change it.</p></div>
${applied.length || nfm.length || keep.length ? `<div class="board">${lane('ap', 'Applied', applied, 'No applications yet today.')}${lane('no', 'Not for me', nfm, 'Nothing passed on yet.')}${lane('sv', 'Saved', keep, 'Nothing saved.')}</div>` : '<p class="empty">Nothing decided yet today.</p>'}
${decidedEarlier ? `<p class="note">${decidedEarlier} you decided on before today ${decidedEarlier === 1 ? 'is' : 'are'} not listed.</p>` : ''}${REASON_POP}`;
  return layout({ title: 'Done', active: '/done', status, nav, now, body, nonce, script: DONE_JS });
}

// Stored reasons carry location class ids ("location: Toronto (non_us)"); show them in words.
const LOC_WORDS = { non_us: 'outside the US', unknown: 'place unclear', remote_other: 'remote, not US', us_other: 'elsewhere in the US', texas: 'Texas, outside DFW', dfw: 'DFW', remote_us: 'remote, US' };
export function reasonText(s) {
  return String(s || '').replace(/^location:\s*/i, '').replace(/\((non_us|unknown|remote_other|us_other|texas|dfw|remote_us)\)/g, (_, id) => `(${LOC_WORDS[id]})`);
}

// Filtered out: a "why hidden" overview beside the groups.
export function renderFiltered({ status, groups, total, now, nonce, nav }) {
  const ruleOf = (g) => (g.id?.startsWith('rule:') ? `#rule-${esc(encodeURIComponent(g.id.slice(5)))}` : '');
  const gid = (g) => `g-${esc(String(g.id || 'other').replace(/[^\w-]+/g, '-'))}`;
  const overview = groups.length ? `<aside class="card reasons" aria-label="Why jobs were hidden"><span class="label">Why jobs were hidden</span>${groups.map((g) => `<a class="rbar" href="#${gid(g)}"><span>${esc(g.label)}</span><span class="num">${g.rows.length}</span>${bar(g.rows.length, total)}</a>`).join('')}</aside>` : '';
  const body = `<div class="page-h"><h1>Filtered out</h1><p>${plural(total, 'job')} hidden today, each with the reason. Biggest groups first. If a group looks wrong, change it in Settings.</p></div>
${groups.length ? `<div class="split">${overview}<div class="groups">${groups.map((g) => `<details class="group" id="${gid(g)}"><summary>${esc(g.label)} <span class="pill num">${g.rows.length}</span>${ruleOf(g) ? `<a href="/settings${ruleOf(g)}">Change this rule →</a>` : ''}</summary>${g.rows.slice(0, 200).map((r) => `<div class="hrow"><div class="t"><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><div>${esc(r.company)}${r.location ? ` · ${esc(places(r.location))}` : ''}</div></div><span class="reason" title="${esc(reasonText(r.reasons[0]))}">${esc(reasonText(r.reasons[0]))}</span></div>`).join('')}${g.rows.length > 200 ? `<p class="note more">and ${g.rows.length - 200} more</p>` : ''}</details>`).join('')}</div></div>` : '<p class="empty">Nothing was filtered out.</p>'}`;
  return layout({ title: 'Filtered out', active: '/filtered', status, nav, now, body, nonce, script: FILTERED_JS });
}

const RULES = [
  ['seniority', 'Seniority', 'Titles above your level.'],
  ['yearsAbove', 'Years of experience', 'Postings that require more years than you set.'],
  ['secondLanguage', 'A second language', 'Roles that require speaking another language.'],
  ['chipHardware', 'Chip or hardware engineering', 'RTL, FPGA, ASIC and similar design work.'],
  ['mainframe', 'Mainframe', 'COBOL, JCL and z/OS roles.'],
];

// Settings: filters on the left; the show line and how it works on the right.
export function renderSettings({ status, rules, showAt, levels, nonce, profileProblem, hiddenBy = {}, now, nav }) {
  const extra = {
    seniority: `<div class="extra" role="group" aria-label="Levels to hide">${levels.map((l) => `<label class="tog"><input type="checkbox" name="seniority.level" value="${l}"${rules.seniority.levels.includes(l) ? ' checked' : ''}><span>${l[0].toUpperCase()}${l.slice(1)}</span></label>`).join('')}</div>`,
    yearsAbove: `<div class="extra"><span class="note" id="yrs-l">Hide when more than</span><span class="stepper"><button type="button" data-step="-1" aria-label="Fewer years">−</button><input type="number" name="yearsAbove.max" min="0" max="40" value="${esc(rules.yearsAbove.max)}" aria-labelledby="yrs-l yrs-r" class="num"><button type="button" data-step="1" aria-label="More years">+</button></span><span class="note" id="yrs-r">years are required</span></div>`,
  };
  const rule = ([id, name, desc]) => `<div class="rule" id="rule-${id}"><div><div class="n" id="rn-${id}">${esc(name)}</div><div class="d">${esc(desc)}</div><div class="hides">${hiddenBy[id] != null ? `Hides ${hiddenBy[id]} today` : 'Hides 0 today'}</div></div><input type="checkbox" class="switch" role="switch" name="${id}.enabled" aria-labelledby="rn-${id}"${rules[id].enabled ? ' checked' : ''}>${extra[id] || ''}</div>`;
  const body = `<div class="page-h"><h1>Settings</h1><p>Filters hide a job before it is scored, and every hidden job shows which filter hid it. Saving re-checks today's jobs straight away.</p></div>
${profileProblem ? `<p class="err">${esc(profileProblem)}</p>` : ''}
<form class="settings" id="settings"><div class="settings-grid">
<div class="card"><span class="label">Hide before scoring</span>${RULES.map(rule).join('')}</div>
<div class="settings-side">
<div class="card"><span class="label">Show line</span><div class="rule"><div><div class="n" id="sa-l">Show jobs scoring at least</div><div class="d">Lower it to see more jobs; raise it to see fewer.</div></div><input type="number" class="showat num" name="showAt" min="0" max="100" value="${esc(showAt)}" aria-labelledby="sa-l"></div>
<div class="range"><span class="note num">0</span><input type="range" id="showAt-range" min="0" max="100" value="${esc(showAt)}" aria-labelledby="sa-l"><span class="note num">100</span></div></div>
<div class="card howto"><span class="label">How it works</span><p>Each morning Clearlist checks the jobs it found against these filters first. A job a filter hides goes to Filtered out with that filter's name; the rest are scored against your profile, and those at or above the show line appear on Today.</p></div>
<div class="savebar"><button class="b primary" type="submit">Save and re-check</button><span id="msg" role="status" class="note"></span></div>
</div></div></form>`;
  return layout({ title: 'Settings', active: '/settings', status, nav, now, body, nonce, script: SETTINGS_JS });
}

// Client script: JSON posts to our own origin, then reload so the page shows what was stored.
const POST = `async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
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
const narrow = matchMedia('(max-width: 959px)');
let sel = 0;
// One job at a time: the strip marks it, the focus card shows it.
function select(i, { focus = true, toCard = false } = {}) {
  if (!rows.length) return;
  const was = sel;
  sel = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach((r, j) => r.setAttribute('aria-selected', String(j === sel)));
  jobs.forEach((s, j) => { s.hidden = j !== sel; });
  ends();
  if (sel !== was && !calm.matches) {
    const dir = sel > was ? 1 : -1;
    jobs[sel].animate([{ opacity: 0, transform: 'translateX(' + (dir * 28) + 'px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE });
    rows[sel].animate([{ transform: 'scale(.96)' }, { transform: 'scale(1.02)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 220, easing: EASE });
  }
  rows[sel].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (focus) rows[sel].focus({ preventScroll: true });
  // On a phone the card sits under the strip: bring its top into view, below the top bar.
  if (toCard && narrow.matches) scrollTo(0, jobs[sel].getBoundingClientRect().top + scrollY - document.querySelector('.side').offsetHeight - 8);
}
const job = () => jobs[sel];
function ends() { document.querySelectorAll('[data-nav]').forEach((b) => b.setAttribute('aria-disabled', String(b.dataset.nav === '-1' ? sel === 0 : sel === rows.length - 1))); }
ends();
function decide(action, reason, note, s = job()) {
  if (busy || !s) return;
  const key = s.dataset.key, wasSaved = !!s.querySelector('[data-act="cleared"]');
  const title = s.querySelector('.dh h2 a').textContent;
  const msg = action === 'applied' ? 'Marked applied' : action === 'saved' ? 'Saved for later' : action === 'cleared' ? 'Removed from saved' : 'Not for me · ' + REASON_NAMES[reason];
  // What Undo puts back: unsaving is undone by saving again; anything else by restoring the saved state (or none).
  const place = { sel: jobs.indexOf(s), y: scrollY };
  const last = { key, place, prev: action === 'cleared' ? 'saved' : action === 'saved' ? null : wasSaved ? 'saved' : null };
  // The card leaves the way the decision points: Applied to the right, Not for me to the left, Save up.
  const out = { applied: [36, 0], not_for_me: [-36, 0], saved: [0, -18], cleared: [0, 18] }[action] || [0, 0];
  let anim = null;
  if (!calm.matches) {
    anim = s.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translate(' + out[0] + 'px,' + out[1] + 'px) scale(.98)' }], { duration: 220, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });
    store.set('clearlist.enter', out[0] ? 1 : 0);
  }
  send({ key, action, reason: reason || null, note: note || null }, { last, place, wait: anim && anim.finished, undoAnim: () => { if (anim) anim.cancel(); try { sessionStorage.removeItem('clearlist.enter'); } catch {} }, toast: { msg: msg + ' · ' + title, undo: last } });
}
function askWhy(s) { if (s) openPop(s.querySelector('[data-act="not_for_me"]'), (r, n) => decide('not_for_me', r, n, s)); }
if (list) list.addEventListener('click', (e) => { const r = e.target.closest('.row'); if (r) select(Number(r.dataset.i), { toCard: true }); });
document.addEventListener('click', (e) => {
  const nb = e.target.closest('[data-nav]');
  if (nb) { const d = nb.dataset.nav; select(sel + Number(d), { focus: false }); job().querySelector('[data-nav="' + d + '"]').focus({ preventScroll: true }); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const s = b.closest('section.job');
  if (b.dataset.act === 'not_for_me') askWhy(s); else decide(b.dataset.act, null, null, s);
});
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
  else if (e.key === 'o' && onPage) { const a = job().querySelector('.dh h2 a'); if (a.getAttribute('href') !== '#') window.open(a.href, '_blank', 'noopener'); }
});
const place = store.get('clearlist.place');
if (place && rows.length) { select(Math.min(place.sel, rows.length - 1), { focus: false }); scrollTo(0, place.y); }
// After a decision the next job arrives from the right; the progress bar grows from where it was.
const enter = store.get('clearlist.enter');
if (enter && jobs[sel] && !calm.matches) jobs[sel].animate([{ opacity: 0, transform: 'translateX(32px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE });
const fil = document.querySelector('.progress svg.bar .fil');
let prog = null; try { prog = JSON.parse(sessionStorage.getItem('clearlist.prog')); } catch {}
const pw = fil ? Number(fil.getAttribute('width')) : 0;
if (fil && !calm.matches) fil.animate([{ transform: 'scaleX(' + (prog && pw ? Math.min(1, prog / pw) : 0) + ')' }, { transform: 'scaleX(1)' }], { duration: 500, easing: EASE });
try { sessionStorage.setItem('clearlist.prog', JSON.stringify(pw)); } catch {}`;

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
  };
  msg.className = 'note'; msg.textContent = 'Saving...';
  try {
    const r = await post('/api/settings', body);
    msg.className = r.warning ? 'err' : 'ok';
    msg.textContent = r.warning || ('Saved. ' + r.shown + ' job' + (r.shown === 1 ? '' : 's') + ' shown now.' + (levels.length ? '' : ' Seniority is off because no level is ticked.'));
  }
  catch (err) { msg.className = 'err'; msg.textContent = err.message; }
});`;
