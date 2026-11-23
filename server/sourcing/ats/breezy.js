// Breezy HR public job list: https://<company>.breezy.hr/json (robots.txt allows it; one request
// returns every open posting). The list has no descriptions, so each relevant posting that could
// be eligible gets its page read for the JobPosting markup (description and posted date).
import { makeJob, mapJobs } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';
import { extractJobPostings, jobPostingFields } from './jsonld.js';
import { allForeign, applyCountries, placeText } from './places.js';

export const ats = 'breezy';

export function feedUrl(company) {
  return `https://${encodeURIComponent(company)}.breezy.hr/json`;
}

const placeOf = (l) => (l ? placeText({ city: l.city, region: l.state?.id || l.state?.name, country: l.country?.name, countryCode: l.country?.id }) || l.name || '' : '');
const locsOf = (j) => (j.locations?.length ? j.locations : [j.location]).filter(Boolean);

export function parse(raw, { boardKey, company, details = new Map() }) {
  if (!Array.isArray(raw)) throw new Error(`Breezy board ${boardKey} returned no job list`);
  return mapJobs(raw, (j) => {
    const locs = locsOf(j);
    const remote = locs.some((l) => l.is_remote);
    const d = details.get(j.id);
    const job = makeJob({
      ats,
      boardKey,
      externalId: j.id,
      company,
      title: j.name,
      location: [...new Set(locs.map(placeOf).filter(Boolean))].join('; ') || (remote ? 'Remote' : ''),
      isRemote: remote,
      url: j.url,
      postedAt: j.published_date || d?.datePosted,
      description: d?.description || null,
      department: j.department,
      employmentType: j.type?.name,
    });
    return applyCountries(job, locs.map((l) => l.country?.id));
  });
}

export async function fetchJobs(boardKey, { http, company, logger, maxDetails = 25 }) {
  const raw = await http.getJson(feedUrl(boardKey));
  if (!Array.isArray(raw)) throw new Error(`Breezy board ${boardKey} returned no job list`);
  const details = new Map();
  for (const j of raw) {
    if (details.size >= maxDetails) break;
    if (classifyRole(j.name).excluded || allForeign(locsOf(j).map((l) => l.country?.id)) || !mightBeEligible(locsOf(j).map(placeOf).join('; '))) continue;
    try {
      const [p] = extractJobPostings((await http.request(j.url, { headers: { Accept: 'text/html' } })).text);
      if (p) details.set(j.id, jobPostingFields(p));
    } catch (err) {
      logger?.debug('breezy posting page failed, keeping list data only', { url: j.url, err });
    }
  }
  const jobs = parse(raw, { boardKey, company, details });
  // A list whose postings could not be read at all is not proof the board is empty.
  return { jobs, total: raw.length, complete: jobs.length > 0 || raw.length === 0 };
}
