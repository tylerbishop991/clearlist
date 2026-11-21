// Greenhouse public Job Board API: https://developers.greenhouse.io/job-board.html
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'greenhouse';

export function feedUrl(token) {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;
}

export function parse(raw, { boardKey, company }) {
  return mapJobs(raw?.jobs, (j) =>
    makeJob({
      ats,
      boardKey,
      externalId: j.id,
      company,
      title: j.title,
      location: j.location?.name,
      url: j.absolute_url,
      postedAt: j.first_published || j.updated_at,
      description: j.content,
      department: j.departments?.[0]?.name,
    })
  );
}

export async function fetchJobs(boardKey, { http, company }) {
  const raw = await http.getJson(feedUrl(boardKey));
  return { jobs: parse(raw, { boardKey, company }), total: raw?.jobs?.length ?? 0 };
}
