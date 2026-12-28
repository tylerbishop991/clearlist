// Native 8.5" x 11" US Letter .docx preview renderer (zero dependencies, strict CSP: zero style="" attributes).
// Parses word/document.xml and word/styles.xml directly from .docx ZIP bytes so base versions, live tuned
// copies, and rebuilt historical sent copies all preview identically to Word / Google Docs inside Clearlist.
import { unzip } from '../tune/docx.js';
import { esc, pageLayout as layout } from './render.js';

function xmlUnesc(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

const cleanHex = (v, fb) => (/^[0-9A-Fa-f]{6}$/.test(v || '') ? v.toUpperCase() : fb);
const numAttr = (xml, re, fb) => {
  const m = xml && xml.match(re);
  return m ? Number(m[1]) : fb;
};

function parseStyleSheet(stylesXml) {
  const rDef = stylesXml.match(/<w:rPrDefault>([\s\S]*?)<\/w:rPrDefault>/)?.[1] || '';
  const pDef = stylesXml.match(/<w:pPrDefault>([\s\S]*?)<\/w:pPrDefault>/)?.[1] || '';
  const defaults = {
    szHalf: numAttr(rDef, /<w:sz w:val="(\d+)"/, 17),
    color: cleanHex(rDef.match(/<w:color w:val="([0-9A-Fa-f]{6})"/)?.[1], '222222'),
    beforeTw: numAttr(pDef, /w:before="(\d+)"/, 0),
    afterTw: numAttr(pDef, /w:after="(\d+)"/, 28),
    lineAuto: numAttr(pDef, /w:line="(\d+)"/, 254),
  };
  const byId = new Map();
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const id = m[1], body = m[2];
    const pPr = body.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] || '';
    const rPr = body.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] || '';
    byId.set(id, { pPr, rPr });
  }
  return { defaults, byId };
}

/**
 * Convert .docx bytes into CSP-safe HTML + scoped CSS rules (zero inline style attributes).
 * @param {Buffer} bytes
 * @param {{ scope?: string }} [opts]
 */
