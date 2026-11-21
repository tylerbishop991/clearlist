// Employer discovery from English Wikipedia article pages (/wiki/...), which robots.txt allows.
// Wikimedia's APIs (/w/api.php, query.wikidata.org/sparql) are robots-disallowed, so they are not used.
//
// Inputs: list articles, "Companies based in <city>" categories, and the "Top employers" tables
// in DFW city articles (those tables come from each city's annual financial report).
// Every candidate company is confirmed from its own article infobox: website, headquarters,
// employee count, and whether it is defunct.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const WIKI = 'https://en.wikipedia.org/wiki/';

const DECODE = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ', '&#160;': ' ' };
export const decode = (s) => String(s || '').replace(/&(amp|lt|gt|quot|#39|#x27|nbsp|#160);/g, (m) => DECODE[m]);
const text = (html) => decode(String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<sup[\s\S]*?<\/sup>/gi, ' ').replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "/wiki/Foo" or "https://en.wikipedia.org/wiki/Foo" -> "Foo" for main-namespace articles only. */
export function articleTitle(href) {
  const m = String(href).match(/^(?:https?:\/\/en\.wikipedia\.org)?\/wiki\/([^#?]+)/);
  if (!m) return null;
  const t = decodeURIComponent(decode(m[1]));
  if (/^(Category|File|Wikipedia|Help|Special|Template|Portal|Talk|Module|Draft|User|MediaWiki|Template_talk|List_of)[_ ]?:/i.test(t)) return null;
  if (/:/.test(t)) return null;
  return t.replace(/ /g, '_');
}

function links(html) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) out.push({ href: decode(m[1]), text: text(m[2]) });
  return out;
}

/** Category page: member articles and sub-categories. */
export function parseCategoryPage(html) {
  const s = String(html);
  const sliceAfter = (id) => {
    const i = s.indexOf(`id="${id}"`);
    if (i < 0) return '';
    const end = s.indexOf('<div class="printfooter"', i);
    return s.slice(i, end > 0 ? end : undefined);
  };
  const pagesHtml = sliceAfter('mw-pages');
  const subcatHtml = (() => {
    const i = s.indexOf('id="mw-subcategories"');
    if (i < 0) return '';
    const j = s.indexOf('id="mw-pages"', i);
    return s.slice(i, j > 0 ? j : undefined);
  })();
  const articles = [...new Set(links(pagesHtml).map((l) => articleTitle(l.href)).filter(Boolean))];
  const subcategories = [...new Set(links(subcatHtml).map((l) => l.href.match(/\/wiki\/(Category:[^#?"]+)/)?.[1]).filter(Boolean).map((c) => decodeURIComponent(c)))];
  const next = links(pagesHtml).find((l) => /next page/i.test(l.text))?.href;
  return { articles, subcategories, next: next ? new URL(next, WIKI).toString() : null };
}

function mainContent(html) {
  const s = String(html);
  const i = s.indexOf('id="mw-content-text"');
  let body = i >= 0 ? s.slice(i) : s;
  // Stop before references, "See also", and navigation boxes.
  const stop = body.search(/id="(References|See_also|Notes|External_links|Further_reading)"|class="navbox/);
  if (stop > 0) body = body.slice(0, stop);
  return body;
}

/** List article: every main-namespace article linked from list items or table cells. */
export function parseListPage(html) {
  const body = mainContent(html);
  const out = new Set();
  for (const chunk of body.match(/<li\b[\s\S]*?<\/li>|<td\b[\s\S]*?<\/td>/gi) || []) {
    const first = links(chunk).map((l) => articleTitle(l.href)).find(Boolean);
    if (first) out.add(first);
  }
  return [...out];
}

/** Rows of the first wikitable under a heading whose id/text matches /employers/i. */
export function parseTopEmployers(html) {
  const s = String(html);
  const h = s.search(/<h[234][^>]*id="[^"]*[Ee]mployers[^"]*"/);
  if (h < 0) return [];
  const nextHeading = s.slice(h + 10).search(/<h[23]\b/);
  const section = s.slice(h, nextHeading > 0 ? h + 10 + nextHeading : h + 60000);
  const table = section.match(/<table[^>]*wikitable[\s\S]*?<\/table>/i)?.[0];
  if (!table) return [];
  const rows = table.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const header = (rows[0]?.match(/<th\b[\s\S]*?<\/th>/gi) || []).map(text);
  const nameCol = Math.max(0, header.findIndex((h2) => /employer|company|name/i.test(h2)));
  const countCol = header.findIndex((h2) => /employees/i.test(h2));
  const out = [];
  for (const r of rows.slice(1)) {
    const cells = r.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/gi) || [];
    const cell = cells[nameCol];
    if (!cell) continue;
    const name = text(cell);
    if (!name) continue;
    const article = links(cell).map((l) => articleTitle(l.href)).find(Boolean) || null;
    const employees = countCol >= 0 ? parseCount(text(cells[countCol] || '')) : null;
    out.push({ name, article, employees });
  }
  return out;
}

export function parseCount(s) {
  const m = String(s || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k|thousand|million)?/i);
  if (!m) return null;
  let n = Number(m[1]);
  if (/k|thousand/i.test(m[2] || '')) n *= 1000;
  if (/million/i.test(m[2] || '')) n *= 1e6;
  return Math.round(n);
}

/** Company infobox: name, website, headquarters, employees, type, defunct/fate. Null if no company infobox. */
export function parseInfobox(html) {
  const box = String(html).match(/<table class="infobox[^"]*"[\s\S]*?<\/table>/)?.[0];
  if (!box) return null;
  const fields = {};
  for (const m of box.matchAll(/<th[^>]*class="infobox-label"[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*class="infobox-data[^"]*"[^>]*>([\s\S]*?)<\/td>/gi)) {
    fields[text(m[1]).toLowerCase()] = m[2];
  }
  const isCompany = /ib-company|vcard/.test(box.slice(0, 200)) && ['industry', 'type', 'number of employees', 'founded', 'headquarters', 'traded as'].some((k) => k in fields);
  if (!isCompany) return null;
  const name = text(box.match(/class="infobox-above[^"]*"[^>]*>([\s\S]*?)<\/th>/)?.[1] || '');
  const siteHtml = fields['website'] || '';
  const website = siteHtml.match(/href="(https?:\/\/[^"]+)"/)?.[1] || null;
  const hq = text(fields['headquarters'] || fields['location'] || '');
  return {
    name: name || null,
    website: website ? decode(website) : null,
    headquarters: hq || null,
    employees: parseCount(text(fields['number of employees'] || '')),
    type: text(fields['type'] || '') || null,
    industry: text(fields['industry'] || '') || null,
    defunct: Boolean(fields['defunct'] || fields['fate'] || fields['successor']),
  };
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\d?\./, '').toLowerCase();
  } catch {
    return null;
  }
}

/** Fetch a /wiki/ page through the polite client with an on-disk cache. */
export function createWikiFetcher({ http, cacheDir, maxAgeDays = 30 }) {
  if (cacheDir) fs.mkdirSync(cacheDir, { recursive: true });
  return async function fetchPage(titleOrUrl) {
    const url = /^https?:/.test(titleOrUrl) ? titleOrUrl : WIKI + encodeURI(titleOrUrl).replace(/\?/g, '%3F').replace(/&/g, '%26');
    const file = cacheDir ? path.join(cacheDir, crypto.createHash('sha1').update(url).digest('hex') + '.html') : null;
    if (file && fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < maxAgeDays * 86400000) return fs.readFileSync(file, 'utf8');
    const res = await http.request(url, { headers: { Accept: 'text/html' } });
    if (file) fs.writeFileSync(file, res.text);
    return res.text;
  };
}
