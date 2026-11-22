// Lever public Postings API: https://github.com/lever/postings-api
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'lever';

export function feedUrl(site) {
  return `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
}

export function parse(raw, { boardKey, company }) {
  if (!Array.isArray(raw)) return [];
  return mapJobs(raw, (j) => {
    const locs = j.categories?.allLocations?.length ? j.categories.allLocations.join('; ') : j.categories?.location;
    return makeJob({
      ats,
      boardKey,
      externalId: j.id,
      company,
      title: j.text,
      location: locs,
      isRemote: j.workplaceType === 'remote',
      url: j.hostedUrl,
      postedAt: j.createdAt,
      description: [j.descriptionPlain || j.description, ...(j.lists || []).map((l) => `${l.text}\n${l.content}`), j.additionalPlain].filter(Boolean).join('\n'),
      department: j.categories?.team,
      employmentType: j.categories?.commitment,
    });
  });
}

export async function fetchJobs(boardKey, { http, company }) {
  const raw = await http.getJson(feedUrl(boardKey));
  const posts = Array.isArray(raw) ? raw : [];
  return { jobs: parse(raw, { boardKey, company }), total: posts.length, observedIds: posts.map((j) => j?.id), coverage: 'unknown' };
}
