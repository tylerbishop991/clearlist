// Breezy HR public job list: https://<company>.breezy.hr/json (robots.txt allows it; one request
// returns every open posting, without descriptions).
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'breezy';

export function feedUrl(company) {
  return `https://${encodeURIComponent(company)}.breezy.hr/json`;
}

function placeOf(loc) {
  if (!loc) return '';
  if (loc.name) return loc.name;
  return [loc.city, loc.state?.id || loc.state?.name, loc.country?.id && loc.country.id !== 'US' ? loc.country.name : null].filter(Boolean).join(', ');
}

export function parse(raw, { boardKey, company }) {
  if (!Array.isArray(raw)) return [];
  return mapJobs(raw, (j) => {
    const locs = (j.locations?.length ? j.locations : [j.location]).map(placeOf).filter(Boolean);
    return makeJob({
      ats,
      boardKey,
      externalId: j.id,
      company,
      title: j.name,
      location: [...new Set(locs)].join('; '),
      isRemote: Boolean(j.location?.is_remote || j.locations?.some((l) => l?.is_remote)),
      url: j.url,
      postedAt: j.published_date,
      description: null,
      department: j.department,
      employmentType: j.type?.name,
    });
  });
}

export async function fetchJobs(boardKey, { http, company }) {
  const raw = await http.getJson(feedUrl(boardKey));
  return { jobs: parse(raw, { boardKey, company }), total: Array.isArray(raw) ? raw.length : 0, complete: true };
}