export function docxPreview(bytes, { scope = 'dp' } = {}) {
  const entries = unzip(bytes);
  const docXml = entries.find((e) => e.name === 'word/document.xml')?.data.toString('utf8') || '';
  const stylesXml = entries.find((e) => e.name === 'word/styles.xml')?.data.toString('utf8') || '';
  const { defaults, byId } = parseStyleSheet(stylesXml);

  const sect = docXml.match(/<w:sectPr>[\s\S]*?<\/w:sectPr>/)?.[0] || '';
  const wTw = numAttr(sect, /<w:pgSz[^>]*w:w="(\d+)"/, 12240);
  const hTw = numAttr(sect, /<w:pgSz[^>]*w:h="(\d+)"/, 15840);
  const topPt = (numAttr(sect, /<w:pgMar[^>]*w:top="(\d+)"/, 620) / 20).toFixed(2);
  const rightPt = (numAttr(sect, /<w:pgMar[^>]*w:right="(\d+)"/, 576) / 20).toFixed(2);
  const bottomPt = (numAttr(sect, /<w:pgMar[^>]*w:bottom="(\d+)"/, 380) / 20).toFixed(2);
  const leftPt = (numAttr(sect, /<w:pgMar[^>]*w:left="(\d+)"/, 576) / 20).toFixed(2);
  const sheetW = Math.round((wTw / 1440) * 96);
  const sheetH = Math.round((hTw / 1440) * 96);

  const rules = new Map();
  const clsFor = (prefix, cssBody) => {
    const key = `${prefix}|${cssBody}`;
    if (!rules.has(key)) rules.set(key, `${scope}-${prefix}${rules.size}`);
    return rules.get(key);
  };

  const sheetCls = clsFor('s', `width:${sheetW}px;min-height:${sheetH}px;padding:${topPt}pt ${rightPt}pt ${bottomPt}pt ${leftPt}pt`);
  const guideCls = clsFor('g', `top:${topPt}pt;right:${rightPt}pt;bottom:${bottomPt}pt;left:${leftPt}pt`);
  const breakCls = clsFor('b', `top:${sheetH}px`);

  const paras = [...docXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map((m) => m[1]);
  const htmlParas = [];

  for (const p of paras) {
    const pPrOwn = p.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] || '';
    const styleId = pPrOwn.match(/<w:pStyle w:val="([^"]+)"/)?.[1] || null;
    const inherited = styleId ? byId.get(styleId) : null;
    const pPr = `${inherited?.pPr || ''}${pPrOwn}`;
    const styleRPr = inherited?.rPr || '';

    const isCenter = /<w:jc w:val="center"\/>/.test(pPr);
    const hasRightTab = /<w:tab w:val="right"/.test(pPr);
    const bdr = pPr.match(/<w:bottom\b[^>]*w:sz="(\d+)"[^>]*w:space="(\d+)"[^>]*w:color="([0-9A-Fa-f]{6})"/);
    const ind = pPr.match(/<w:ind\b[^>]*w:left="(\d+)"(?:[^>]*w:hanging="(\d+)")?/);

    const spOwn = pPrOwn.match(/<w:spacing([^/]*)\/>/)?.[1] || '';
    const spInh = (inherited?.pPr || '').match(/<w:spacing([^/]*)\/>/)?.[1] || '';
    const beforeTw = numAttr(spOwn, /w:before="(\d+)"/, numAttr(spInh, /w:before="(\d+)"/, defaults.beforeTw));
    const afterTw = numAttr(spOwn, /w:after="(\d+)"/, numAttr(spInh, /w:after="(\d+)"/, defaults.afterTw));
    const lineAuto = numAttr(spOwn, /w:line="(\d+)"/, numAttr(spInh, /w:line="(\d+)"/, defaults.lineAuto));
    // Calibrated directly against Google Docs & Word US Letter Arial metrics (1.132 em single-line base).
    const lineHeight = ((lineAuto / 240) * 1.132).toFixed(4);

    const runs = [...p.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)].map((m) => m[1]);
    let leftHtml = '';
    let rightHtml = '';
    let seenTab = false;

    for (const r of runs) {
      const rPrOwn = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] || '';
      const rPr = `${styleRPr}${rPrOwn}`;
      if (/<w:tab\/>/.test(r)) seenTab = true;
      const rawT = [...r.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => xmlUnesc(m[1])).join('');
      if (!rawT) continue;

      const b = /<w:b\/>/.test(rPr);
      const i = /<w:i\/>/.test(rPr);
      const caps = /<w:caps\/>/.test(rPr);
      const szPt = (numAttr(rPrOwn, /<w:sz w:val="(\d+)"/, numAttr(styleRPr, /<w:sz w:val="(\d+)"/, defaults.szHalf)) / 2).toFixed(2);
      const color = cleanHex(
        rPrOwn.match(/<w:color w:val="([0-9A-Fa-f]{6})"/)?.[1] || styleRPr.match(/<w:color w:val="([0-9A-Fa-f]{6})"/)?.[1],
        defaults.color,
      );
      const rCss = [
        `font-size:${szPt}pt`,
        `color:#${color}`,
        b ? 'font-weight:700' : 'font-weight:400',
        i ? 'font-style:italic' : '',
        caps ? 'text-transform:uppercase' : '',
      ].filter(Boolean).join(';');
      const rCls = clsFor('r', rCss);
      const span = `<span class="${rCls}">${esc(rawT)}</span>`;
      if (seenTab && hasRightTab) rightHtml += span;
      else leftHtml += span;
    }

    const pCss = [
      `margin:${(beforeTw / 20).toFixed(2)}pt 0 ${(afterTw / 20).toFixed(2)}pt 0`,
      `line-height:${lineHeight}`,
      isCenter ? 'text-align:center' : '',
      bdr ? `border-bottom:${(Number(bdr[1]) / 8).toFixed(2)}pt solid #${cleanHex(bdr[3], '1F3864')};padding-bottom:${Number(bdr[2])}pt` : '',
      ind ? `padding-left:${(Number(ind[1]) / 20).toFixed(2)}pt;text-indent:-${(Number(ind[2] || 0) / 20).toFixed(2)}pt` : '',
    ].filter(Boolean).join(';');
    const pCls = clsFor('p', pCss);

    if (hasRightTab && rightHtml) {
      htmlParas.push(`<div class="dp-para dp-split ${pCls}"><span>${leftHtml}</span><span class="dp-right">${rightHtml}</span></div>`);
    } else {
      htmlParas.push(`<div class="dp-para ${pCls}">${leftHtml || '&nbsp;'}</div>`);
    }
  }

  const css = [...rules.entries()].map(([key, cls]) => `.${cls}{${key.slice(key.indexOf('|') + 1)}}`).join('\n');
  const html = `<div class="dp-stage" data-dp-stage><div class="dp-sheet ${sheetCls}" data-dp-sheet data-page-h="${sheetH}"><div class="dp-guide ${guideCls}" aria-hidden="true"></div><div class="dp-pbreak ${breakCls}" data-dp-break hidden><span>Page 1 ends here (11 in) — content below spills onto Page 2</span></div>${htmlParas.join('')}</div></div>`;
  return { html, css, stats: { paragraphs: paras.length, sheetW, sheetH } };
}

