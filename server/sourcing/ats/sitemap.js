// Generic careers-site reader: sitemap -> job-page URLs -> schema.org JobPosting on each page.
// Works for JavaScript-rendered career sites (SuccessFactors career domains, Phenom, custom sites)
// because their sitemaps and JobPosting markup are published for search engines.
// boardKey is the careers origin, optionally with a path prefix: "https://jobs.example.com" or
// "https://careers.example.com/us/en".
import { makeJob } from '../normalize.js';
import { classifyRole } from '../classify.js';
import { extractJobPostings, jobPostingFields } from './jsonld.js';
import { classifyPosting, publicAddressGuard } from '../liveness.js';
import { EMPLOYER_SITES } from '../employer-sites.js';

export const ats = 'sitemap';

const JOB_PATH = /\/(job|jobs|position|positions|opening|openings|requisition|vacancy|vacancies|careers?\/job|job-details?|jobdetail)s?\b/i;

export function parseSitemap(xml) {
  const s = String(xml || '');
  const locs = (tag) => [...s.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map((m) => m[1]);
  const unwrap = (v) => v.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').trim();
  if (/<sitemapindex/i.test(s)) {
    return { type: 'index', sitemaps: locs('sitemap').map((b) => unwrap(b.match(/<loc>([\s\S]*?)<\/loc>/i)?.[1] || '')).filter(Boolean) };
  }
  return {
    type: 'urlset',
    urls: locs('url').map((b) => ({ loc: unwrap(b.match(/<loc>([\s\S]*?)<\/loc>/i)?.[1] || ''), lastmod: b.match(/<lastmod>([\s\S]*?)<\/lastmod>/i)?.[1]?.trim() || null })).filter((u) => u.loc),
  };
}

/** Words from a job URL path ("…/job/Irving-QA-Analyst-TX-75039/123/" -> "Irving QA Analyst TX 75039 123"). */
export function slugWords(url) {
  let p;
  try {
    p = decodeURIComponent(new URL(url).pathname);
  } catch {
    return '';
  }
  return p.split('/').filter(Boolean).filter((seg) => !/^(job|jobs|en|us|en-us|careers?|position|details?)$/i.test(seg)).join(' ').replace(/[-_+.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// For the listed employer sites, any IT-sounding title is opened; the title and matching filters then
// decide what is kept, so a page opened here is not necessarily a job shown (Epic analyst roles).
const WIDE_SITES = new Set(EMPLOYER_SITES.map((s) => s.boardKey));
const IT_TITLE = /\b(analysts?|application support|qa|test(er|ing)?|engineer(s|ing)?|sre|systems?|integrations?|developers?|epic)\b/i;
const WIDE_MAX_PAGES = 150;

/** The title part of a job URL: its last segment, without a Workday requisition id ("_JR123"). */
function urlTitle(url) {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
  return slugWords(`https://x/${last.replace(/_[A-Za-z]*-?\d+(-\d+)?$/, '')}`);
}

/** Keep job-page URLs whose slug names a target role, newest first. `wide`: any IT title, target roles first. */
export function selectJobUrls(urls, { prefix, wide = false, maxAgeDays = 60, now = Date.now() } = {}) {
  const cutoff = now - maxAgeDays * 86400000;
  let unfilterable = 0;
  const picked = [];
  for (const u of urls) {
    // A wide site's path is a whole segment: "/MHS_Careers" is not "/MHS_Careers_Physicians".
    if (prefix && !u.loc.startsWith(wide ? `${prefix}/` : prefix)) continue;
    if (!isJobUrl(u.loc)) continue;
    if (u.lastmod && Date.parse(u.lastmod) < cutoff) continue;
    const words = wide ? urlTitle(u.loc) : slugWords(u.loc);
    if (!/[a-z]{3,}/i.test(words.replace(/\b\d+\b/g, ''))) {
      unfilterable++;
      continue;
    }
    const family = Boolean(classifyRole(words).family);
    if (family || (wide && IT_TITLE.test(words))) picked.push({ ...u, family });
  }
  picked.sort((a, b) => b.family - a.family || (Date.parse(b.lastmod || 0) || 0) - (Date.parse(a.lastmod || 0) || 0));
  return { picked, unfilterable };
}

async function collectUrls(boardKey, { http, logger, maxSitemaps = 25 }) {
  const origin = new URL(boardKey).origin;
  let roots = await http.robotsSitemaps(origin).catch(() => []);
  roots = roots.filter((r) => {
    try {
      return new URL(r).host === new URL(origin).host;
    } catch {
      return false;
    }
  });
  // A wide site with a path (a Workday site) reads only the sitemap under that path.
  if (WIDE_SITES.has(boardKey) && boardKey !== origin) {
    roots = roots.filter((r) => r.startsWith(`${boardKey}/`));
    if (!roots.length) roots = [`${boardKey}/siteMap.xml`];
  }
  // Only a guessed address may be missing without meaning anything.
  const guesses = new Set(roots.length ? [] : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]);
  if (!roots.length) roots = [...guesses];

  // A dedicated careers host's sitemaps are all about jobs; on a company's main site only
  // job/career-named child sitemaps are worth reading (the rest are products, stores, articles).
  const dedicated = isDedicatedCareersHost(new URL(origin).hostname);
  const limit = dedicated ? maxSitemaps : Math.min(maxSitemaps, 8);
  const queue = [...roots];
  const seen = new Set();
  const urls = [];
  let failure = null;
  while (queue.length && seen.size < limit) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    let parsed;
    try {
      parsed = parseSitemap((await http.request(sm, requestOptions(boardKey, 'application/xml,text/xml'))).text);
    } catch (err) {
      // Any failure but a missing guess leaves jobs unlisted.
      if (!(guesses.has(sm) && (err.status === 404 || err.status === 410))) failure = err;
      logger?.debug('sitemap fetch failed', { sitemap: sm, err });
      continue;
    }
    if (parsed.type === 'index') {
      // Job sitemaps first; skip blog/news/image sitemaps.
      let kids = parsed.sitemaps.filter((k) => !/(blog|news|image|video|press|event|location|categor|tag)/i.test(k));
      if (!dedicated) kids = kids.filter((k) => JOB_SITEMAP.test(k));
      kids.sort((a, b) => Number(JOB_SITEMAP.test(b)) - Number(JOB_SITEMAP.test(a)));
      queue.unshift(...kids.filter((k) => onBoard(boardKey, k)));
    } else {
      for (const u of parsed.urls) if (isJobUrl(u.loc) && onBoard(boardKey, u.loc)) urls.push(u);
    }
  }
  const unique = [...new Map(urls.map((u) => [u.loc, u])).values()];
  // Stopping at the sitemap limit leaves jobs unlisted too.
  const truncated = queue.some((s) => !seen.has(s));
  return { urls: unique, sitemaps: seen.size, failure, truncated };
}

const JOB_SITEMAP = /job|career|position|requisition|opening|vacanc/i;

// A listed employer site is only ever asked for its own pages, at a public address, whatever its
// sitemap or a redirect says.
function onBoard(boardKey, url) {
  if (!WIDE_SITES.has(boardKey)) return true;
  try {
    return new URL(url).origin === new URL(boardKey).origin;
  } catch {
    return false;
  }
}

function requestOptions(boardKey, accept) {
  if (!WIDE_SITES.has(boardKey)) return { headers: { Accept: accept } };
  // Workday answers 500 to the "Accept-Language: *" that Node sends by default.
  return { headers: { Accept: accept, 'Accept-Language': 'en-US' }, allowUrl: publicAddressGuard };
}

export function isDedicatedCareersHost(hostname) {
  return /^(careers?|jobs|join|work|apply|talent|opportunities)\./i.test(hostname);
}

function isJobUrl(loc) {
  try {
    return JOB_PATH.test(new URL(loc).pathname);
  } catch {
    return false;
  }
}

export function parsePage(html, pageUrl, { boardKey, company }) {
  const posting = extractJobPostings(html)[0];
  if (!posting) return null;
  const f = jobPostingFields(posting);
  if (!f.title) return null;
  if (f.validThrough && Date.parse(f.validThrough) < Date.now()) return null;
  return makeJob({
    ats,
    boardKey,
    externalId: f.identifier || new URL(pageUrl).pathname,
    company: company || f.company,
    title: f.title,
    location: f.location,
    isRemote: f.isRemote,
    url: pageUrl,
    postedAt: f.datePosted,
    description: f.description,
    employmentType: f.employmentType,
  });
}

export async function fetchJobs(boardKey, { http, company, logger, maxPages }) {
  const wide = WIDE_SITES.has(boardKey);
  maxPages ??= wide ? WIDE_MAX_PAGES : 40;
  const prefix = /^https?:\/\/[^/]+\/.+/.test(boardKey) ? boardKey : null;
  const { urls, sitemaps, failure, truncated } = await collectUrls(boardKey, { http, logger });
  const { picked, unfilterable } = selectJobUrls(urls, { prefix, wide });
  const jobs = [];
  let noMarkup = 0;
  let failed = 0;
  let gone = 0;
  for (const u of picked.slice(0, maxPages)) {
    try {
      const page = await http.request(u.loc, requestOptions(boardKey, 'text/html'));
      const job = parsePage(page.text, u.loc, { boardKey, company });
      if (job) jobs.push(job);
      // A sitemap can list a job for days after it was taken down. A page that says so (404/410, or
      // a "not found" page served with 200) is a job that left the site, not a bad read. A page that
      // merely lacks markup stays a partial read: it may be a bot wall.
      else if (classifyPosting({ job: { url: u.loc, title: slugWords(u.loc), ats: 'sitemap-read' }, res: page }).state === 'dead') gone++;
      else noMarkup++;
    } catch (err) {
      if (err.status === 404 || err.status === 410) gone++;
      else failed++;
      logger?.debug('job page fetch failed', { url: u.loc, err });
    }
  }
  if (picked.length > maxPages) logger?.warn('sitemap page cap reached', { boardKey, picked: picked.length, maxPages });
  logger?.info('sitemap scan', { boardKey, sitemaps, urls: urls.length, picked: picked.length, unfilterable, noMarkup, gone });
  // A listed site that could not be read is an error to see in the log, not a site with no sitemap.
  if (wide && !urls.length && failure) throw failure;
  if (!urls.length) {
    const err = new Error(`no sitemap URLs found for ${boardKey}`);
    err.code = 'NO_SITEMAP';
    throw err;
  }
  // Complete only when every picked page was read as a job: a job missing then really left the
  // site. A page without job markup may be a bot wall served with 200, so it makes the read partial.
  // A listed Workday site's sitemap holds only its latest 100 postings, so a job missing from it may
  // still be open: the posting checks close those.
  const capped = wide && new URL(boardKey).hostname.endsWith('.myworkdayjobs.com');
  return { jobs, total: urls.length, complete: picked.length <= maxPages && failed === 0 && noMarkup === 0 && !failure && !truncated && !capped };
}
