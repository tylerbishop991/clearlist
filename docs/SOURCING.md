# DFW employer sourcing pipeline

Goes straight to Dallas–Fort Worth employers' own applicant tracking systems instead of scraping job boards.

```
public sources (Wikipedia pages, SEC EDGAR, known ATS boards)  ->  seed list with provenance
  -> careers-page discovery  ->  ATS detection
  -> adapter (Greenhouse | Lever | Ashby | Workday | Oracle | Eightfold | Jobvite | ADP | sitemap+JobPosting)
  -> normalize + classify  ->  SQLite (data/sourcing.db)  ->  discover.js / daily.js scoring and shortlist
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run seeds:build` | Rebuilds `data/seeds/dfw-employers.json` from Wikipedia, SEC EDGAR and `national-boards.json` (pages cached 30 days in `data/cache/wikipedia`) |
| `npm run source:dfw` | Runs the pipeline for every seed employer (default 45-minute budget, `--max-minutes N`) |
| `npm run source:dfw -- --only copart,alkami-technology` | Runs selected employers |
| `npm run source:dfw -- --rediscover` | Re-runs careers discovery even where a working board is known |
| `npm run source:report` | Writes a coverage report to `data/reports/coverage-<date>.md` |
| `npm test` | Unit tests (`node:test`, fixtures in `test/fixtures/`) |

`npm run daily` picks up sourced jobs automatically when `data/sourcing.db` exists.

## Where employers come from

`scripts/build-dfw-seeds.mjs` merges three sources by domain, keeping every source's provenance:

