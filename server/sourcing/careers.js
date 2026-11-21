// Careers-page discovery: from an employer's domain, find its careers page and the ATS board behind it.
// Breadth-first over a handful of pages, robots-checked by the HTTP client, no JS execution.
import { detectFromHtml, detectFromUrl } from './ats/detect.js';
import { silentLogger } from './log.js';

const CAREER_LINK_TEXT = /\b(careers?|jobs|join (our|the) team|work (with|at|for) us|job openings|open positions|opportunities)\b/i;
const CAREER_LINK_HREF = /(career|jobs?\b|join-?us|work-?with-?us|opportunit)/i;
const SEARCH_LINK_TEXT = /\b(search (all )?jobs|view (all )?(open )?(jobs|positions|openings|roles)|job search|current openings|find (a |your )?(job|role)|see (all )?(open )?(jobs|roles)|explore (jobs|roles|careers)|apply now)\b/i;
const SKIP_HREF = /\.(pdf|jpe?g|png|gif|svg|css|js|ico|zip|mp4)(\?|$)|^mailto:|^tel:|^javascript:|linkedin\.com|facebook\.com|twitter\.com|x\.com\/|instagram\.com|youtube\.com|glassdoor\.com|indeed\.com/i;

/** Anchors with their visible text, resolved against the page URL. */
export function extractAnchors(html, baseUrl) {
  const out = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (SKIP_HREF.test(href)) continue;
    let url;
    try {
      url = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const aria = m[0].match(/aria-label\s*=\s*["']([^"']+)["']/i)?.[1] || '';
    out.push({ url, text: text || aria });
  }
  return out;
}

function registrable(host) {
  return host.split('.').slice(-2).join('.');
}

/** Rank links that probably lead to the careers site (same company domain, or an ATS host). */
export function rankCareerLinks(anchors, domain, { search = false } = {}) {
  const base = registrable(domain);
  const scored = [];
  for (const a of anchors) {
    let u;
    try {
      u = new URL(a.url);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    let score = 0;
    if (search && SEARCH_LINK_TEXT.test(a.text)) score += 6;
    if (/^careers?$/i.test(a.text)) score += 5;
    else if (CAREER_LINK_TEXT.test(a.text)) score += 3;
    if (CAREER_LINK_HREF.test(u.hostname + u.pathname)) score += 2;
    if (!score) continue;
    if (registrable(u.hostname) !== base && !CAREER_LINK_HREF.test(u.hostname)) score -= 1;
    scored.push({ url: u.toString(), text: a.text, score });
  }
  const seen = new Set();
  return scored
    .sort((x, y) => y.score - x.score)
    .filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)));
}

/**
 * The origin most likely to host the job pages: a careers/jobs sub-domain that loaded, else the
 * company site when a /careers or /jobs page loaded on it. Hosted ATS domains are excluded.
 */
export function pickCareersOrigin(visited, domain) {
  const ok = visited.filter((v) => v.finalUrl && !v.error);
  // Only the employer's own domain: a careers page can link anywhere (archives, partner sites).
  const hosts = ok.map((v) => new URL(v.finalUrl)).filter((u) => !detectFromUrl(u.toString()) && registrable(u.hostname) === registrable(domain));
  const sub = hosts.find((u) => /^(careers?|jobs|join|work|apply|talent)\./i.test(u.hostname));
  if (sub) return sub.origin;
  const path = hosts.find((u) => /\/(careers?|jobs)\b/i.test(u.pathname));
  if (path) return path.origin;
  // The homepage loaded but no careers page did (often a JavaScript menu): the main site's
  // job-named sitemaps are still worth one look.
  return hosts[0]?.origin ?? null;
}

export function guessCareerUrls(domain) {
  return [`https://${domain}/careers`, `https://careers.${domain}/`, `https://jobs.${domain}/`];
}

/**
 * @param {{ domain: string, careersUrl?: string }} employer
 * @returns {Promise<{ status: 'found'|'unsupported'|'not_found'|'blocked', boards: object[], visited: object[] }>}
 */
export async function discoverBoards(employer, { http, logger = silentLogger, maxPages = 8 } = {}) {
  const queue = [];
  const queued = new Set();
  const visited = [];
  const detections = new Map();
  const push = (url, depth, via) => {
    const key = url.replace(/[#?].*$/, '').replace(/\/$/, '');
    if (queued.has(key)) return;
    queued.add(key);
    queue.push({ url, depth, via });
  };

  if (!employer.domain && !employer.careersUrl) return { status: 'not_found', boards: [], visited: [] };
  const domain = employer.domain || new URL(employer.careersUrl).hostname.replace(/^www\./, '');
  if (employer.careersUrl) push(employer.careersUrl, 1, 'seed');
  if (employer.domain) push(`https://${employer.domain}/`, 0, 'homepage');

  let guessed = false;
  while (queue.length && visited.length < maxPages) {
    const { url, depth, via } = queue.shift();
    let page;
    try {
      page = await http.request(url, { headers: { Accept: 'text/html,application/xhtml+xml' } });
      visited.push({ url, finalUrl: page.url, status: page.status, via });
    } catch (err) {
      visited.push({ url, status: err.status ?? null, error: err.code || err.name, via });
      logger.debug('careers fetch failed', { url, err });
    }

    if (page) {
      for (const d of detectFromHtml(page.text, page.url)) {
        const k = `${d.ats}|${d.boardKey ?? ''}`;
        if (!detections.has(k)) detections.set(k, { ...d, foundOn: page.url });
      }
      const supported = [...detections.values()].filter((d) => d.supported && d.boardKey);
      if (supported.length) break;

      if (depth < 2) {
        const anchors = extractAnchors(page.text, page.url);
        for (const l of rankCareerLinks(anchors, domain, { search: depth >= 1 }).slice(0, 3)) push(l.url, depth + 1, `link:${l.text.slice(0, 40)}`);
      }
    }

    // Homepage gave nothing useful (blocked, JS-only, or no link): try conventional URLs once.
    if (!queue.length && !guessed) {
      guessed = true;
      if (employer.domain) for (const g of guessCareerUrls(employer.domain)) push(g, 1, 'guess');
    }
  }

  // Eightfold's API needs the employer's own domain alongside the tenant name.
  for (const d of detections.values()) {
    if (d.ats === 'eightfold' && d.boardKey && !d.boardKey.includes('|')) d.boardKey = `${d.boardKey}|${domain}`;
  }

  // No readable ATS: fall back to the careers site's own sitemap + JobPosting markup.
  if (![...detections.values()].some((d) => d.supported && d.boardKey)) {
    const origin = pickCareersOrigin(visited, domain);
    if (origin) detections.set(`sitemap|${origin}`, { ats: 'sitemap', boardKey: origin, supported: true, url: origin, foundOn: origin, hits: 1 });
  }

  const boards = [...detections.values()].sort((a, b) => Number(b.supported && !!b.boardKey) - Number(a.supported && !!a.boardKey));
  let status;
  if (boards.some((b) => b.supported && b.boardKey && b.ats !== 'sitemap')) status = 'found';
  else if (boards.some((b) => b.ats === 'sitemap')) status = 'sitemap_fallback';
  else if (boards.length) status = 'unsupported';
  else if (visited.length && visited.every((v) => v.error === 'ROBOTS_DISALLOWED' || v.status === 403)) status = 'blocked';
  else status = 'not_found';
  return { status, boards, visited };
}