export const DOCX_PREVIEW_CSS = `
.dp-stage { overflow-x:auto; padding:20px 12px 28px; background:#E6E8ED; border:1px solid #D5D9E2; border-radius:16px; display:flex; justify-content:center; }
.dp-sheet { position:relative; flex:none; box-sizing:border-box; background:#FFFFFF; color:#222222; font-family:Arial,Helvetica,sans-serif; font-size:8.5pt; display:flex; flex-direction:column; box-shadow:0 2px 6px rgba(16,17,20,.08), 0 24px 48px -20px rgba(16,17,20,.28); border-radius:2px; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.dp-sheet.zoom-fit { transform-origin:top center; }
.dp-para { white-space:pre-wrap; overflow-wrap:break-word; }
.dp-split { display:flex; justify-content:space-between; align-items:baseline; gap:8pt; }
.dp-right { white-space:nowrap; flex:none; }
.dp-guide { display:none; position:absolute; border:1px dashed rgba(31,56,100,.28); pointer-events:none; }
.dp-sheet.show-guides .dp-guide { display:block; }
.dp-pbreak { position:absolute; left:0; right:0; border-top:2px dashed #B8321A; pointer-events:none; z-index:2; }
.dp-pbreak[hidden] { display:none !important; }
.dp-pbreak span { position:absolute; right:12px; top:-22px; background:#FDE4E1; color:#8A2B1D; border:1px solid #F3B4AC; font:600 11px var(--mono, monospace); padding:2px 8px; border-radius:999px; }
.dp-meter { display:inline-flex; align-items:center; gap:8px; font:600 12px var(--mono, monospace); padding:5px 11px; border-radius:999px; background:#EEF0F3; color:#101114; }
.dp-meter.ok { background:#E6F6EE; color:#0B5A3C; }
.dp-meter.warn { background:#F5EAD3; color:#6B4500; }
.dp-meter.bad { background:#FDE4E1; color:#8A2B1D; }
@media print {
  html, body { background:#FFFFFF !important; margin:0 !important; padding:0 !important; }
  header.top, .dp-chrome, .crumbs, .vhero, .vtools, .vgroup:not(.dp-print-keep) { display:none !important; }
  main { max-width:none !important; padding:0 !important; margin:0 !important; }
  .dp-stage { padding:0 !important; border:0 !important; background:#FFFFFF !important; overflow:visible !important; }
  .dp-sheet { box-shadow:none !important; border-radius:0 !important; margin:0 !important; }
  .dp-guide, .dp-pbreak { display:none !important; }
}
`;

export const DOCX_PREVIEW_JS = `
function measureDocxSheets() {
  for (const sheet of document.querySelectorAll('[data-dp-sheet]')) {
    const pageH = Number(sheet.dataset.pageH) || 1056;
    const paras = sheet.querySelectorAll('.dp-para');
    const last = paras[paras.length - 1];
    const sheetRect = sheet.getBoundingClientRect();
    const used = last ? Math.round(last.getBoundingClientRect().bottom - sheetRect.top) : 0;
    const totalH = Math.round(sheet.scrollHeight);
    const over = totalH > pageH + 3 || used > pageH - 6;
    const pct = Math.max(1, Math.round((used / pageH) * 100));
    const brk = sheet.querySelector('[data-dp-break]');
    if (brk) brk.hidden = !over;
    const wrap = sheet.closest('[data-dp-root]') || document;
    const meter = wrap.querySelector('[data-dp-meter]');
    if (meter) {
      meter.classList.remove('ok', 'warn', 'bad');
      if (over) {
        meter.classList.add('bad');
        meter.textContent = 'Spills onto Page 2 (' + pct + '% of 1 page)';
      } else if (pct < 80) {
        meter.classList.add('warn');
        meter.textContent = '1 page · ' + pct + '% full (gap at bottom)';
      } else {
        meter.classList.add('ok');
        meter.textContent = '1 page · ' + pct + '% full';
      }
    }
  }
}
measureDocxSheets();
window.addEventListener('resize', measureDocxSheets);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureDocxSheets);
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-dp-guides]');
  if (g) {
    const root = g.closest('[data-dp-root]') || document;
    const sh = root.querySelector('[data-dp-sheet]');
    if (sh) { const on = sh.classList.toggle('show-guides'); g.setAttribute('aria-pressed', String(on)); }
    return;
  }
  if (e.target.closest('[data-dp-print]')) { window.print(); }
});
`;

