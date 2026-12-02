// Greenhouse public Job Board API: https://developers.greenhouse.io/job-board.html
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'greenhouse';

// `content: false` leaves out the descriptions, for a quick look at what a board lists.
export function feedUrl(token, { content = true } = {}) {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=${content}`;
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

export async function fetchJobs(boardKey, { http, company, content = true }) {
  const raw = await http.getJson(feedUrl(boardKey, { content }));
  return { jobs: parse(raw, { boardKey, company }), total: raw?.jobs?.length ?? 0 };
}
