// Polite HTTP client used by every sourcing adapter.
//  - identifies with a generic, honest user agent (no browser spoofing, no personal details)
//  - checks robots.txt for every origin before any request, including each redirect hop
//  - serialises requests per host with a minimum interval (and honours Crawl-delay)
//  - retries network errors, timeouts, 429 and 5xx with exponential backoff and jitter
//  - never sends cookies or credentials, so it cannot reach login-walled pages
import { gunzipSync } from 'node:zlib';
import { parseRobots, checkRobots } from './robots.js';
import { silentLogger } from './log.js';

export const DEFAULT_USER_AGENT = 'ResumeCopilotJobSourcing/0.1 (personal job-search tool; respects robots.txt)';

export class HttpError extends Error {
  constructor(status, url, message) {
    super(message || `HTTP ${status} for ${url}`);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
  }
}

export class RobotsDisallowedError extends Error {
  constructor(url, rule) {
    super(`robots.txt disallows ${url}${rule ? ` (${rule})` : ''}`);
    this.name = 'RobotsDisallowedError';
    this.code = 'ROBOTS_DISALLOWED';
    this.url = url;
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * True when an approved robots.txt exception covers this request: https, the exact host and path,
 * the given method, and the key header present (non-empty). Anything else is checked as usual.
 */
export function robotsExceptionApplies(x, u, method, headers) {
  if (!x?.host || !x?.path || !x?.header) return false;
  const key = Object.entries(headers || {}).find(([k]) => k.toLowerCase() === x.header.toLowerCase())?.[1];
  return u.protocol === 'https:' && u.host === x.host && u.pathname === x.path && method === (x.method || 'GET') && typeof key === 'string' && key.length > 0;
}

export function createHttpClient({
  fetchImpl = globalThis.fetch,
  userAgent = DEFAULT_USER_AGENT,
  minIntervalMs = Number(process.env.SOURCING_MIN_INTERVAL_MS || 1000),
  maxCrawlDelayMs = 10000,
  maxRetries = 3,
  timeoutMs = 20000,
  maxBytes = 15 * 1024 * 1024,
  respectRobots = true,
  // Owner-approved exceptions to robots.txt for keyed APIs whose host disallows everything
  // (see robotsExceptionApplies). Each is { host, path, method, header }: an exact https host, an
  // exact path, one method, and a request header that must be present (the API key).
  robotsExceptions = [],
  logger = silentLogger,
  sleep = realSleep,
  random = Math.random,
} = {}) {
  const robotsCache = new Map(); // origin -> Promise<{ parsed, policy }>
  const hostState = new Map(); // host -> { chain: Promise, lastAt: number, intervalMs }
  const stats = { requests: 0, retries: 0, robotsBlocked: 0, errors: 0 };

  // Rate-limit key. Multi-tenant ATS hosts rate-limit by client, not by tenant: pacing each
  // tenant separately (or even each wdN cluster) still drew 429s from Workday, so every
  // *.myworkdayjobs.com request shares one queue.
  function host(url) {
    const h = new URL(url).host;
    if (/\.myworkday(?:jobs|site)\.com$/i.test(h)) return 'myworkdayjobs.com';
    if (/\.eightfold\.ai$/i.test(h)) return 'eightfold.ai';
    if (/\.breezy\.hr$/i.test(h)) return 'breezy.hr';
    return h;
  }

  // Run fn when this host's turn comes, at least intervalMs after the previous request finished.
  function schedule(url, fn) {
    const h = host(url);
    let st = hostState.get(h);
    if (!st) {
      st = { chain: Promise.resolve(), lastAt: 0, intervalMs: minIntervalMs };
      hostState.set(h, st);
    }
    const run = st.chain.then(async () => {
      const wait = st.lastAt + st.intervalMs - Date.now();
      if (st.lastAt && wait > 0) await sleep(wait);
      try {
        const res = await fn();
        // After a 429 doubled the interval, ease back 10% per good response (never below the
        // configured minimum or the host's Crawl-delay).
        const floor = st.floorMs ?? minIntervalMs;
        if (res?.status && res.status !== 429 && st.intervalMs > floor) st.intervalMs = Math.max(floor, Math.round(st.intervalMs * 0.9));
        return res;
      } finally {
        st.lastAt = Date.now();
      }
    });
    st.chain = run.catch(() => {});
    return run;
  }

  async function rawFetch(url, init) {
    stats.requests++;
    return fetchImpl(url, {
      ...init,
      redirect: 'manual',
      credentials: 'omit',
      headers: { 'User-Agent': userAgent, ...(init.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function loadRobots(origin) {
    if (!robotsCache.has(origin)) {
      const p = (async () => {
        const url = `${origin}/robots.txt`;
        try {
          let res = await schedule(url, () => rawFetch(url, { method: 'GET' }));
          // A rate-limited robots.txt is asked again after the usual pause.
          for (let attempt = 0; res.status === 429 && attempt < maxRetries; attempt++) {
            stats.retries++;
            await sleep(backoffMs(attempt, res));
            res = await schedule(url, () => rawFetch(url, { method: 'GET' }));
          }
          if (res.status >= 200 && res.status < 300) {
            return { parsed: parseRobots(await res.text()), policy: 'file' };
          }
          // 429 is "slow down", not "there is no robots.txt": the origin stays closed for this run.
          if (res.status >= 300 && res.status < 500 && res.status !== 429) {
            // RFC 9309: robots.txt "unavailable" (4xx) means no restrictions.
            return { parsed: null, policy: 'allow-all' };
          }
          logger.warn('robots.txt unreachable, treating origin as disallowed', { origin, status: res.status });
          return { parsed: null, policy: 'deny-all' };
        } catch (err) {
          logger.warn('robots.txt fetch failed, treating origin as disallowed', { origin, err });
          return { parsed: null, policy: 'deny-all' };
        }
      })();
      robotsCache.set(origin, p);
    }
    return robotsCache.get(origin);
  }

  async function assertAllowed(url, { method = 'GET', headers = {} } = {}) {
    if (!respectRobots) return;
    const u = new URL(url);
    if (robotsExceptions.some((x) => robotsExceptionApplies(x, u, method, headers))) return;
    const robots = await loadRobots(u.origin);
    if (robots.policy === 'allow-all') return;
    if (robots.policy === 'deny-all') {
      stats.robotsBlocked++;
      throw new RobotsDisallowedError(url, 'robots.txt unreachable');
    }
    const verdict = checkRobots(robots.parsed, userAgent, u.pathname + u.search);
    if (verdict.crawlDelay != null) {
      const key = host(url);
      if (!hostState.has(key)) hostState.set(key, { chain: Promise.resolve(), lastAt: 0, intervalMs: minIntervalMs });
      const st = hostState.get(key);
      st.floorMs = Math.max(minIntervalMs, Math.min(verdict.crawlDelay * 1000, maxCrawlDelayMs));
      st.intervalMs = Math.max(st.intervalMs, st.floorMs);
    }
    if (!verdict.allowed) {
      stats.robotsBlocked++;
      throw new RobotsDisallowedError(url, verdict.rule);
    }
  }

  function backoffMs(attempt, res) {
    const retryAfter = res?.headers?.get?.('retry-after');
    if (retryAfter && /^\d+$/.test(retryAfter)) return Math.min(Number(retryAfter) * 1000, 60000);
    // Rate limiting (429) needs a real pause; transient 5xx and network errors recover faster.
    const base = (res?.status === 429 ? 5000 : 500) * 2 ** attempt;
    return base + Math.floor(random() * base * 0.5);
  }

  /**
   * Fetch a URL politely. Returns { status, url (final), headers, text }.
   * Throws HttpError for non-2xx after retries, RobotsDisallowedError when blocked.
   */
  async function request(url, { method = 'GET', headers: givenHeaders = {}, body, maxRedirects = 5, allowUrl = null } = {}) {
    let headers = givenHeaders;
    let current = url;
    let currentMethod = method;
    let currentBody = body;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      // allowUrl (posting checks): refuse a hop to an address that is not public, robots.txt included.
      if (allowUrl && !(await allowUrl(current))) throw Object.assign(new Error(`refused address ${current}`), { code: 'ADDRESS_REFUSED', url: current });
      await assertAllowed(current, { method: currentMethod, headers });
      let res;
      for (let attempt = 0; ; attempt++) {
        try {
          res = await schedule(current, () => rawFetch(current, { method: currentMethod, headers, body: currentBody }));
        } catch (err) {
          if (attempt < maxRetries) {
            stats.retries++;
            const wait = backoffMs(attempt);
            logger.debug('network error, retrying', { url: current, attempt, waitMs: wait, err });
            await sleep(wait);
            continue;
          }
          stats.errors++;
          throw err;
        }
        if (res.status === 429) {
          // Back off the whole queue, not just this request: double the host's interval (max 10 s).
          const st = hostState.get(host(current));
          if (st) st.intervalMs = Math.min(Math.max(st.intervalMs * 2, 1000), maxCrawlDelayMs);
          stats.rateLimited = (stats.rateLimited || 0) + 1;
        }
        if (RETRYABLE_STATUS.has(res.status) && attempt < maxRetries) {
          stats.retries++;
          const wait = backoffMs(attempt, res);
          logger.debug('retryable status, retrying', { url: current, status: res.status, attempt, waitMs: wait });
          await sleep(wait);
          continue;
        }
        break;
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = new URL(res.headers.get('location'), current).toString();
        logger.debug('redirect', { from: current, to: next, status: res.status });
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        // A key that unlocks a robots.txt exception never follows a redirect to another origin.
        if (new URL(next).origin !== new URL(current).origin && robotsExceptions.length) {
          const drop = new Set(robotsExceptions.map((x) => String(x.header || '').toLowerCase()));
          headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !drop.has(k.toLowerCase())));
        }
        current = next;
        continue;
      }

      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel?.().catch(() => {});
        stats.errors++;
        throw new HttpError(res.status, current);
      }
      let buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw new HttpError(413, current, `Response over ${maxBytes} bytes for ${current}`);
      // Sitemaps are often served as .xml.gz files (gzip payload, not Content-Encoding).
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: maxBytes * 4 });
      return { status: res.status, url: current, headers: res.headers, text: buf.toString('utf8') };
    }
    stats.errors++;
    throw new HttpError(310, url, `Too many redirects for ${url}`);
  }

  async function getJson(url, opts = {}) {
    const r = await request(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
    return JSON.parse(r.text);
  }

  async function postJson(url, payload, opts = {}) {
    const r = await request(url, {
      ...opts,
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    return JSON.parse(r.text);
  }

  /** Sitemap URLs declared in an origin's robots.txt (empty when none or no robots.txt). */
  async function robotsSitemaps(origin) {
    const robots = await loadRobots(new URL(origin).origin);
    return robots.parsed?.sitemaps || [];
  }

  return { request, getJson, postJson, robotsSitemaps, stats, userAgent };
}
