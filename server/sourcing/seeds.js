// Seed-list rules: which candidate employers become seeds, and the provenance recorded for each.
// Source of truth is the company's own SEC EDGAR submissions record (data.sec.gov), a public,
// first-party filing: business address, SIC industry code and SEC filer category.
import fs from 'node:fs';

export const DFW_CITIES = new Set([
  'dallas', 'fort worth', 'irving', 'plano', 'frisco', 'arlington', 'richardson', 'addison', 'carrollton', 'coppell',
  'lewisville', 'mckinney', 'allen', 'westlake', 'southlake', 'grapevine', 'the colony', 'farmers branch', 'denton',
  'grand prairie', 'garland', 'flower mound', 'roanoke', 'las colinas', 'north richland hills', 'mansfield', 'euless',
  'mesquite', 'rowlett', 'rockwall', 'wylie', 'prosper', 'celina', 'little elm', 'keller', 'hurst', 'bedford', 'colleyville',
  'haltom city', 'burleson', 'cedar hill', 'desoto', 'duncanville', 'lancaster', 'waxahachie', 'weatherford', 'midlothian',
  'sachse', 'murphy', 'trophy club', 'highland park', 'university park', 'fort worth', 'dfw airport', 'dallas–fort worth',
]);

const DFW_CITY_RE = new RegExp(`\\b(${[...DFW_CITIES].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');

const OTHER_STATE_RE = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|england|ontario)\b/i;

/** True when a free-text headquarters string names a DFW city (and not a same-named city elsewhere). */
export function isDfwHeadquarters(hq) {
  const s = String(hq || '');
  if (!DFW_CITY_RE.test(s)) return false;
  if (/texas|\bTX\b/i.test(s)) return true;
  // Same-named cities elsewhere ("Arlington, Virginia", "Garland, Utah"): reject when another state is named.
  return !OTHER_STATE_RE.test(s);
}

/**
 * Rules for a Wikipedia-sourced employer. `fromCityEmployers` entries come from a DFW city's
 * top-employers table, so they qualify on DFW presence even when headquartered elsewhere.
 */
export function evaluateWikiCandidate(info, { fromCityEmployers = false, minEmployees = 50 } = {}) {
  const reasons = [];
  if (!info) return { include: false, reasons: ['no company infobox'] };
  if (info.defunct) reasons.push('defunct, merged or acquired');
  if (!info.website) reasons.push('no website in infobox');
  if (info.employees != null && info.employees < minEmployees) reasons.push(`only ${info.employees} employees`);
  if (!fromCityEmployers && !isDfwHeadquarters(info.headquarters)) reasons.push(`headquarters "${info.headquarters || 'unknown'}" is not in DFW`);
  return { include: reasons.length === 0, reasons };
}

/** Registrable-ish key used to merge the same employer coming from several sources. */
export function domainKey(domain) {
  return String(domain || '').toLowerCase().replace(/^www\d?\./, '').replace(/\/.*$/, '');
}

/** Merge seeds by domain (or slug when no domain); provenance from every source is kept. */
export function mergeSeeds(lists) {
  const byKey = new Map();
  for (const s of lists.flat()) {
    const key = s.domain ? `d:${domainKey(s.domain)}` : `s:${s.slug}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...s, provenance: Array.isArray(s.provenance) ? s.provenance : [s.provenance] });
      continue;
    }
    prev.provenance.push(...(Array.isArray(s.provenance) ? s.provenance : [s.provenance]));
    prev.boardHints = [...(prev.boardHints || []), ...(s.boardHints || [])];
    if (!prev.boardHints.length) delete prev.boardHints;
    prev.careersUrl ||= s.careersUrl;
    prev.city ||= s.city;
    prev.state ||= s.state;
    prev.employees ??= s.employees;
  }
  // Slugs must stay unique after merging.
  const seen = new Map();
  for (const s of byKey.values()) {
    const n = (seen.get(s.slug) || 0) + 1;
    seen.set(s.slug, n);
    if (n > 1) s.slug = `${s.slug}-${n}`;
  }
  return [...byKey.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

export const SHELL_SIC = new Set(['6770']); // 6770 = blank checks (SPACs and other shells)
const SHELL_NAME = /\b(merger sub|acquisition corp|acquisition co|blank check|spac)\b/i;

export function slugify(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function edgarUrl(cik) {
  return `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`;
}

/**
 * Decide whether an EDGAR record qualifies as a DFW employer seed.
 * @returns {{ include: boolean, reasons: string[], evidence: object }}
 */
export function evaluateEdgarRecord(rec) {
  const addr = rec?.addresses?.business || {};
  const city = String(addr.city || '').trim().toLowerCase();
  const state = String(addr.stateOrCountry || '').trim().toUpperCase();
  const category = String(rec?.category || '').replace(/<br>/gi, '; ');
  const evidence = {
    edgarName: rec?.name ?? null,
    businessAddress: { city: addr.city ?? null, state: addr.stateOrCountry ?? null },
    sic: rec?.sic ?? null,
    sicDescription: rec?.sicDescription ?? null,
    filerCategory: category || null,
    tickers: rec?.tickers ?? [],
  };
  const reasons = [];
  if (state !== 'TX') reasons.push(`business address state is ${state || 'missing'}, not TX`);
  else if (!DFW_CITIES.has(city)) reasons.push(`business address city "${addr.city}" is not in the DFW city list`);
  if (SHELL_SIC.has(String(rec?.sic))) reasons.push('SIC 6770 blank check / shell company');
  if (SHELL_NAME.test(rec?.name || '')) reasons.push(`filer name "${rec.name}" looks like a merger or shell entity`);
  // Accelerated filers have a public float of at least $75M, which screens out tiny shells.
  if (!/accelerated filer/i.test(category) || /non-accelerated/i.test(category)) reasons.push(`filer category "${category || 'unknown'}" is not an accelerated filer`);
  return { include: reasons.length === 0, reasons, evidence };
}

export function buildSeed(candidate, rec, checkedAt) {
  const verdict = evaluateEdgarRecord(rec);
  return {
    include: verdict.include,
    reasons: verdict.reasons,
    seed: {
      slug: slugify(candidate.name),
      name: candidate.name,
      domain: candidate.domain,
      ...(candidate.careersUrl ? { careersUrl: candidate.careersUrl } : {}),
      city: verdict.evidence.businessAddress.city,
      state: verdict.evidence.businessAddress.state,
      ...(candidate.boardHints ? { boardHints: candidate.boardHints } : {}),
      provenance: {
        source: 'sec-edgar-submissions',
        url: edgarUrl(candidate.cik),
        cik: candidate.cik,
        checkedAt,
        ...verdict.evidence,
        curatedFrom: 'data/seeds/dfw-candidates.json',
      },
    },
  };
}

export function loadSeeds(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  return doc.employers || [];
}
