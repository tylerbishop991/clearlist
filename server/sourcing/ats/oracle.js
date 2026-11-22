// Oracle Recruiting Cloud (Fusion HCM) candidate-experience REST API, the public JSON the
// employer's own careers site calls. boardKey is "host|siteNumber" (siteNumber may be empty,
// in which case the common site numbers are tried).
import { makeJob, toRejection } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';

export const ats = 'oracle_hcm';

export const DEFAULT_QUERIES = ['support', 'QA', 'quality assurance', 'test', 'reliability', 'devops', 'systems', 'help desk', 'network operations'];
const SITE_GUESSES = ['CX', 'CX_1', 'CX_1001', 'CX_2', 'CX_1002'];

export function splitBoardKey(boardKey) {
  const [host, site = ''] = String(boardKey).split('|');
  if (!host || !/oraclecloud\.com$/.test(host)) throw new Error(`bad Oracle board key "${boardKey}"`);
  return { host, site };
}

export function listUrl(host, site, keyword, offset = 0, limit = 25) {
  const finder = `findReqs;siteNumber=${site},limit=${limit},offset=${offset},keyword=${encodeURIComponent(keyword)},sortBy=POSTING_DATES_DESC`;
  return `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${finder}`;
}

export function detailUrl(host, site, id) {
  return `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${encodeURIComponent(id)}%22,siteNumber=${site}`;
}

export function publicUrl(host, site, id) {
  return `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/${id}`;
}

export function parseList(raw) {
  const item = raw?.items?.[0];
  return { total: item?.TotalJobsCount ?? 0, reqs: item?.requisitionList || [] };
}

export function toJob(req, detail, { boardKey, host, site, company }) {
  const d = detail?.items?.[0] || {};
  const locs = [req.PrimaryLocation, ...(req.secondaryLocations || []).map((l) => l.Name)].filter(Boolean);
  const workplace = String(req.WorkplaceType || d.WorkplaceType || '');
  return makeJob({
    ats,
    boardKey,
    externalId: req.Id,
    company,
    title: req.Title,
    location: locs.join('; '),
    isRemote: /remote/i.test(workplace),
    url: publicUrl(host, site, req.Id),
    postedAt: req.PostedDate,
    description: [d.ExternalDescriptionStr, d.ExternalResponsibilitiesStr, d.ExternalQualificationsStr].filter(Boolean).join('\n') || req.ShortDescriptionStr,
    employmentType: req.JobSchedule || d.JobSchedule,
  });
}

async function resolveSite(http, host, site) {
  if (site) return site;
  for (const guess of SITE_GUESSES) {
    try {
      const r = parseList(await http.getJson(listUrl(host, guess, 'a', 0, 1)));
      if (r.total > 0) return guess;
    } catch {}
  }
  throw new Error(`no Oracle candidate-experience site found on ${host}`);
}

export async function fetchJobs(boardKey, { http, company, logger, queries = DEFAULT_QUERIES, maxPages = 2, maxDetails = 60 }) {
  const { host, site: given } = splitBoardKey(boardKey);
  const site = await resolveSite(http, host, given);
  const reqs = new Map();
  let total = 0;
  for (const q of queries) {
    for (let page = 0; page < maxPages; page++) {
      const r = parseList(await http.getJson(listUrl(host, site, q, page * 25)));
      total = Math.max(total, r.total);
      for (const req of r.reqs) reqs.set(req.Id, req);
      if (r.reqs.length < 25) break;
    }
  }
  const relevant = [...reqs.values()].filter((r) => classifyRole(r.Title).family);
  const jobs = [];
  let details = 0;
  for (const req of relevant) {
    let detail = null;
    const locs = [req.PrimaryLocation, ...(req.secondaryLocations || []).map((l) => l.Name)].join('; ');
    if (mightBeEligible(locs, { isRemote: /remote/i.test(req.WorkplaceType || '') }) && details < maxDetails) {
      details++;
      try {
        detail = await http.getJson(detailUrl(host, site, req.Id));
      } catch (err) {
        logger?.warn('oracle detail fetch failed, keeping list data', { id: req.Id, err });
      }
    }
    const job = toJob(req, detail, { boardKey, host, site, company });
    // A short description on the list is not the detailed responsibilities/qualifications.
    const body = detail?.items?.[0];
    const sourceFitReady = [body?.ExternalDescriptionStr, body?.ExternalResponsibilitiesStr, body?.ExternalQualificationsStr]
      .some((part) => typeof part === 'string' && part.trim().length > 0);
    jobs.push({ ...job, sourceFitReady });
  }
  const rejected = [...reqs.values()].filter((r) => !classifyRole(r.Title).family)
    .map((r) => toRejection({ externalId: r.Id, title: r.Title, location: r.PrimaryLocation, url: publicUrl(host, site, r.Id) }));
  return { jobs, total: Math.max(total, reqs.size), rejected, coverage: 'partial', observedIds: [...reqs.keys()] };
}
