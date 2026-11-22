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
  if (!Array.isArray(raw?.jobs)) throw new Error('Greenhouse inventory lacks a jobs array');
  const jobs = parse(raw, { boardKey, company });
  const observedIds = raw.jobs.filter((post) => Number.isSafeInteger(post?.id) && post.id > 0).map((post) => String(post.id));
  // This documented endpoint returns all public job posts in one response, identified by
  // post id (not internal_job_id). Unknown response/pagination shapes cannot prove absence.
  const complete = raw.meta?.total === raw.jobs.length && Object.keys(raw.meta).every((key) => key === 'total')
    && Object.keys(raw).every((key) => key === 'jobs' || key === 'meta')
    && new Set(observedIds).size === raw.jobs.length && !jobs.skipped;
  return { jobs, total: raw.jobs.length, coverage: complete ? 'complete' : 'partial', observedIds };
}
