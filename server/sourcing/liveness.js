// Is a job posting still up? One verifier for every reader, used before a job is shown or ranked.
// It answers 'live', 'dead' or 'unverified', with a plain reason:
//  - dead: the employer's page says so: 404/410, a redirect away from the job (to search, the
//    careers home, or a page without the job's id), a "page not found" / "no longer accepting"
//    page served with 200, or (for readers that list a job only from its page's JobPosting
//    markup) a page that no longer carries the job at all.
//  - unverified: Clearlist could not tell: robots.txt disallows the page, the site blocked us
//    (401/403/429, a bot wall), it failed (5xx), or the network did. Never read as dead, so a
//    bad read cannot close a live job (the false-closure bug fixed in PR #44), and never as live.
// classifyPosting is pure (status, final URL, body in; verdict out) and is what the tests cover.
import dns from 'node:dns/promises';
import { extractJobPostings, jobPostingFields } from './ats/jsonld.js';

/** The plain reason shown when the employer took the posting down. */
export const REMOVED = 'Employer removed the posting';

// Words an employer's page uses when a posting is gone. One place, matched case-insensitively
// against the page's visible text (scripts and styles stripped). CLOSED phrases say "this job/
// position/posting" and count even beside the job's markup. CLOSED_LOOSE and NOT_FOUND phrases only
// count when the page does not carry the job's markup: a live page can say "we are no longer
// accepting applications from agencies", or hide a "page not found" template in its HTML.
export const CLOSED_LOOSE_PHRASES = [
  'no longer accepting applications',
  'no longer accepting applicants',
  'position has been filled',
  'job has been filled',
  'job posting has expired',
  'job is no longer open',
];
export const CLOSED_PHRASES = [
  'this position is filled',
  'this position has been filled',
  'this job has been filled',
  'this job has expired',
  'this posting has expired',
  'this job posting has expired',
  'this job is no longer available',
  'this position is no longer available',
  'this job posting is no longer available',
  'this posting is no longer available',
  'this requisition is no longer available',
  'this job is closed',
  'this position has been closed',
  'this job has been closed',
  'this job is no longer open',
  'this position is no longer open',
  'this job is no longer accepting applications',
  'this position is no longer accepting applications',
];
export const NOT_FOUND_PHRASES = [
  'moved, deleted or does not exist',
  'page you are looking for',
  'page you requested',
  'job you are looking for',
  'job you requested',
  'no longer available',
  'no longer exists',
  'does not exist',
  'page not found',
  'job not found',
  'posting not found',
  'position not found',
  'could not find the job',
  "couldn't find the job",
  'could not find that job',
  'job is not available',
];
// A page that blocks robots rather than showing the job: unverified, never dead.
export const BLOCKED_PHRASES = [
  'captcha',
  'verify you are human',
  'are you a robot',
  'access denied',
  'request unsuccessful',
  'enable javascript',
  'enable cookies',
  'checking your browser',
  'attention required',
];

// Readers that list a job only when its page carries JobPosting markup: when the markup and the
// title are both gone, the posting is gone.
const MARKUP_READERS = new Set(['sitemap']);

const BLOCKED_STATUS = new Set([401, 403, 407, 429, 451]);

const lower = (s) => String(s || '').toLowerCase().replace(/[’‘]/g, "'");

/** The page's visible text, lowercased: no scripts, styles, comments or tags. */
export function visibleText(html) {
  return lower(String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;|&#x27;/g, "'"))
    .replace(/\s+/g, ' ');
}

const firstHit = (text, list) => list.find((p) => text.includes(p)) || null;

/**
 * Tokens that identify one posting in its URL path: long digit runs, UUIDs, Workday-style
 * requisition ids. The query is left out: it carries tracking tokens (gh_src, utm_*) that a
 * redirect may rightly drop.
 */
export function idTokens(url) {
  let u;
  try { u = new URL(url); } catch { return []; }
  let s;
  try { s = decodeURIComponent(u.pathname); } catch { s = u.pathname; }
  const out = new Set();
  for (const m of s.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)) out.add(m[0].toLowerCase());
  for (const m of s.matchAll(/(?:^|[^a-z0-9])((?:[a-z]{1,4}[-_]?)?\d{4,})(?=$|[^0-9])/gi)) out.add(m[1].toLowerCase());
  for (const m of s.matchAll(/\d{4,}/g)) out.add(m[0]);
  return [...out];
}

