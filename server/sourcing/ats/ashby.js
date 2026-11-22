// Ashby public Job Posting API: https://developers.ashbyhq.com/docs/public-job-posting-api
// (The older jobs.ashbyhq.com GraphQL endpoint is under /api/, which that host's robots.txt disallows.)
import { makeJob, mapJobs } from '../normalize.js';

export const ats = 'ashby';

export function feedUrl(board) {
  return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`;
}

export function parse(raw, { boardKey, company }) {
  return mapJobs((raw?.jobs || []).filter((j) => j.isListed !== false), (j) =>
      makeJob({
        ats,
        boardKey,
        externalId: j.id,
        company,
        title: j.title,
        location: [j.location, ...(j.secondaryLocations || []).map((s) => s.location)].filter(Boolean).join('; '),
        isRemote: j.isRemote === true || j.workplaceType === 'Remote',
        url: j.jobUrl || j.applyUrl || `https://jobs.ashbyhq.com/${encodeURIComponent(boardKey)}/${j.id}`,
        postedAt: j.publishedAt,
        description: j.descriptionHtml || j.descriptionPlain,
        department: j.department,
        employmentType: j.employmentType,
      })
    );
}

export async function fetchJobs(boardKey, { http, company }) {
  const raw = await http.getJson(feedUrl(boardKey));
  const posts = Array.isArray(raw?.jobs) ? raw.jobs : [];
  return { jobs: parse(raw, { boardKey, company }), total: posts.length, observedIds: posts.filter((j) => j && j.isListed !== false).map((j) => j.id), coverage: 'unknown' };
}
