// ATS detection from URLs and careers-page HTML. Pure functions, no I/O.
//
// Each rule maps a URL to { ats, boardKey }. boardKey is whatever the adapter needs
// to address the board (a Greenhouse token, a Workday "tenant|wdN|site" triple, ...).
// "supported" means we have an adapter that reads a public, robots-allowed feed.

// Path segments without locale prefixes ("en-US", "en-GB", "en").
// Only language-region pairs ("en-US", "es-419", "zh-Hans") count as locales: a two-letter board
// name ("hp") stays a board name.
const boardSegs = (u) => u.pathname.split('/').filter((s) => s && !/^[a-z]{2}[-_]([a-z]{2,4}|\d{3})$/i.test(s));

const RULES = [
  {
    ats: 'greenhouse',
    test: (u) => /(^|\.)greenhouse\.io$/.test(u.hostname),
    board: (u) => {
      if (u.hostname === 'boards-api.greenhouse.io') return u.pathname.match(/\/v1\/boards\/([^/]+)/)?.[1] ?? null;
      const forParam = u.searchParams.get('for');
      if (forParam) return forParam;
      const seg = u.pathname.split('/').filter(Boolean)[0];
      return seg && !['embed', 'v1', 'jobs'].includes(seg) ? seg : null;
    },
  },
  {
    ats: 'lever',
    test: (u) => u.hostname === 'jobs.lever.co' || u.hostname === 'api.lever.co',
    board: (u) => {
      const segs = u.pathname.split('/').filter(Boolean);
      if (u.hostname === 'api.lever.co') return segs[0] === 'v0' && segs[1] === 'postings' ? segs[2] ?? null : null;
      return segs[0] ?? null;
    },
  },
  {
    ats: 'ashby',
    test: (u) => u.hostname === 'jobs.ashbyhq.com' || u.hostname === 'api.ashbyhq.com',
    board: (u) => {
      const segs = u.pathname.split('/').filter(Boolean);
      if (u.hostname === 'api.ashbyhq.com') return segs[0] === 'posting-api' && segs[1] === 'job-board' ? segs[2] ?? null : null;
      return segs[0] && segs[0] !== 'api' ? segs[0] : null;
    },
  },
  {
    ats: 'workday',
    test: (u) => /\.myworkdayjobs\.com$/.test(u.hostname) || /\.myworkdaysite\.com$/.test(u.hostname),
    board: (u) => {
      const m = u.hostname.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkday(?:jobs|site)\.com$/i);
      if (!m) return null;
      const segs = u.pathname.split('/').filter(Boolean);
      let site;
      if (segs[0] === 'wday' && segs[1] === 'cxs') site = segs[3];
      else site = /^[a-z]{2}-[A-Z]{2}$/.test(segs[0] || '') ? segs[1] : segs[0];
      if (!site || /^(job|details|refreshFacet|siteMap\.xml)$/i.test(site)) return null;
      return `${m[1].toLowerCase()}|${m[2].toLowerCase()}|${site}`;
    },
  },
  { ats: 'smartrecruiters', test: (u) => /(^|\.)smartrecruiters\.com$/.test(u.hostname), board: (u) => u.pathname.split('/').filter(Boolean)[0] ?? null },
  { ats: 'icims', test: (u) => /\.icims\.com$/.test(u.hostname), board: (u) => u.hostname.split('.')[0] },
  {
    ats: 'oracle_hcm',
    test: (u) => /\.oraclecloud\.com$/.test(u.hostname) && /CandidateExperience|hcmUI|hcmRestApi/i.test(u.pathname),
    board: (u) => `${u.hostname}|${u.pathname.match(/\/sites\/([A-Za-z0-9_]+)/)?.[1] || u.searchParams.get('siteNumber') || ''}`,
  },
  // Only the career-site hosts; rmkcdn/performancemanager hosts are shared CDN and login infrastructure.
  {
    ats: 'successfactors',
    test: (u) => /^career\d*\.successfactors\.(com|eu)$/.test(u.hostname) || u.hostname === 'jobs.sap.com',
    board: (u) => u.searchParams.get('company') || null,
  },
  { ats: 'taleo', test: (u) => /\.taleo\.net$/.test(u.hostname), board: (u) => u.hostname.split('.')[0] },
  { ats: 'eightfold', test: (u) => /\.eightfold\.ai$/.test(u.hostname), board: (u) => u.hostname.split('.')[0] },
  // Only jobs.jobvite.com/<company> pages carry a usable slug; app.jobvite.com widgets do not.
  { ats: 'jobvite', test: (u) => /(^|\.)jobvite\.com$/.test(u.hostname), board: (u) => (u.hostname === 'jobs.jobvite.com' ? u.pathname.split('/').filter(Boolean)[0] ?? null : null) },
  { ats: 'neogov', test: (u) => /(^|\.)governmentjobs\.com$/.test(u.hostname), board: (u) => u.pathname.match(/\/careers\/([^/]+)/)?.[1] ?? null },
  { ats: 'workable', test: (u) => u.hostname === 'apply.workable.com', board: (u) => { const s0 = u.pathname.split('/').filter(Boolean)[0]; return s0 && !['j', 'api'].includes(s0) ? s0.toLowerCase() : null; } },
  { ats: 'ultipro', test: (u) => /(^|\.)ultipro\.com$/.test(u.hostname) || /(^|\.)ukg\.net$/.test(u.hostname), board: (u) => u.hostname },
  {
    ats: 'adp',
    test: (u) => /(^|\.)adp\.com$/.test(u.hostname) && /recruit|careers|jobs/i.test(u.href),
    // Workforce Now career centers are addressed by their cid GUID; other ADP products are not supported.
    board: (u) => (u.hostname === 'workforcenow.adp.com' && /^[0-9a-f-]{36}$/i.test(u.searchParams.get('cid') || '') ? u.searchParams.get('cid').toLowerCase() : null),
  },
  { ats: 'brassring', test: (u) => /(^|\.)brassring\.com$/.test(u.hostname), board: (u) => u.searchParams.get('partnerid') || u.hostname },
  { ats: 'phenom', test: (u) => /(^|\.)phenompeople\.com$/.test(u.hostname), board: () => null },
  // Seen on DFW careers pages whose board was not recognised (Nov 2026): known systems, no adapter yet.
  { ats: 'paylocity', test: (u) => u.hostname === 'recruiting.paylocity.com', board: (u) => u.pathname.match(/\/Recruiting\/Jobs\/All\/([0-9a-f-]+)/i)?.[1] ?? null },
  { ats: 'dayforce', test: (u) => /(^|\.)dayforcehcm\.com$/.test(u.hostname) && /candidateportal/i.test(u.pathname), board: (u) => boardSegs(u).find((s) => !/^candidateportal$/i.test(s)) ?? null },
  { ats: 'breezy', test: (u) => /\.breezy\.hr$/.test(u.hostname) && !/^(assets|cdn|static|app|www|gallery|help|developer|marketing|attachments)(-cdn)?\./.test(u.hostname), board: (u) => u.hostname.split('.')[0] },
  { ats: 'rippling', test: (u) => /^ats\.(us\d\.)?rippling\.com$/.test(u.hostname), board: (u) => { const s = boardSegs(u)[0]; return s && !['api', 'internal'].includes(s) ? s.toLowerCase() : null; } },
  { ats: 'workstream', test: (u) => /(^|\.)workstream\.(us|is)$/.test(u.hostname) && /^\/j\//.test(u.pathname), board: () => null },
  { ats: 'jobappnetwork', test: (u) => /(^|\.)jobappnetwork\.com$/.test(u.hostname) && /^\/apply\//.test(u.pathname), board: (u) => boardSegs(u)[1] ?? null },
];

export const SUPPORTED_ATS = new Set(['greenhouse', 'lever', 'ashby', 'workday', 'oracle_hcm', 'eightfold', 'jobvite', 'sitemap', 'adp', 'breezy', 'workable', 'rippling']);

// Why the other ones are detected but not fetched (surfaced in run stats).
export const UNSUPPORTED_REASON = {
  smartrecruiters: 'public API is disallowed for generic crawlers by api.smartrecruiters.com/robots.txt',
  icims: 'every *.icims.com host disallows all crawling in robots.txt',
  successfactors: 'career*.successfactors.com disallows all crawling in robots.txt; employer career domains are read via their sitemap instead',
  taleo: 'no public JSON feed',
  ultipro: 'recruiting.ultipro.com robots.txt disallows the job-board data endpoints',
  neogov: 'governmentjobs.com disallows all crawling in robots.txt',
  adp: 'only ADP Workforce Now career centers (cid) are readable',
  brassring: 'no public JSON feed',
  phenom: 'front-end layer; the backing ATS must be found instead',
  paylocity: 'its public feed returned no postings for every DFW board tried (Nov 2026), so a reader could not be checked',
  dayforce: 'postings load through a private client API, not the page',
  workstream: 'adapter not built yet',
  jobappnetwork: 'adapter not built yet',
};

// Path segments that are static assets or app routes, never a company board.
const JUNK_BOARD_KEY = /^(_|assets?$|static$|cdn\d*$|css$|js$|images?$|fonts?$|favicon|robots\.txt$|sitemap|www$|vs-errors$|api$|app$|static-|talentnetwork$|search$|login$|users$|embed$|sign_in$|oauth)/i;

export function detectFromUrl(input) {
  let u;
  try {
    u = input instanceof URL ? input : new URL(String(input));
  } catch {
    return null;
  }
  for (const r of RULES) {
    if (!r.test(u)) continue;
    let boardKey = null;
    try {
      boardKey = r.board(u);
    } catch {
      boardKey = null;
    }
    if (boardKey && JUNK_BOARD_KEY.test(boardKey)) boardKey = null;
    if (boardKey) {
      try {
        boardKey = decodeURIComponent(boardKey);
      } catch {
        boardKey = null; // a malformed %-escape: no usable key
      }
    }
    return { ats: r.ats, boardKey: boardKey || null, supported: SUPPORTED_ATS.has(r.ats), url: u.toString() };
  }
  return null;
}

/** Every absolute or relative URL in href/src/action attributes plus bare absolute URLs in scripts. */
export function extractUrls(html, baseUrl) {
  const out = new Set();
  // Decode entity- and JSON-escaped quotes/ampersands first, so URLs embedded in inline JSON
  // stop at their closing quote instead of swallowing the rest of the blob.
  const text = String(html || '')
    .replace(/&quot;|&#34;|\\u0022/gi, '"')
    .replace(/\\u0026|&#038;|&#38;/gi, '&');
  for (const m of text.matchAll(/\b(?:href|src|action|data-url)\s*=\s*["']([^"']+)["']/gi)) {
    try {
      out.add(new URL(m[1].replace(/&amp;/g, '&'), baseUrl).toString());
    } catch {}
  }
  for (const m of text.matchAll(/https?:\\?\/\\?\/[^\s"'<>`)]+/g)) {
    try {
      out.add(new URL(m[0].replace(/\\\//g, '/').replace(/&amp;/g, '&')).toString());
    } catch {}
  }
  return [...out];
}

/**
 * Detect ATS boards referenced by a page. Returns unique detections, supported ones
 * with a board key first, ordered by how many times each board is referenced.
 */
export function detectFromHtml(html, baseUrl) {
  const counts = new Map();
  for (const url of [baseUrl, ...extractUrls(html, baseUrl)]) {
    const d = detectFromUrl(url);
    if (!d) continue;
    const k = `${d.ats}|${d.boardKey ?? ''}`;
    const prev = counts.get(k);
    if (prev) prev.hits++;
    else counts.set(k, { ...d, hits: 1 });
  }
  // A Phenom-hosted page has no board key; drop it when a real board was also found.
  let list = [...counts.values()];
  if (list.some((d) => d.boardKey)) list = list.filter((d) => d.boardKey);
  return list.sort((a, b) => Number(b.supported) - Number(a.supported) || Number(Boolean(b.boardKey)) - Number(Boolean(a.boardKey)) || b.hits - a.hits);
}
