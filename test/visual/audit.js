// In-page audit for the visual gate. Runs inside the browser (page.evaluate(audit, opts)) and
// returns a list of problems, each naming the element. No dependencies: colours are parsed from
// computed styles (rgb, color(srgb), oklab, oklch), backgrounds are resolved through ancestors and
// gradients (worst stop wins), and contrast follows WCAG 2.x.
export function audit({ phone }) {
  const problems = [];
  const name = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`;
  };
  const visible = (el) => {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      if (e.hidden) return false;
      // Inside a closed <details> (not its summary): laid out but not shown.
      if (e !== el && e.tagName === 'DETAILS' && !e.open && !el.closest('summary')) return false;
      // Scrolled out of a clipping container (a scroll strip): not on screen.
      if (e !== el && /(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) {
        const c = e.getBoundingClientRect();
        if (r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom) return false;
      }
    }
    return true;
  };

  // ---- colour maths ----
  const clamp = (x) => Math.min(1, Math.max(0, x));
  function oklabToRgb(L, a, b) {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    return lin.map((c) => clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  }
  function parse(str) {
    const s = String(str).trim();
    if (s === 'transparent') return { rgb: [0, 0, 0], a: 0 };
    let m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { rgb: p.slice(0, 3).map((x) => x / 255), a: p[3] ?? 1 }; }
    m = s.match(/^color\(srgb ([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return { rgb: p.slice(0, 3).map(clamp), a: p[3] ?? 1 }; }
    m = s.match(/^oklab\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(parseFloat); return { rgb: oklabToRgb(p[0], p[1], p[2]), a: p[3] ?? 1 }; }
    m = s.match(/^oklch\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[\s/]+/).filter(Boolean).map(parseFloat); const h = (p[2] || 0) * Math.PI / 180; return { rgb: oklabToRgb(p[0], p[1] * Math.cos(h), p[1] * Math.sin(h)), a: p[3] ?? 1 }; }
    return null;
  }
  const colorsIn = (img) => (img.match(/(rgba?\([^)]*\)|color\(srgb[^)]*\)|oklab\([^)]*\)|oklch\([^)]*\)|transparent)/g) || []).map(parse).filter(Boolean);
  const over = (top, under) => ({ rgb: top.rgb.map((c, i) => c * top.a + under.rgb[i] * (1 - top.a)), a: 1 });
  const lum = ({ rgb }) => { const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };

  // Every background the text could sit on: layers from the element up to the first opaque colour.
  function backgrounds(el) {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const bg = parse(cs.backgroundColor);
      const img = cs.backgroundImage && cs.backgroundImage !== 'none' ? colorsIn(cs.backgroundImage) : [];
      if (img.length) layers.push({ stops: img });
      if (bg && bg.a > 0) { layers.push({ color: bg }); if (bg.a >= 1) break; }
    }
    // The canvas behind the page.
    let set = [parse(getComputedStyle(document.documentElement).backgroundColor) || { rgb: [1, 1, 1], a: 1 }];
    if (set[0].a < 1) set = [over(set[0], { rgb: [1, 1, 1], a: 1 })];
    for (const layer of layers.reverse()) {
      if (layer.color) set = set.map((s) => over(layer.color, s));
      else set = set.flatMap((s) => layer.stops.map((c) => over(c, s)));
      if (set.length > 24) set = set.slice(0, 24);
    }
    return set;
  }
  const opacityOf = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };

  // 1. Contrast of every visible piece of text (WCAG AA: 4.5, or 3 for large text).
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim() || !visible(el)) continue;
    // Inactive controls are exempt from contrast (WCAG 1.4.3).
    if (el.closest('script, style, [disabled], [aria-disabled="true"], option, input')) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    const fg = parse(el.closest('svg') ? cs.fill : cs.color);
    if (!fg) { problems.push(`contrast: cannot read colour "${cs.color}" on ${name(el)}`); continue; }
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    const fgA = { rgb: fg.rgb, a: fg.a * opacityOf(el) };
    const worst = Math.min(...backgrounds(el).map((bg) => ratio(over(fgA, bg), bg)));
    if (worst + 0.005 < need) problems.push(`contrast ${worst.toFixed(2)} < ${need} on ${name(el)}`);
  }

  // 2. No horizontal scrolling.
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push(`horizontal scroll: page is ${document.documentElement.scrollWidth}px wide in a ${innerWidth}px viewport`);

  // 3. Text that spills out of its box without an ellipsis.
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || !el.childNodes.length) continue;
    const cs = getComputedStyle(el);
    const hasText = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (!hasText) continue;
    // Screen-reader-only text (clipped to 1px on purpose) is not visible text.
    if (el.clientWidth <= 1 && cs.position === 'absolute' && cs.overflow === 'hidden') continue;
    const clipsX = el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
    if (clipsX && cs.textOverflow !== 'ellipsis' && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') problems.push(`text overflows its box (${el.scrollWidth}>${el.clientWidth}px): ${name(el)}`);
  }

  // 4. Touch targets: 44px on phones for buttons, rows and nav; 24px for everything else (WCAG 2.5.8).
  const onTop = (el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return true; // off-screen: cannot be covered right now
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
  };
  const modal = document.querySelector('dialog[open]');
  const overlayOpen = modal || [...document.querySelectorAll('[role=dialog]')].some(visible);
  const pinned = (el) => { for (let e = el; e; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return true; } return false; };
  const all = [...document.querySelectorAll('a[href], button, summary, input:not([type=hidden]), select, textarea, [role=option], [tabindex]:not([tabindex="-1"])')].filter(visible);
  // A control covered by something other than an open overlay or a pinned bar is a layout bug.
  if (!overlayOpen) {
    for (const el of all) {
      if (onTop(el)) continue;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const bar = (() => { for (let e = hit; e; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return e; } return null; })();
      if (hit && (!bar || bar.contains(el))) problems.push(`covered control: ${name(el)} is under ${name(hit)}`);
    }
  }
  const interactive = all.filter((el) => (!modal || modal.contains(el)) && onTop(el));
  for (const el of interactive) {
    if (el.closest('p, li, .orig') && el.tagName === 'A') continue; // inline links in text are exempt
    const r = el.getBoundingClientRect();
    const big = phone && el.matches('button, .b, nav a, .row, details.group > summary');
    const min = big ? 44 : 24;
    if (r.height + 0.5 < min || (r.width + 0.5 < min && !el.matches('a'))) problems.push(`touch target ${Math.round(r.width)}×${Math.round(r.height)} < ${min}px: ${name(el)}`);
  }

  // 5. Interactive elements must not overlap each other (nested ones excepted).
  const pinnedFixed = (el) => { for (let e = el; e; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || (p === 'sticky' && e.tagName === 'HEADER')) return true; } return false; };
  const rects = interactive.map((el) => [el, el.getBoundingClientRect()]);
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const [a, ra] = rects[i], [b, rb] = rects[j];
      if (a.contains(b) || b.contains(a)) continue;
      // A popover or dialog floats over the page by design.
      if (!!a.closest('[role=dialog], dialog') !== !!b.closest('[role=dialog], dialog')) continue;
      // So does a fixed layer (the toast, the phone action bar).
      if (pinnedFixed(a) !== pinnedFixed(b)) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 2 && h > 2) problems.push(`overlap ${Math.round(w)}×${Math.round(h)}px: ${name(a)} and ${name(b)}`);
    }
  }

  // 6. Images need text alternatives; buttons and links need a name.
  for (const img of document.querySelectorAll('img')) if (visible(img) && !img.hasAttribute('alt')) problems.push(`image without alt: ${name(img)}`);
  for (const el of interactive) {
    const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.value || '').trim();
    const labelled = el.getAttribute('aria-labelledby') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label');
    if (!label && !labelled) problems.push(`no accessible name: ${name(el)}`);
  }
  return problems;
}

/** Keyboard focus must always be visible: Tab through the page and check each stop. */
export function focusRing() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const cs = getComputedStyle(el);
  const color = String(cs.outlineColor);
  const clear = color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
  const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 && !clear;
  return ring ? null : `no visible focus ring on ${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(/\s+/).join('.')}` : ''} "${(el.innerText || '').trim().slice(0, 30)}"`;
}
