// Workable public widget API: https://apply.workable.com/api/v1/widget/accounts/<account>?details=true
// (apply.workable.com robots.txt allows all; one request returns every open posting).
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'workable';

export function feedUrl(account) {
  return `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(account)}?details=true`;
}

const placeOf = (l) => [l?.city, l?.region || l?.state, l?.countryCode && l.countryCode !== 'US' ? l.country : null].filter(Boolean).join(', ');

export function parse(raw, { boardKey, company }) {
  const jobs = Array.isArray(raw?.jobs) ? raw.jobs : [];
  return mapJobs(jobs, (j) => {
    const locs = (j.locations?.length ? j.locations : [{ city: j.city, region: j.state, country: j.country, countryCode: j.country === 'United States' ? 'US' : null }]).map(placeOf).filter(Boolean);
    return makeJob({
      ats,
      boardKey,
      externalId: j.shortcode,
      company,
      title: j.title,
      location: [...new Set(locs)].join('; '),
      isRemote: Boolean(j.telecommuting),
      url: j.url || j.application_url,
      postedAt: j.published_on || j.created_at,
      description: j.description || null,
      department: j.department,
      employmentType: j.employment_type,
    });
  });
}

export async function fetchJobs(boardKey, { http, company }) {
  const raw = await http.getJson(feedUrl(boardKey));
  return { jobs: parse(raw, { boardKey, company }), total: Array.isArray(raw?.jobs) ? raw.jobs.length : 0, complete: true };
}
