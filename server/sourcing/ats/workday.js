// Workday candidate-experience (CXS) endpoints, the same public JSON the careers site loads.
// boardKey is "tenant|wdN|site", e.g. "copart|wd12|Copart".
//
// Workday has no "list everything" call, so we search a fixed set of role keywords,
// keep titles that classify into a target family, then fetch details only for those.
import { makeJob, toRejection } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';

export const ats = 'workday';

// Each query costs a request against Workday's shared rate limit, so keep the list short and broad.
export const DEFAULT_QUERIES = ['support', 'QA', 'test', 'devops', 'reliability', 'systems', 'help desk'];

export function splitBoardKey(boardKey) {
  const [tenant, wd, site] = String(boardKey).split('|');
  if (!tenant || !wd || !site) throw new Error(`bad Workday board key "${boardKey}"`);
  return { tenant, wd, site, host: `${tenant}.${wd}.myworkdayjobs.com` };
}

export function listUrl(boardKey) {
  const { tenant, site, host } = splitBoardKey(boardKey);
  return `https://${host}/wday/cxs/${tenant}/${site}/jobs`;
}

export function detailUrl(boardKey, externalPath) {
  const { tenant, site, host } = splitBoardKey(boardKey);
  return `https://${host}/wday/cxs/${tenant}/${site}${externalPath}`;
}

export function publicUrl(boardKey, externalPath) {
  const { site, host } = splitBoardKey(boardKey);
  return `https://${host}/${site}${externalPath}`;
}

/** "Posted 3 Days Ago" -> ISO date relative to `now`; "30+" is treated as 30. */
export function parsePostedOn(text, now = new Date()) {
  const t = String(text || '').toLowerCase();
  let days = null;
  if (/today/.test(t)) days = 0;
  else if (/yesterday/.test(t)) days = 1;
  else {
    const m = t.match(/(\d+)\+?\s*days?/);
    if (m) days = Number(m[1]);
  }
  if (days == null) return null;
  const d = new Date(now.getTime() - days * 86400000);
  return d.toISOString().slice(0, 10);
}

// Workday names one posting differently by source: the detail's jobReqId ("REQ_25_27687"), the
// search's first bullet field (sometimes a location, not an id), and the URL slug's tail ("27687",
// or "R-2026-50530-1" when the slug was made unique). Only id-looking values are used, and every
// form a posting can take is listed as an alias so a later read finds the stored row.
const looksId = (v) => typeof v === 'string' && v.length <= 40 && /\d/.test(v) && !/[\s,()]/.test(v);
export function idAliases(externalPath, ...ids) {
  const out = new Set(ids.filter(looksId));
  const tail = String(externalPath || '').split('/').pop() || '';
  const parts = tail.split('_');
  for (let i = 1; i < parts.length; i++) {
    const id = parts.slice(i).join('_');
    if (looksId(id)) { out.add(id); out.add(id.replace(/-\d{1,2}$/, '')); }
  }
  return [...out].filter(looksId);
}

/** Parse a list page into lightweight stubs (no description yet). */
export function parseList(raw) {
  return (raw?.jobPostings || [])
    .filter((p) => p?.title && p?.externalPath)
    .map((p) => ({ title: p.title, externalPath: p.externalPath, locationsText: p.locationsText || '', postedOn: p.postedOn || '', reqId: (p.bulletFields || []).find(looksId) || idAliases(p.externalPath).at(-1) || null }));
}

/** Turn a stub plus (optional) detail response into a normalized job. */
export function parseDetail(stub, detailRaw, { boardKey, company, now }) {
  const info = detailRaw?.jobPostingInfo || {};
  const locs = [info.location || stub.locationsText, ...(info.additionalLocations || [])].filter(Boolean);
  // Workday site names ("DLF CYBERCITY 12B") often omit the country; the detail carries it.
  const country = info.country?.descriptor;
  if (country && !/united states/i.test(country)) locs[0] = `${locs[0] || ''}, ${country}`;
  const remoteType = String(info.remoteType || '');
  const job = makeJob({
    ats,
    boardKey,
    externalId: (looksId(info.jobReqId) && info.jobReqId) || stub.reqId || stub.externalPath,
    company,
    title: info.title || stub.title,
    location: locs.join('; '),
    isRemote: /remote/i.test(remoteType),
    url: info.externalUrl || publicUrl(boardKey, stub.externalPath),
    postedAt: info.startDate || parsePostedOn(info.postedOn || stub.postedOn, now),
    description: info.jobDescription,
    employmentType: info.timeType,
  });
  // Without the detail, the location is only the first city in the URL and there is no
  // description, so the store keeps what an earlier full read found.
  job.listOnly = !detailRaw?.jobPostingInfo;
  return job;
}