// A careers home, a search page, or an error page: where removed postings get sent.
const LANDING_PATH = /^\/?(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?(?:(?:careers?|jobs?|job-search|search(?:-jobs)?|search-results|openings|positions|opportunities|results|home|index(?:\.html?)?)\/?)?$/i;
const ERROR_PATH = /(?:^|[/_.-])(?:404|not-?found|error|expired|job-?closed|unavailable)(?:$|[/_.?-])/i;

function landing(url) {
  try {
    const u = new URL(url);
    if (ERROR_PATH.test(u.pathname) || /[?&](?:error|notfound)=/i.test(u.search)) return 'an error page';
    if (LANDING_PATH.test(u.pathname)) return /search|results/i.test(u.pathname + u.search) ? 'a job search page' : 'the careers home page';
    if (/[?&](?:q|keyword|keywords|search)=/i.test(u.search)) return 'a job search page';
  } catch { /* not a URL */ }
  return null;
}

const words = (s) => lower(s).replace(/[^a-z0-9+#]+/g, ' ').split(' ').filter((w) => w.length > 1);

/** Does the page name this job? Most of the title's words appear, in markup or text. */
export function namesTitle(haystack, title) {
  const want = [...new Set(words(title))];
  if (!want.length) return false;
  const have = new Set(words(haystack));
  const hit = want.filter((w) => have.has(w)).length;
  return hit / want.length >= 0.75;
}

/**
 * Verdict for one fetched posting page. `res` is { status, url (final), text } or absent when
 * `error` is set. `job` is { url, title, ats }.
 * @returns {{ state: 'live'|'dead'|'unverified', reason: string, finalUrl?: string }}
 */
export function classifyPosting({ job, res = null, error = null }) {
  const requested = job.url;
  if (error) {
    if (error.code === 'ROBOTS_DISALLOWED') return { state: 'unverified', reason: "The employer's site asks robots not to open this page" };
    if (error.code === 'ADDRESS_REFUSED') return { state: 'unverified', reason: 'The posting link leads to an address that is not public' };
    const status = Number(error.status);
    if (status === 404 || status === 410) return { state: 'dead', reason: REMOVED, detail: `HTTP ${status}` };
    if (BLOCKED_STATUS.has(status)) return { state: 'unverified', reason: `The employer's site blocked the check (HTTP ${status})` };
    if (status >= 500) return { state: 'unverified', reason: `The employer's site had an error (HTTP ${status})` };
    if (status === 310) return { state: 'unverified', reason: 'The posting link redirects in a loop' };
    if (status) return { state: 'unverified', reason: `The employer's site answered HTTP ${status}` };
    return { state: 'unverified', reason: 'The posting could not be reached' };
  }
  const status = Number(res?.status);
  const finalUrl = res?.url || requested;
  if (status === 404 || status === 410) return { state: 'dead', reason: REMOVED, detail: `HTTP ${status}`, finalUrl };
  if (BLOCKED_STATUS.has(status)) return { state: 'unverified', reason: `The employer's site blocked the check (HTTP ${status})`, finalUrl };
  if (!(status >= 200 && status < 300)) return { state: 'unverified', reason: `The employer's site answered HTTP ${status || 'nothing'}`, finalUrl };

  const html = String(res.text || '');
  const text = visibleText(html);
  const postings = extractJobPostings(html).map(jobPostingFields);
  const titleTag = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '') + ' ' + (html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)/i)?.[1] || '');
  const hasPosting = postings.some((p) => p.title && namesTitle(p.title, job.title));
  const named = hasPosting || namesTitle(`${titleTag} ${text}`, job.title);

  // Redirected away from the job: the final URL lost every id the posting URL had, or is a landing page.
  if (finalUrl !== requested) {
    // The longest id is the posting's own (a shorter one may be the site's, shared by every job).
    // The final URL keeps it when it appears anywhere, query included (?gh_jid=4567890 embeds).
    const id = idTokens(requested).sort((a, b) => b.length - a.length)[0];
    let finalLower;
    try { finalLower = lower(decodeURIComponent(finalUrl)); } catch { finalLower = lower(finalUrl); }
    const keptId = Boolean(id) && finalLower.includes(id);
    const lostId = Boolean(id) && !keptId;
    const where = keptId ? null : landing(finalUrl);
    if (where && !hasPosting) return { state: 'dead', reason: REMOVED, detail: `redirected to ${where}`, finalUrl };
    if (lostId && !hasPosting) return { state: 'dead', reason: REMOVED, detail: 'redirected to a page that is not this job', finalUrl };
  }

  const closed = firstHit(text, CLOSED_PHRASES);
  if (closed) return { state: 'dead', reason: REMOVED, detail: `the page says "${closed}"`, finalUrl };
  const validThrough = postings.find((p) => p.validThrough)?.validThrough;
  if (hasPosting && validThrough && Date.parse(validThrough) < Date.now()) return { state: 'dead', reason: REMOVED, detail: 'the posting expired', finalUrl };
  if (hasPosting) return { state: 'live', reason: 'The posting page shows the job', finalUrl };

  // A robot check first: a block page that also says "the page you requested" is not a removal.
  const blocked = firstHit(text, BLOCKED_PHRASES);
  if (blocked && !named) return { state: 'unverified', reason: "The employer's site showed a robot check instead of the posting", finalUrl };
  const loose = firstHit(text, CLOSED_LOOSE_PHRASES);
  if (loose) return { state: 'dead', reason: REMOVED, detail: `the page says "${loose}"`, finalUrl };
  const notFound = firstHit(text, NOT_FOUND_PHRASES);
  if (notFound && !named) return { state: 'dead', reason: REMOVED, detail: `the page says "${notFound}"`, finalUrl };
  if (MARKUP_READERS.has(job.ats) && !named) return { state: 'dead', reason: REMOVED, detail: 'the page no longer carries the job', finalUrl };
  if (notFound) return { state: 'unverified', reason: 'The posting page names the job but also says it was not found', finalUrl };
  // A page that opened without any sign of removal. Script-built job pages (Workday, Oracle) may not
  // name the job in their HTML; their readers' own board reads close removed jobs.
  return { state: 'live', reason: named ? 'The posting page shows the job' : 'The posting page opened', finalUrl };
}