const ICON = {
  down: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12m0 0l-5-5m5 5l5-5M5 20h14"/></svg>',
  cols: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>',
  print: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/></svg>',
};

export function renderDocxPreviewPage({ status, nav, now, nonce, model }) {
  const { title, subtitle, backHref, backLabel, downloadHref, editHref, tracks = [], currentId = null, bytes, badge = null } = model;
  const rendered = docxPreview(bytes, { scope: 'dp' });
  const tabs = tracks.length > 1
    ? `<nav class="dp-tabs" aria-label="Switch résumé version">${tracks.map((t) => `<a class="dp-tab${t.id === currentId ? ' on' : ''}" href="/resumes/preview/${esc(encodeURIComponent(t.id))}"${t.id === currentId ? ' aria-current="page"' : ''}>${esc(t.name)}</a>`).join('')}</nav>`
    : '';
  const body = `<style nonce="${nonce}">${PAGE_CSS}${DOCX_PREVIEW_CSS}${rendered.css}</style>
<div class="board dp-page" data-dp-root>
  <div class="dp-chrome">
    <p class="crumbs"><a href="${esc(backHref)}">${esc(backLabel)}</a> / <span>Page preview</span></p>
    <div class="dp-head">
      <div>
        <h1>${esc(title)}${badge ? ` <span class="dp-pill ${badge === 'Final' ? 'ok' : 'warn'}">${esc(badge)}</span>` : ''}</h1>
        ${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}
      </div>
      <div class="dp-actions">
        <span class="dp-meter" data-dp-meter>Measuring page…</span>
        <button type="button" class="ob sm" data-dp-guides aria-pressed="false">Margin guides</button>
        <button type="button" class="ob sm" data-dp-print>${ICON.print}<span>Print / PDF</span></button>
        ${editHref ? `<a class="ob sm" href="${esc(editHref)}">${ICON.cols}<span>Side by side</span></a>` : ''}
        ${downloadHref ? `<a class="cb sm" href="${esc(downloadHref)}">${ICON.down}<span>Download .docx</span></a>` : ''}
      </div>
    </div>
    ${tabs}
  </div>
  ${rendered.html}
</div>`;
  return layout({ title: `${title} · Page preview`, active: '/resumes', status, nav, now, body, nonce, theme: 'clean', script: DOCX_PREVIEW_JS });
}

const PAGE_CSS = `
.dp-page { --ink:#101114; --muted:#5A5F6B; --line:#E6E8ED; }
.dp-page .crumbs { font-size:13px; color:var(--muted); margin:0 0 8px; }
.dp-page .crumbs a { color:var(--ink); }
.dp-head { display:flex; justify-content:space-between; align-items:flex-end; gap:14px 20px; flex-wrap:wrap; margin-bottom:14px; }
.dp-head h1 { margin:0; display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.dp-head .sub { margin:6px 0 0; color:var(--muted); font-size:14px; }
.dp-pill { font:600 11px var(--mono); letter-spacing:.06em; text-transform:uppercase; border-radius:999px; padding:3px 9px; }
.dp-pill.ok { background:#E6F6EE; color:#0B5A3C; }
.dp-pill.warn { background:#F5EAD3; color:#6B4500; }
.dp-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.dp-page .cb, .dp-page .ob { display:inline-flex; align-items:center; gap:7px; }
.dp-page .sm { min-height:38px; padding:0 13px; font-size:13px; }
.dp-tabs { display:flex; gap:6px; flex-wrap:wrap; margin:0 0 14px; }
.dp-tab { display:inline-flex; align-items:center; min-height:38px; padding:0 14px; border-radius:999px; border:1px solid #D5D9E2; background:#FFFFFF; color:#393D47; text-decoration:none; font:600 13px var(--sans); }
.dp-tab:hover { border-color:#101114; color:#101114; }
.dp-tab.on { background:#101114; border-color:#101114; color:#FFFFFF; }
@media (max-width:700px) { .dp-page .sm, .dp-tab { min-height:44px; } }
`;