export function sitemapUrl(boardKey) {
  const { site, host } = splitBoardKey(boardKey);
  return `https://${host}/${site}/siteMap.xml`;
}

/** Stubs from the board's sitemap: ".../<site>/job/<Location-Slug>/<Title-Slug>_<ReqId>". */
export function parseSitemapStubs(xml, boardKey) {
  const { site } = splitBoardKey(boardKey);
  const words = (s) => decodeURIComponent(s).replace(/-+/g, ' ').replace(/\s+/g, ' ').trim();
  const out = [];
  for (const m of String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)) {
    let u;
    try {
      u = new URL(m[1].trim());
    } catch {
      continue;
    }
    const idx = u.pathname.indexOf(`/${site}/job/`);
    if (idx < 0) continue;
    const externalPath = u.pathname.slice(idx + site.length + 1);
    const [, , locSlug, titleSlug] = externalPath.split('/');
    if (!titleSlug) continue;
    const us = titleSlug.lastIndexOf('_');
    out.push({
      title: words(us > 0 ? titleSlug.slice(0, us) : titleSlug),
      externalPath,
      locationsText: words(locSlug || ''),
      postedOn: '',
      reqId: us > 0 && looksId(titleSlug.slice(us + 1)) ? titleSlug.slice(us + 1) : null,
    });
  }
  return out;
}

// Tenants read only from their public sitemap and posting pages (employer-sites.js), whoever
// suggests the board: careers discovery, the job feed or the board finder.
const SITEMAP_ONLY_TENANTS = new Set(['methodisthealthsystem']);

export async function fetchJobs(boardKey, { http, company, logger, queries, pageSize = 20, maxPages, maxDetails = 25, now = new Date() }) {
  if (SITEMAP_ONLY_TENANTS.has(splitBoardKey(boardKey).tenant.toLowerCase())) {
    throw new Error(`${boardKey} is read from its public sitemap only, not through Workday's JSON`);
  }
  const stubs = new Map();
  let searched = 0;
  // The sitemap lists the whole board in one request, which matters because Workday rate-limits
  // clients across all tenants. With it, a few searches only top up anything it misses.
  let fromSitemap = 0;
  try {
    for (const s of parseSitemapStubs((await http.request(sitemapUrl(boardKey), { headers: { Accept: 'application/xml' } })).text, boardKey)) {
      stubs.set(s.externalPath, s);
      fromSitemap++;
    }
  } catch (err) {
    logger?.debug('workday sitemap unavailable, using search only', { boardKey, err });
  }
  queries ||= fromSitemap ? ['support'] : DEFAULT_QUERIES;
  maxPages ||= fromSitemap ? 1 : 2;
  for (const q of queries) {
    for (let page = 0; page < maxPages; page++) {
      const raw = await http.postJson(listUrl(boardKey), { appliedFacets: {}, limit: pageSize, offset: page * pageSize, searchText: q });
      searched++;
      const list = parseList(raw);
      // Search results carry the real title and posting age, so they replace sitemap stubs.
      for (const s of list) stubs.set(s.externalPath, s);
      if (list.length < pageSize || (page + 1) * pageSize >= (raw?.total ?? 0)) break;
    }
  }

  const relevant = [...stubs.values()].filter((s) => !classifyRole(s.title).excluded);
  const jobs = [];
  let details = 0;
  for (const s of relevant) {
    let detail = null;
    // Details cost a request each: only for jobs that could be eligible, and only up to the cap.
    if (mightBeEligible(s.locationsText) && details < maxDetails) {
      details++;
      try {
        detail = await http.getJson(detailUrl(boardKey, s.externalPath));
      } catch (err) {
        logger?.warn('workday detail fetch failed, keeping list data only', { boardKey, path: s.externalPath, err });
      }
    }
    const job = parseDetail(s, detail, { boardKey, company, now });
    job.aliases = idAliases(s.externalPath, detail?.jobPostingInfo?.jobReqId, s.reqId, job.externalId);
    jobs.push(job);
  }
  if (details >= maxDetails) logger?.warn('workday detail cap reached', { boardKey, relevant: relevant.length, maxDetails });
  const rejected = [...stubs.values()].filter((s) => classifyRole(s.title).excluded)
    .map((s) => ({ ...toRejection({ externalId: s.reqId || s.externalPath, title: s.title, location: s.locationsText, url: publicUrl(boardKey, s.externalPath) }), aliases: idAliases(s.externalPath, s.reqId) }));
  // Searches return only their top results, so only a sitemap read lists the whole board.
  return { jobs, total: stubs.size, searched, rejected, complete: fromSitemap > 0 };
}
