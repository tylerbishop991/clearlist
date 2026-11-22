// Jobvite hosted careers pages (jobs.jobvite.com/<company>/jobs): server-rendered HTML.
// boardKey is the company slug. jobs.jobvite.com has no robots.txt (404), so crawling is unrestricted;
// we still rate-limit and only open detail pages for target-role titles.
import { makeJob, stripHtml, toRejection } from '../normalize.js';
import { classifyRole } from '../classify.js';

export const ats = 'jobvite';

const BASE = 'https://jobs.jobvite.com';
const strip = (s) => stripHtml(s).replace(/\s+/g, ' ').trim();

export function listUrl(slug, page = 0) {
  return `${BASE}/${encodeURIComponent(slug)}/jobs${page ? `?p=${page}` : ''}`;
}

export function parseList(html, slug) {
  const out = [];
  for (const m of String(html).matchAll(/<tr>\s*<td class="jv-job-list-name">([\s\S]*?)<\/td>\s*<td class="jv-job-list-location">([\s\S]*?)<\/td>/gi)) {
    const a = m[1].match(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    out.push({ path: a[1], id: a[1].split('/').filter(Boolean).pop(), title: strip(a[2]), location: strip(m[2]) });
  }
  return out.filter((j) => j.path.startsWith(`/${slug}/job/`));
}

export function parseDetail(html) {
  const s = String(html);
  const meta = s.match(/class="jv-job-detail-meta"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || '';
  const parts = meta.split(/<span class=['"]jv-inline-separator['"]><\/span>/i).map(strip).filter(Boolean);
  const desc = s.match(/class="jv-job-detail-description"[^>]*>([\s\S]*?)<div class="jv-job-detail-bottom-actions/i)?.[1] || '';
  return { department: parts.length > 1 ? parts[0] : null, location: parts[parts.length - 1] || null, description: desc };
}

export async function fetchJobs(slug, { http, company, logger, maxDetails = 60, maxListPages = 5 }) {
  const stubs = new Map();
  for (let page = 0; page < maxListPages; page++) {
    const list = parseList((await http.request(listUrl(slug, page))).text, slug);
    const before = stubs.size;
    for (const j of list) stubs.set(j.id, j);
    if (!list.length || stubs.size === before) break;
  }
  const relevant = [...stubs.values()].filter((j) => classifyRole(j.title).family);
  const jobs = [];
  for (const j of relevant.slice(0, maxDetails)) {
    let d = {};
    try {
      d = parseDetail((await http.request(BASE + j.path)).text);
    } catch (err) {
      logger?.debug('jobvite detail failed', { path: j.path, err });
    }
    jobs.push(
      makeJob({ ats, boardKey: slug, externalId: j.id, company, title: j.title, location: j.location || d.location, url: BASE + j.path, postedAt: null, description: d.description, department: d.department })
    );
  }
  const rejected = [...stubs.values()].filter((j) => !classifyRole(j.title).family)
    .map((j) => toRejection({ externalId: j.id, title: j.title, location: j.location, url: BASE + j.path }));
  const observedStubs = [...stubs.values()].map((j) => ({ externalId: j.id, title: j.title, location: j.location, url: BASE + j.path }));
  return { jobs, total: stubs.size, rejected, coverage: 'partial', observedStubs, observedIds: [...stubs.keys()] };
}
