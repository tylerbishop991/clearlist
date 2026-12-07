// Employers whose careers site is read from its public sitemap and public posting pages (JobPosting
// markup) with a wider title net than other sitemap boards (see ats/sitemap.js). Approved by the
// owner on 2026-12-07 after each site's robots.txt was read and allowed it. Workday sites listed here
// are never read through Workday's JSON endpoints.
// Not listed on purpose: Texas Health, Parkland and SmartRecruiters (their robots.txt or terms say no).
export const EMPLOYER_SITES = [
  { slug: 'baylor-scott-and-white-health', name: 'Baylor Scott & White Health', domain: 'bswhealth.com', boardKey: 'https://jobs.bswhealth.com' },
  { slug: 'childrens-health', name: "Children's Health", domain: 'childrens.com', boardKey: 'https://jobsearch.childrens.com' },
  { slug: 'methodist-health-system', name: 'Methodist Health System', domain: 'methodisthealthsystem.org', boardKey: 'https://methodisthealthsystem.wd1.myworkdayjobs.com/MHS_Careers' },
];

/**
 * Add each site's sitemap board to its seed employer, adding the employer when the list lacks it.
 * `noDiscovery`: careers discovery is never run for them, because it would find the Workday board and
 * read it through Workday's JSON endpoints.
 */
export function withEmployerSites(employers) {
  const out = [...employers];
  for (const { boardKey, ...site } of EMPLOYER_SITES) {
    const hint = { ats: 'sitemap', boardKey, via: 'seed-hint' };
    const i = out.findIndex((e) => e.slug === site.slug);
    if (i < 0) {
      out.push({ ...site, state: 'TX', provenance: [{ source: 'employer-sitemap', url: boardKey, checkedAt: '2026-12-07' }], boardHints: [hint], noDiscovery: true });
      continue;
    }
    const hints = out[i].boardHints || [];
    const has = hints.some((h) => h.ats === 'sitemap' && h.boardKey === boardKey);
    out[i] = { ...out[i], boardHints: has ? hints : [...hints, hint], noDiscovery: true };
  }
  return out;
}
