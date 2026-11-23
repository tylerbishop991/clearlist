// Rippling ATS job boards: https://ats.rippling.com/<board>/jobs?page=N. robots.txt allows everything
// but /internal/. Each page embeds its postings (20 a page) in the Next.js data block, so the board
// is read page by page, up to maxPages; a read that stops early says so (complete: false).
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'rippling';

export function pageUrl(board, page = 0) {
  return `https://ats.rippling.com/${encodeURIComponent(board)}/jobs?page=${page}`;
}

/** The postings block of one board page: { items, page, totalPages, totalItems }, or null. */
export function pageData(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let next;
  try { next = JSON.parse(m[1]); } catch { return null; }
  const queries = next?.props?.pageProps?.dehydratedState?.queries || [];
  return queries.map((q) => q?.state?.data).find((d) => d && Array.isArray(d.items)) || null;
}

const placeOf = (l) => (l?.countryCode === 'US' || !l?.country ? [l?.city, l?.stateCode || l?.state] : [l?.city, l?.country]).filter(Boolean).join(', ') || l?.name || '';

export function parse(items, { boardKey, company }) {
  return mapJobs(items || [], (j) => makeJob({
    ats,
    boardKey,
    externalId: j.id,
    company,
    title: j.name,
    location: [...new Set((j.locations || []).map(placeOf).filter(Boolean))].join('; '),
    isRemote: (j.locations || []).some((l) => l?.workplaceType === 'REMOTE'),
    url: j.url,
    postedAt: null,
    description: null,
    department: j.department?.name,
    employmentType: null,
  }));
}

export async function fetchJobs(boardKey, { http, company, maxPages = 10 }) {
  const items = [];
  let total = 0;
  let pages = 1;
  for (let page = 0; page < Math.min(pages, maxPages); page++) {
    const data = pageData((await http.request(pageUrl(boardKey, page), { headers: { Accept: 'text/html' } })).text);
    if (!data) {
      if (page === 0) { const err = new Error(`no job list on the Rippling board ${boardKey}`); err.code = 'NO_JOBS_DATA'; throw err; }
      break;
    }
    items.push(...data.items);
    total = Number(data.totalItems) || items.length;
    pages = Number(data.totalPages) || 1;
  }
  return { jobs: parse(items, { boardKey, company }), total, complete: items.length >= total };
}
