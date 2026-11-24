// Workable public widget API: https://apply.workable.com/api/v1/widget/accounts/<account>?details=true
// (apply.workable.com robots.txt allows all; one request returns every open posting). A posting with
// several locations is listed once per location under the same shortcode: they are merged.
import { makeJob } from '../normalize.js';
import { applyCountries, placeText } from './places.js';

export const ats = 'workable';

export function feedUrl(account) {
  return `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(account)}?details=true`;
}

const locsOf = (j) => (j.locations?.length ? j.locations : [{ city: j.city, region: j.state, country: j.country, countryCode: j.country === 'United States' ? 'US' : null }]);

export function parse(raw, { boardKey, company }) {
  if (!Array.isArray(raw?.jobs)) throw new Error(`Workable account ${boardKey} returned no job list`);
  const byCode = new Map();
  for (const j of raw.jobs) {
    if (!j?.shortcode || !j.title) continue;
    const g = byCode.get(j.shortcode);
    if (g) g.locs.push(...locsOf(j));
    else byCode.set(j.shortcode, { j, locs: [...locsOf(j)] });
  }
  const out = [];
  for (const { j, locs } of byCode.values()) {
    try {
      const job = makeJob({
        ats,
        boardKey,
        externalId: j.shortcode,
        company,
        title: j.title,
        location: [...new Set(locs.map((l) => placeText({ city: l.city, region: l.region || l.state, country: l.country, countryCode: l.countryCode })).filter(Boolean))].join('; '),
        isRemote: Boolean(j.telecommuting),
        url: j.url || j.application_url,
        postedAt: j.published_on || j.created_at,
        description: j.description || null,
        department: j.department,
        employmentType: j.employment_type,
      });
      out.push(applyCountries(job, locs.map((l) => l.countryCode)));
    } catch { /* a posting without a title or link is skipped */ }
  }
  return out;
}

export async function fetchJobs(boardKey, { http, company }) {
  const jobs = parse(await http.getJson(feedUrl(boardKey)), { boardKey, company });
  return { jobs, total: jobs.length, complete: true };
}
