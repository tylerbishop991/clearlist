// Adapter registry. Each adapter exposes: ats, fetchJobs(boardKey, ctx) -> { jobs, total }.
import * as greenhouse from './greenhouse.js';
import * as lever from './lever.js';
import * as ashby from './ashby.js';
import * as workday from './workday.js';
import * as oracle from './oracle.js';
import * as eightfold from './eightfold.js';
import * as jobvite from './jobvite.js';
import * as sitemap from './sitemap.js';
import * as adp from './adp.js';
import * as breezy from './breezy.js';
import * as workable from './workable.js';
import * as rippling from './rippling.js';

export const ADAPTERS = { greenhouse, lever, ashby, workday, oracle_hcm: oracle, eightfold, jobvite, sitemap, adp, breezy, workable, rippling };

export function getAdapter(ats) {
  return ADAPTERS[ats] || null;
}

export { detectFromUrl, detectFromHtml, SUPPORTED_ATS, UNSUPPORTED_REASON } from './detect.js';