1. **Wikipedia article pages** (`/wiki/...`, which robots.txt allows; the Wikimedia APIs and the Wikidata
   SPARQL endpoint are robots-disallowed, so they are not used): the DFW company list articles,
   "Companies based in &lt;city&gt;" categories plus one level of employer sub-categories, and the
   "Top employers" tables in 32 DFW city articles (taken from each city's annual financial report).
   Each company is confirmed from its own infobox. Rules: not defunct, has a website, at least 50 employees
   when stated, and headquartered in a DFW city, unless it comes from a city top-employer table or the
   DFW company list (large DFW operations, HQ elsewhere: JPMorgan, Capital One, Fidelity...).
2. **SEC EDGAR** (`data/seeds/dfw-candidates.json`): business address in DFW, not SIC 6770 or a
   merger/acquisition shell, accelerated or large accelerated filer.
3. **National boards** (`data/seeds/national-boards.json`): the ATS boards the old harvester read,
   kept for US-remote roles.

The 2026-11-20 build produced 510 employers and excluded 313 candidates, each with a reason.

## Modules (`server/sourcing/`)

- `http.js`: polite client. Generic user agent; robots.txt checked per origin and per redirect hop
  (RFC 9309: 4xx means allow, 5xx or unreachable means disallow); per-host queues with a minimum
  interval and Crawl-delay; all Workday tenants share one queue and all Eightfold tenants another,
  because they rate-limit by client; a 429 doubles the queue's interval and good responses ease it
  back; retries with exponential backoff and Retry-After; timeouts; gzip sitemaps; 15 MB cap; no cookies.
- `robots.js`: robots.txt parser (group selection, longest match, wildcards, `$` anchors, Sitemap lines).
- `sources/wikipedia.js`: list, category, top-employer table and infobox parsers, with an on-disk cache.
- `seeds.js`: seed rules, provenance and merging.
- `careers.js`: homepage → careers link → "search jobs" link, up to 8 pages; falls back to
  `/careers`, `careers.<domain>`, `jobs.<domain>`, and finally to the employer's own sitemap.
  No JavaScript execution, no login.
- `ats/detect.js`: maps URLs and page HTML to `{ ats, boardKey }`. Unreadable ATSs are recorded with a reason.
- `ats/*.js`: one adapter per ATS, each with pure parsing and a `fetchJobs()`.
- `ats/sitemap.js` + `ats/jsonld.js`: reads job pages listed in a careers site's sitemap and their
  schema.org `JobPosting` markup. This covers JavaScript-rendered sites (Phenom, SuccessFactors
  career domains, custom sites) without a headless browser. On a company's main site only
  job/career-named child sitemaps are read.
- `classify.js`: role family (app_support, sre_devops, qa_test, tech_support, it_ops), seniority,
  location class. Vague titles ("Support Specialist", "Systems Engineer") need an IT qualifier;
  trades, defense systems engineering and HR/payroll/finance system roles are excluded.
- `normalize.js`: one job shape for every ATS, HTML stripping, cross-board dedupe key; a malformed
  record is skipped, never fatal to its board.
- `store.js`: employers, boards, discovery attempts, jobs (with first/last seen and closed), run stats.
- `pipeline.js`: per-employer and per-board failure isolation; Workday boards run in a side lane so
  its rate limit never holds the shared workers; discovery re-runs at most weekly for employers with
  no readable board; time budget with least-recently-checked employers first.
- `log.js`: JSON-lines logs with a run ID (stderr and `data/logs/sourcing-<date>.jsonl`).

## Employer sitemap sites

`server/sourcing/employer-sites.js` lists employers read from their public sitemap and posting pages
(the `sitemap` reader): Baylor Scott & White, Children's Health and Methodist Health System. Their
robots.txt was read and allows it (2026-12-07). For these, any IT-sounding title is opened (up to 150
pages, target roles first); the title filter and matching still decide what is kept, so Epic analyst
postings are recorded as hidden with a reason. Methodist is on Workday but is never read through
Workday's JSON endpoints. Texas Health, Parkland and SmartRecruiters are not read.

## Data rules

- Only jobs in a target role family are stored. Location eligibility (DFW or US-remote) is applied when
  the shortlist reads the store, so the database still shows what was filtered out by location.
- Adapters fetch detail pages only for jobs whose location could be eligible.
- A job missing from a board's latest successful fetch is marked closed, and reopened if it returns.
  A failed fetch never closes anything.
- Cross-posted copies share a dedupe key (company, title, city); the shortlist takes one.

## ATS coverage and compliance

| ATS | Source | Status |
| --- | --- | --- |
| Greenhouse | `boards-api.greenhouse.io` Job Board API | read |
| Lever | `api.lever.co/v0/postings` | read |
| Ashby | `api.ashbyhq.com/posting-api` (the older `jobs.ashbyhq.com/api/` path is robots-disallowed) | read |
| Workday | board `siteMap.xml` plus the public candidate-experience JSON | read |
| Oracle Recruiting Cloud | public candidate-experience REST (`recruitingCEJobRequisitions`) | read |
| Eightfold | `/api/apply/v2/jobs`, explicitly allowed by tenant robots.txt (some tenants answer 403) | read |
| Jobvite | `jobs.jobvite.com/<company>/jobs` HTML | read |
| ADP Workforce Now | public career-center staffing API (by `cid`) | read |
| Any careers site with a sitemap | sitemap + schema.org `JobPosting` | read |
| iCIMS | every `*.icims.com` host disallows all crawling | not crawled |
| UKG / UltiPro | robots.txt disallows the job-board data endpoints | not crawled |
| SuccessFactors | `career*.successfactors.com` disallows all crawling; employer career domains read by sitemap | partly |
| NEOGOV (governmentjobs.com) | disallows all crawling | not crawled |
| SmartRecruiters | public API disallowed for generic crawlers | not crawled |
| Taleo, BrassRing, Workable | no adapter yet | detected only |

Careers sites that answer bots with 403 are recorded as `blocked` and left alone.

## LinkedIn

The legacy LinkedIn guest-stream harvester in `server/directFeed.js` is off by default. Set
`ENABLE_LINKEDIN=1` to opt in. The code is kept, not deleted.
