// Eightfold careers API (/api/apply/v2/jobs), which the employer's careers site loads and which
// the tenant's robots.txt explicitly allows. boardKey is "tenant|domain", e.g. "fluor|fluor.com".
import { makeJob, toRejection } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';

export const ats = 'eightfold';

export const DEFAULT_QUERIES = ['support', 'QA', 'test', 'reliability', 'devops', 'systems administrator', 'help desk', 'network operations'];

export function splitBoardKey(boardKey) {
  const [tenant, domain] = String(boardKey).split('|');
  if (!tenant) throw new Error(`bad Eightfold board key "${boardKey}"`);
  return { tenant, domain: domain || `${tenant}.com` };
}

export function listUrl(boardKey, query, start = 0, num = 10) {
  const { tenant, domain } = splitBoardKey(boardKey);
  return `https://${tenant}.eightfold.ai/api/apply/v2/jobs?domain=${encodeURIComponent(domain)}&start=${start}&num=${num}&query=${encodeURIComponent(query)}&sort_by=relevance`;
}

export function detailUrl(boardKey, id) {
  const { tenant, domain } = splitBoardKey(boardKey);
  return `https://${tenant}.eightfold.ai/api/apply/v2/jobs/${encodeURIComponent(id)}?domain=${encodeURIComponent(domain)}`;
}

export function toJob(p, detail, { boardKey, company }) {
  const { tenant } = splitBoardKey(boardKey);
  return makeJob({
    ats,
    boardKey,
    externalId: p.ats_job_id || p.id,
    company,
    title: p.posting_name || p.name,
    location: (p.locations?.length ? p.locations : [p.location]).filter(Boolean).join('; '),
    isRemote: /remote/i.test(p.work_location_option || '') || /remote/i.test(p.location_flexibility || ''),
    url: p.canonicalPositionUrl || `https://${tenant}.eightfold.ai/careers/job/${p.id}`,
    postedAt: p.t_create ? p.t_create * 1000 : null,
    description: detail?.job_description || p.job_description,
    department: Array.isArray(p.department) ? p.department[0] : p.department,
  });
}

export async function fetchJobs(boardKey, { http, company, logger, queries = DEFAULT_QUERIES, maxPages = 3, maxDetails = 60 }) {
  const positions = new Map();
  let total = 0;
  for (const q of queries) {
    for (let page = 0; page < maxPages; page++) {
      const raw = await http.getJson(listUrl(boardKey, q, page * 10));
      total = Math.max(total, raw?.count ?? 0);
      const list = raw?.positions || [];
      for (const p of list) positions.set(p.id, p);
      if (list.length < 10) break;
    }
  }
  const relevant = [...positions.values()].filter((p) => classifyRole(p.posting_name || p.name).family);
  const jobs = [];
  let details = 0;
  for (const p of relevant) {
    let detail = null;
    const loc = (p.locations?.length ? p.locations : [p.location]).filter(Boolean).join('; ');
    if (!p.job_description && details < maxDetails && mightBeEligible(loc, { isRemote: /remote/i.test(p.work_location_option || '') })) {
      details++;
      try {
        detail = await http.getJson(detailUrl(boardKey, p.id));
      } catch (err) {
        logger?.debug('eightfold detail failed', { id: p.id, err });
      }
    }
    jobs.push(toJob(p, detail, { boardKey, company }));
  }
  const rejected = [...positions.values()].filter((p) => !classifyRole(p.posting_name || p.name).family)
    .map((p) => toRejection({ externalId: p.ats_job_id || p.id, title: p.posting_name || p.name, location: p.location, url: p.canonicalPositionUrl }));
  return { jobs, total: Math.max(total, positions.size), rejected, coverage: 'partial', observedIds: [...positions.values()].map((p) => p.ats_job_id || p.id) };
}
