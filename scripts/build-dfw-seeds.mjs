// Build data/seeds/dfw-employers.json automatically from public sources:
//   1. Wikipedia: DFW company list articles, "Companies based in <city>" categories (+ one level of
//      sub-categories) and the "Top employers" tables in DFW city articles. Each company is checked
//      against its own article infobox (website, headquarters, employees, defunct).
//   2. data/seeds/dfw-candidates.json, verified against SEC EDGAR filings.
//   3. data/seeds/national-boards.json: national employers whose public ATS boards the old harvester read.
// Usage: npm run seeds:build [-- --skip-wiki]   (Wikipedia pages are cached in data/cache/wikipedia for 30 days)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHttpClient } from '../server/sourcing/http.js';
import { createLogger } from '../server/sourcing/log.js';
import { buildSeed, edgarUrl, evaluateWikiCandidate, mergeSeeds, slugify } from '../server/sourcing/seeds.js';
import { createWikiFetcher, parseCategoryPage, parseListPage, parseTopEmployers, parseInfobox, domainOf } from '../server/sourcing/sources/wikipedia.js';
import { dataPath } from '../server/config.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedDir = path.join(root, 'data', 'seeds');
const { values } = parseArgs({ options: { 'skip-wiki': { type: 'boolean', default: false } } });

const logger = createLogger({ file: dataPath('logs', `seeds-${new Date().toISOString().slice(0, 10)}.jsonl`) });
const http = createHttpClient({ logger, minIntervalMs: 700 });
const checkedAt = new Date().toISOString();

const CITIES = ['Dallas', 'Fort Worth, Texas', 'Plano, Texas', 'Irving, Texas', 'Richardson, Texas', 'Frisco, Texas', 'Arlington, Texas',
  'Addison, Texas', 'Carrollton, Texas', 'Lewisville, Texas', 'McKinney, Texas', 'Allen, Texas', 'Southlake, Texas', 'Westlake, Texas',
  'Coppell, Texas', 'Denton, Texas', 'Grapevine, Texas', 'Farmers Branch, Texas', 'Garland, Texas', 'Grand Prairie, Texas',
  'Mesquite, Texas', 'Flower Mound, Texas', 'Mansfield, Texas', 'Rockwall, Texas', 'The Colony, Texas', 'Euless, Texas',
  'North Richland Hills, Texas', 'Keller, Texas', 'Rowlett, Texas', 'Wylie, Texas', 'Prosper, Texas', 'Roanoke, Texas'];
const CATEGORY_CITIES = ['Dallas', 'Fort Worth, Texas', 'Plano, Texas', 'Irving, Texas', 'Richardson, Texas', 'Frisco, Texas', 'Arlington, Texas',
  'Addison, Texas', 'Carrollton, Texas', 'Lewisville, Texas', 'McKinney, Texas', 'Allen, Texas', 'Southlake, Texas', 'Westlake, Texas',
  'Coppell, Texas', 'Denton, Texas', 'Grapevine, Texas', 'Farmers Branch, Texas', 'Garland, Texas', 'Grand Prairie, Texas', 'Mesquite, Texas'];
const LIST_PAGES = ['List_of_companies_in_the_Dallas–Fort_Worth_metroplex', 'List_of_companies_in_Dallas'];

