// Rippling ATS job boards: https://ats.rippling.com/<board>/jobs?page=N. robots.txt allows everything
// but /internal/. Each page embeds its postings (20 a page) in the Next.js data, in the "job-posts"
// query, so the board is read page by page up to maxPages; a read that stops early or is cut short
// says so (complete: false). The list has no descriptions, so relevant postings that could be
// eligible get their page read too (the description and created date are embedded there).
import { makeJob, mapJobs } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';
import { allForeign, applyCountries, placeText } from './places.js';

export const ats = 'rippling';

export function pageUrl(board, page = 0) {
  return `https://ats.rippling.com/${encodeURIComponent(board)}/jobs?page=${page}`;
}

function nextData(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

/** The postings block of one board page: { items, page, totalPages, totalItems }, or null. */
export function pageData(html) {
  const queries = nextData(html)?.props?.pageProps?.dehydratedState?.queries || [];
  const q = queries.find((x) => Array.isArray(x?.queryKey) && x.queryKey.includes('job-posts'));
  const data = q?.state?.data;
  return data && Array.isArray(data.items) ? data : null;
}

/** A posting page's description (all its HTML parts) and created date. */
export function postingDetail(html) {
  const jp = nextData(html)?.props?.pageProps?.apiData?.jobPost;
  if (!jp) return null;
  const d = jp.description;
  const text = typeof d === 'string' ? d : d && typeof d === 'object' ? Object.values(d).filter((v) => typeof v === 'string').join('\n') : '';
  return { description: text, postedAt: jp.createdOn || null };
}

const placeOf = (l) => placeText({ city: l?.city, region: l?.stateCode || l?.state, country: l?.country, countryCode: l?.countryCode }) || l?.name || '';

export function parse(items, { boardKey, company, details = new Map() }) {
  return mapJobs(items || [], (j) => {
    const d = details.get(j.id);
    const job = makeJob({
      ats,
      boardKey,
      externalId: j.id,
      company,
      title: j.name,
      location: [...new Set((j.locations || []).map(placeOf).filter(Boolean))].join('; '),
      isRemote: (j.locations || []).some((l) => l?.workplaceType === 'REMOTE'),
      url: j.url,
      postedAt: d?.postedAt || null,
      description: d?.description || null,
      department: j.department?.name,
      employmentType: null,
    });
    return applyCountries(job, (j.locations || []).map((l) => l?.countryCode));
  });
}

export async function fetchJobs(boardKey, { http, company, logger, maxPages = 10, maxDetails = 25 }) {
  const byId = new Map();
  let total = null;
  let pages = 1;
  let cut = false;
  for (let page = 0; page < pages; page++) {
    if (page >= maxPages) { cut = true; break; }
    const data = pageData((await http.request(pageUrl(boardKey, page), { headers: { Accept: 'text/html' } })).text);
    if (!data) {
      if (page === 0) { const err = new Error(`no job list on the Rippling board ${boardKey}`); err.code = 'NO_JOBS_DATA'; throw err; }
      cut = true;
      break;
    }
    for (const it of data.items) if (it?.id) byId.set(it.id, it);
    total = Number(data.totalItems);
    pages = Number(data.totalPages) || 1;
  }
  const items = [...byId.values()];
  const details = new Map();
  for (const j of items) {
    if (details.size >= maxDetails) break;
    if (classifyRole(j.name || '').excluded || allForeign((j.locations || []).map((l) => l?.countryCode)) || !mightBeEligible((j.locations || []).map(placeOf).join('; '))) continue;
    try {
      const d = postingDetail((await http.request(j.url, { headers: { Accept: 'text/html' } })).text);
      if (d) details.set(j.id, d);
    } catch (err) {
      logger?.debug('rippling posting page failed, keeping list data only', { url: j.url, err });
    }
  }
  const jobs = parse(items, { boardKey, company, details });
  // Complete only when every page was read and the distinct postings match the board's own count.
  const complete = !cut && Number.isFinite(total) && items.length === total && jobs.length > 0 === items.length > 0;
  return { jobs, total: Number.isFinite(total) ? total : items.length, complete };
}