/**
 * Is this a public web address? Posting links come from employers' boards, so a link to this
 * machine or a private network is never fetched (the daily page runs on 127.0.0.1).
 */
export function isPublicWebUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h.includes('.') || h === 'localhost' || /\.(localhost|local|internal|lan|home|test)$/.test(h)) return false;
  if (/^\d+(\.\d+){3}$/.test(h)) return isPublicAddress(h);
  if (h.includes(':')) return false; // IPv6 literals: no employer links to one
  return true;
}

/** Is this IP address on the public internet (not loopback, private, link-local, CGNAT, multicast)? */
export function isPublicAddress(ip) {
  const a4 = String(ip).replace(/^::ffff:/i, '');
  if (/^\d+(\.\d+){3}$/.test(a4)) {
    const [a, b] = a4.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  const v6 = String(ip).toLowerCase();
  return !(v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6) || v6.startsWith('::ffff:'));
}

/**
 * The address guard for posting checks, run on the first URL and every redirect hop: a public web
 * address whose name resolves only to public addresses. (A name could still change its answer
 * between this lookup and the connection; a check only reads, and stores live/dead/unverified.)
 */
export async function publicAddressGuard(url, lookup = dns.lookup) {
  if (!isPublicWebUrl(url)) return false;
  const host = new URL(url).hostname.replace(/\.+$/, '');
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((x) => isPublicAddress(x.address));
  } catch {
    return true; // no answer: the fetch fails on its own and the check comes back unverified
  }
}

/**
 * Fetch a posting's apply link politely (robots.txt, rate limits) and classify it. Every hop must
 * pass publicAddressGuard (tests pass their own `guard`).
 */
export async function checkPosting(http, job, { guard = publicAddressGuard } = {}) {
  if (!isPublicWebUrl(job.url)) return { state: 'unverified', reason: 'The posting link is not a public web address' };
  try {
    const res = await http.request(job.url, { headers: { Accept: 'text/html' }, allowUrl: guard });
    return classifyPosting({ job, res });
  } catch (error) {
    return classifyPosting({ job, error });
  }
}