async function wikipediaSeeds() {
  const fetchPage = createWikiFetcher({ http, cacheDir: dataPath('cache', 'wikipedia') });
  const titles = new Map(); // article -> { via: Set, cityEmployer?: { city, employees } }
  const note = (t, via, extra) => {
    const e = titles.get(t) || { via: new Set() };
    e.via.add(via);
    Object.assign(e, extra);
    titles.set(t, e);
  };
  const nameOnly = [];
  const safe = async (label, fn) => {
    try {
      return await fn();
    } catch (err) {
      logger.warn('wikipedia page failed', { page: label, err });
      return null;
    }
  };

  for (const city of CITIES) {
    const html = await safe(city, () => fetchPage(city.replace(/ /g, '_')));
    if (!html) continue;
    for (const row of parseTopEmployers(html)) {
      if (row.article) note(row.article, `top-employers:${city}`, { cityEmployer: { city, employees: row.employees, listedAs: row.name } });
      else nameOnly.push({ name: row.name, city, employees: row.employees });
    }
  }
  for (const page of LIST_PAGES) {
    const html = await safe(page, () => fetchPage(page));
    if (html) for (const t of parseListPage(html)) note(t, `list:${page}`);
  }
  const cats = CATEGORY_CITIES.map((c) => `Category:Companies_based_in_${c.replace(/ /g, '_')}`);
  cats.push('Category:Companies_based_in_the_Dallas–Fort_Worth_metroplex');
  const seenCats = new Set();
  const queue = cats.map((c) => ({ cat: c, depth: 0 }));
  while (queue.length) {
    const { cat, depth } = queue.shift();
    if (seenCats.has(cat)) continue;
    seenCats.add(cat);
    let url = cat;
    for (let page = 0; url && page < 5; page++) {
      const html = await safe(cat, () => fetchPage(url));
      if (!html) break;
      const parsed = parseCategoryPage(html);
      for (const t of parsed.articles) note(t, `category:${cat.slice(9)}`);
      if (depth === 0) {
        for (const sub of parsed.subcategories) {
          // Only sub-categories of employers ("Banks based in Dallas", "Software companies based in Plano"...).
          if (/(companies|businesses|banks|firms|retailers|restaurants|airlines|manufacturers|chains|organizations|hospitals|universities)/i.test(sub) && /based_in|in_Dallas|in_Fort_Worth|in_Texas/i.test(sub)) {
            queue.push({ cat: sub, depth: 1 });
          }
        }
      }
      url = parsed.next;
    }
  }
  logger.info('wikipedia candidates collected', { articles: titles.size, nameOnlyTopEmployers: nameOnly.length, categories: seenCats.size });

  const seeds = [];
  const excluded = [];
  let n = 0;
  for (const [title, meta] of titles) {
    if (++n % 50 === 0) logger.info('wikipedia articles checked', { n, of: titles.size });
    const html = await safe(title, () => fetchPage(title));
    if (!html) continue;
    const info = parseInfobox(html);
    // City top-employer tables and the DFW company list name employers with large DFW operations
    // even when headquartered elsewhere (Fidelity, Citi, DXC...); category members must be DFW-headquartered.
    const dfwPresence = Boolean(meta.cityEmployer) || [...meta.via].some((v) => v.startsWith('list:'));
    const verdict = evaluateWikiCandidate(info, { fromCityEmployers: dfwPresence });
    const name = info?.name || title.replace(/_/g, ' ');
    if (!verdict.include) {
      excluded.push({ name, source: 'wikipedia', reasons: verdict.reasons });
      continue;
    }
    seeds.push({
      slug: slugify(name),
      name,
      domain: domainOf(info.website),
      city: meta.cityEmployer?.city?.replace(/, Texas$/, '') || null,
      state: 'TX',
      employees: info.employees,
      provenance: {
        source: 'wikipedia',
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        via: [...meta.via],
        checkedAt,
        headquarters: info.headquarters,
        employees: info.employees,
        type: info.type,
        industry: info.industry,
        ...(meta.cityEmployer ? { dfwEmployees: meta.cityEmployer.employees, listedAs: meta.cityEmployer.listedAs } : {}),
      },
    });
  }
  for (const x of nameOnly) excluded.push({ name: x.name, source: `top-employers:${x.city}`, reasons: ['no linked article, so no verified website'] });
  return { seeds, excluded };
}

async function edgarSeeds() {
  const { candidates } = JSON.parse(fs.readFileSync(path.join(seedDir, 'dfw-candidates.json'), 'utf8'));
  const seeds = [];
  const excluded = [];
  for (const c of candidates) {
    try {
      const r = buildSeed(c, await http.getJson(edgarUrl(c.cik)), checkedAt);
      if (r.include) seeds.push(r.seed);
      else excluded.push({ name: c.name, source: 'sec-edgar', reasons: r.reasons });
    } catch (err) {
      excluded.push({ name: c.name, source: 'sec-edgar', reasons: [`EDGAR lookup failed: ${err.message}`] });
    }
  }
  return { seeds, excluded };
}

function nationalSeeds() {
  const { boards } = JSON.parse(fs.readFileSync(path.join(seedDir, 'national-boards.json'), 'utf8'));
  return boards.map((b) => ({
    slug: `natl-${slugify(b.name)}`,
    name: b.name.charAt(0).toUpperCase() + b.name.slice(1),
    domain: b.domain || null,
    scope: 'national',
    // A board whose old address stopped working has no hint: discovery finds it from the domain.
    boardHints: b.ats ? [{ ats: b.ats, boardKey: b.boardKey }] : [],
    provenance: { source: 'legacy-board-list', file: 'data/seeds/national-boards.json', checkedAt },
  }));
}

const wiki = values['skip-wiki'] ? { seeds: [], excluded: [] } : await wikipediaSeeds();
const edgar = await edgarSeeds();
const employers = mergeSeeds([edgar.seeds, wiki.seeds, nationalSeeds()]);
const doc = {
  _comment: 'Generated by scripts/build-dfw-seeds.mjs. Do not edit by hand.',
  generatedAt: checkedAt,
  rules: [
    'Wikipedia: company infobox with a website; not defunct; at least 50 employees when stated; headquarters in a DFW city, or listed in a DFW city top-employers table',
    'SEC EDGAR: business address in a DFW city; not SIC 6770 or a merger/acquisition shell; accelerated or large accelerated filer',
    'National boards: kept for US-remote and DFW-office roles; boards verified by fetching on every run',
  ],
  counts: { employers: employers.length, wikipedia: wiki.seeds.length, edgar: edgar.seeds.length, national: nationalSeeds().length, excluded: wiki.excluded.length + edgar.excluded.length },
  employers,
  excluded: [...edgar.excluded, ...wiki.excluded],
};
fs.writeFileSync(path.join(seedDir, 'dfw-employers.json'), JSON.stringify(doc, null, 2) + '\n');
console.log(JSON.stringify(doc.counts));
