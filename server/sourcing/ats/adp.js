// ADP Workforce Now career centers: the public staffing API the career-center page calls.
// boardKey is the career-center "cid" (a GUID), optionally "cid|ccId".
import { makeJob, toRejection } from '../normalize.js';
import { classifyRole, mightBeEligible } from '../classify.js';

export const ats = 'adp';

const BASE = 'https://workforcenow.adp.com/mascsr/default/careercenter/public/events/staffing/v1/job-requisitions';

export function splitBoardKey(boardKey) {
  const [cid, ccId = '19000101_000001'] = String(boardKey).split('|');
  if (!/^[0-9a-f-]{36}$/i.test(cid)) throw new Error(`bad ADP board key "${boardKey}"`);
  return { cid, ccId };
}

export function listUrl(boardKey, skip = 0, top = 100) {
  const { cid, ccId } = splitBoardKey(boardKey);
  return `${BASE}?cid=${cid}&ccId=${ccId}&lang=en_US&locale=en_US&%24top=${top}&%24skip=${skip}`;
}

export function detailUrl(boardKey, itemId) {
  const { cid, ccId } = splitBoardKey(boardKey);
  return `${BASE}/${encodeURIComponent(itemId)}?cid=${cid}&ccId=${ccId}&lang=en_US&locale=en_US`;
}

export function publicUrl(boardKey, itemId) {
  const { cid, ccId } = splitBoardKey(boardKey);
  return `https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=${cid}&ccId=${ccId}&jobId=${encodeURIComponent(itemId)}&lang=en_US`;
}

export function locationText(req) {
  return (req.requisitionLocations || [])
    .map((l) => {
      const a = l.address || {};
      const parts = [a.cityName, a.countrySubdivisionLevel1?.codeValue, a.country?.codeValue].filter(Boolean);
      return parts.length ? parts.join(', ') : l.nameCode?.shortName;
    })
    .filter(Boolean)
    .join('; ');
}

export function toJob(req, detail, { boardKey, company }) {
  const loc = locationText(req);
  return makeJob({
    ats,
    boardKey,
    externalId: req.itemID,
    company,
    title: req.requisitionTitle,
    location: loc,
    isRemote: /remote/i.test(loc) || /remote/i.test(req.requisitionTitle || ''),
    url: publicUrl(boardKey, req.itemID),
    postedAt: req.postDate,
    description: detail?.requisitionDescription,
  });
}

export async function fetchJobs(boardKey, { http, company, logger, maxPages = 10, maxDetails = 40 }) {
  const reqs = [];
  let total = 0;
  for (let page = 0; page < maxPages; page++) {
    const raw = await http.getJson(listUrl(boardKey, page * 100));
    total = raw?.meta?.totalNumber ?? total;
    const list = raw?.jobRequisitions || [];
    reqs.push(...list);
    if (list.length < 100 || reqs.length >= total) break;
  }
  const jobs = [];
  let details = 0;
  for (const req of reqs.filter((r) => classifyRole(r.requisitionTitle).family)) {
    let detail = null;
    if (details < maxDetails && mightBeEligible(locationText(req))) {
      details++;
      try {
        detail = await http.getJson(detailUrl(boardKey, req.itemID));
      } catch (err) {
        logger?.debug('adp detail failed', { id: req.itemID, err });
      }
    }
    jobs.push(toJob(req, detail, { boardKey, company }));
  }
  const rejected = reqs.filter((r) => !classifyRole(r.requisitionTitle).family)
    .map((r) => toRejection({ externalId: r.itemID, title: r.requisitionTitle, location: locationText(r), url: publicUrl(boardKey, r.itemID) }));
  return { jobs, total: Math.max(total, reqs.length), rejected, coverage: 'partial', observedIds: reqs.map((r) => r.itemID) };
}
