# Plan: more live jobs for Clearlist (v2)

Written 2026-12-02. Fable drafted v1 from two inputs: a funnel measurement of the live store, and source research that read each site's robots.txt live. Opus reviewed v1 against the code, and Fable accepted the review and wrote v2. External numbers (Common Crawl and JazzHR counts, API terms) come from that research; the Unconfirmed section at the end lists the ones not re-checked.

## Review and sign-off

Fable checked each review finding against the code.

**Accepted:**

- **Imprecise claims about the code**:
  - `reads.js:126` measures against `MAX(updated_at)`, not the clock.
  - `status.js:113-118` also reads `sourcing-<day>.jsonl`.
  - `isDfwHeadquarters` tests the whole string.
  - `status.js:68-69` treats a run under half the biggest run's employer count as a hand run. A national run must therefore never be saved as `sourcing-run-*.json`.
- **A board owned by two employers flips `dedupe_key`** (`store.js:297,308`). Validation and the national pass must skip boards the store already has.
- **Stale reads can show dead jobs.** On pages built by scripts, the posting check only says "page opened" (`liveness.js:205-207`), and `openJobs` never looks at `last_seen_at`.
- **v1 underestimated Workday requests several times over.** `workday.js:160-170` fetches up to 25 details on every read.
- **v1's WI-3 was over-built.** It is merged into the national pass, with no migration.
- **The verify budget is spent on jobs hidden by location.**
- **Lean storage changes "Filtered out".** National jobs hidden by location never get a row.
- **JazzHR has a simpler design** if per-company pages are rendered on the server.
- **Missing tests**: location golden diff, status with national files present, one board with two owners, the stale-read rule.

**Partly accepted:**

- **Estimates.** v1's were too high, and the Workday rate is an upper bound.
- **The review's flow figure** was not accepted. The baseline shows about 1.2 new jobs a day after the first day, not 0.5, and the list has not settled yet.

Targets below are checkpoints to measure, not forecasts.

**Rejected:** none.

Signed off by Fable on 2026-12-02. That covers WI-0 to WI-6 and WI-G. WI-7 to WI-10 and decisions D1 to D4 are carried over from v1 without this review; D8 was added after sign-off.

## Progress (2026-12-02)

| Item | Branch | State |
|---|---|---|
| WI-0 Funnel report | `sourcing/funnel-report` | Built, reviewed, findings fixed |
| WI-1 Location fix | `sourcing/location-fix` | Built, reviewed twice, findings fixed; golden diff clean |
| WI-2 Title families | `sourcing/title-families` | Built, reviewed three times, findings fixed |
| WI-G Stale-read guard | `sourcing/stale-guard` | Built, reviewed, findings fixed |
| WI-3 Lean national pass | `sourcing/national-boards` | Built, reviewed, findings fixed; no seed list yet (waits on D8 or D9) |
| WI-R globalwork.ai research | (this document) | Done; see "Replicating globalwork.ai's supply" |
| WI-F Board finder | `sourcing/board-finder` (on top of WI-3) | Built; live run done, see the report |
| WI-5 part: Workday list-only reads | `sourcing/workday-list-only` | Built, reviewed, findings fixed. Found in the trial pass: a read without the detail page overwrote 7 multi-city DFW Workday jobs with their first city (3 were on Today) and blanked 25 descriptions. Such a read now only marks the job seen. |
| WI-4, the rest of WI-5, WI-6 to WI-10 | | Not started |

## Replicating globalwork.ai's supply (added 2026-12-02 at Tyler's request)

Tyler asked to copy globalwork.ai's job supply as closely as the rules allow, instead of closing the gap one job at a time. The research used only globalwork.ai's public pages, terms, privacy policy and blog, plus the public documentation of job-data providers. Every claim has a source URL in the research notes; some are marked unverified.

### What globalwork.ai does

- **It has no special source.** Its claims don't agree with each other ("500k+ jobs", "70,000+ job sources", "we scan 1000+ job sources every day").
- **It hides where its jobs come from.**
  - Job pages carry no apply link, and their structured data points back to globalwork.ai itself.
  - Applying goes through its own paid auto-apply.
  - Its privacy policy asks for Gmail access to read ATS verification codes.
- **Its company data comes from Crustdata.** Every company logo is served from Crustdata's storage. That its jobs come from Crustdata too is likely but unverified.
  - Crustdata's job index holds about 48.7M listings.
  - About 94% of them are LinkedIn postings.
  - The rest are ordinary ATS boards: Workday, SmartRecruiters, Greenhouse, Workable, Lever, iCIMS, Ashby and Rippling.
- **A sampled job traced back to a plain ATS posting.** It was live on the employer's public Workable board.
- **Its own site is off-limits.** robots.txt says `Disallow: /` for everything but its marketing pages and sitemaps, and its terms ban automated retrieval. Clearlist must never read it.

**Conclusion:** globalwork's "hard-to-find" jobs are ordinary postings from thousands of employers outside any one person's watch list, mostly by way of LinkedIn. The legal equivalent has two parts:

1. **Many more employer boards** on the ATSs Clearlist already reads.
2. **A licensed, keyed feed** for the employers whose ATS has no public API (iCIMS, Taleo, SuccessFactors) and for LinkedIn and Indeed listings.

### What this plan does about it

**Done in this round (free, no key, robots-clean):**

- **WI-F Board finder.** It covers the 279 DFW employers whose careers pages led to nothing readable.
  - It tries Greenhouse, Lever, Ashby, Workable and Breezy under the company's name and website label.
  - It keeps a board only when the board lists a job in DFW or Texas.
  - Clearlist already has readers for Workable, Rippling and Breezy.
- **WI-3 Lean national pass.** It is ready to read thousands of national boards as soon as a seed list exists.

**Blocked on a decision or on spending:**

| Option | What it adds | Cost | Blocker | Recommendation |
|---|---|---|---|---|
| **JSearch (Google for Jobs data, RapidAPI)** | Big DFW employers on iCIMS, Taleo and SuccessFactors, plus LinkedIn and Indeed listings. `apply_options` with `is_direct` gives the employer's own link and new ATS slugs. | Free: about 200 requests a month. Pro: $25 a month for 10k. Prices partly unverified. | Account signup (Tyler only); spending | **First choice.** Start on the free tier, then Pro if the trial adds 20 or more matches a week. |
| **Fantastic.jobs Active Jobs DB** | The closest licensed copy of globalwork's supply: 60 ATSs and 275k+ career sites polled hourly, with career-site URLs | $45 a month; 14-day trial | Signup; spending | Only if the free paths plus JSearch fall short. Measure the new matches during the trial before paying. |
| **Adzuna API** | US aggregator; personal job search is explicitly allowed | Free key, already in the Resume Copilot `.env` | `api.adzuna.com/robots.txt` says `Disallow: /` (D1) | Yes under the D1 keyed-API exception, as leads only, matched to employer postings (WI-9). |
| **Common Crawl index** | Slugs for thousands of Greenhouse, Ashby and Workday boards | Free | The index hosts say `Disallow: /` for crawlers but welcome API use (D8). This run's permission check blocked a probe, so nothing was fetched. | Yes, for the one-off discovery script only. |
| **Published slug lists** (feashliaa about 95k slugs across 20+ ATSs; LastRound for Greenhouse, Lever and Ashby) | National seed list for WI-3 without Common Crawl | Free; personal use allowed (check each licence) | Downloading a third-party file needs Tyler's OK (D9) | Yes: download once, validate each slug against the live API, keep boards with DFW or US-remote roles. |
| Crustdata, Coresignal, TheirStack | Mostly LinkedIn data | B2B pricing | — | Skip: JSearch covers the same for less. |
| Apify LinkedIn and Indeed scrapers, Careerjet, Jooble, scraping globalwork.ai | — | — | Terms or robots.txt | Never. |

## Funnel baseline (2026-12-02 snapshot)

Counts are jobs (dedupe keys), taken from the copy the page shows.

| Stage | Count | Kept |
|---|---|---|
| Employers | 510 | |
| Boards read ok | 255 | |
| Postings on those boards | 112,243 | |
| Open, in a role family | 851 | 0.76% of postings |
| Open, DFW or US-remote | 196 | 23% of role-family jobs |
| Shown | 25 (23 after posting checks) | 13% of eligible jobs |

- **Open jobs by location:** dfw 77, remote_us 119, us_other 167, non_us 292, remote_other 65, texas 12, unknown 119.
- **Flow:** 27 distinct jobs were shown from 11-21 to 12-02.

  | Date | Newly shown |
  |---|---|
  | 11-21 (first run) | 13 |
  | 11-24 | 3 |
  | 11-28 | 3 |
  | 11-30 | 1 |
  | 12-01 | 2 |
  | 12-02 | 5 |

- **Why role-family jobs were hidden on 12-02:**

  | Reason | Jobs |
  |---|---|
  | Location | 515 |
  | Seniority | 67 |
  | Low score | 27 |
  | Too old | 22 |
  | Over 5 years asked | 13 |

- **Shown per eligible job, by source:**

  | Source | Shown | Eligible | Rate |
  |---|---|---|---|
  | Legacy national boards | 4 | 114 | 3.5% |
  | SEC DFW | 4 | 17 | 24% |
  | Wikipedia DFW | 17 | 75 | 23% |

  Most of the national loss is Tyler's seniority rule.

- **The daily sourcing run already uses its 40-minute budget:** 34 to 42 minutes and 1,700 to 3,800 requests per run.

## Hard rules

- **Polite reading.** Every request goes through `createHttpClient`:
  - robots.txt checked per origin and per redirect hop;
  - at least 1 second between requests to the same host;
  - shared lanes for Workday and Eightfold.
- **What is never done or read:**
  - logging in or running JavaScript;
  - working around bot walls or CAPTCHAs;
  - sources whose robots.txt or terms forbid reading:
    - Taleo, iCIMS, UltiPro/UKG and SuccessFactors career hosts;
    - NEOGOV;
    - the SmartRecruiters API;
    - The Muse and Careerjet.
  - LinkedIn stays off.
- **Stable identity.** A job's `dedupe_key` must not change, because `user_actions` and `match_results` are keyed by it.
- **No national run may change:**
  - the status banner;
  - freshness;
  - reader alerts;
  - the Companies counts.
- **Only confirmed-open jobs are shown.** Every new source goes through the same board-read closure and `verify.js` posting checks.
- **Autopilot applies only on employers' own sites.**
  - Aggregator jobs must be matched to the employer's own posting.
  - An unmatched job is kept and marked `employer_posting_not_found`, never dropped silently.
- **Tyler's reject rules** (`server/matching/reject-rules.js`) are not changed.
- **Additive migrations only.** This plan adds none before WI-9.
- **Hands off the auto-apply PRs' files.** PRs #56 to #59 touch these files:
  - `package.json`
  - `server/config.js`
  - `server/daily/app.js`
  - `server/daily/render.js`
  - `scripts/daily-server.mjs`
  - `docs/LOCAL-CI.md`
  - `scripts/ci/*`
  - `test/daily/*`

  WI-10 waits until those PRs merge. Until then, new commands run as `node scripts/x.mjs`.
- **Private repo, local CI.** CI is `npm test`, the secret scan and `scripts/ci/local.mjs`.

## Time and storage

**National pass (WI-3+4):**

- About 1,500 boards means about 1,500 requests across two API hosts. At 1 request a second per host, that is 15 to 25 minutes.
- The bandwidth is not yet measured, since Greenhouse feeds carry full descriptions. The pilot measures it.

**Lean storage:**

- Only role-family jobs in `dfw`, `remote_us` or `unknown` are stored, which should come to low thousands of rows.
- No rejection rows are written. Run stats are totals only.

**Workday (WI-5):**

- Today a tenant costs up to 28 requests: robots.txt, sitemap, one search and 25 details.
- At 250 to 400 tenants, that is 7,000 to 11,000 requests on one lane: 2 to 3 hours.
- With a detail skip for known jobs and a cap of 1,500 details per pass, the total is at most about 2,700 requests, or 45 minutes.

**Schedule:**

- The national pass runs at night with its own `--max-minutes` and must end before the 08:00 run.
- Both passes write the same store (WAL mode, 10-second busy timeout).

## Work items, in order

### WI-0 Funnel report (built)

**Files:**

- `server/sourcing/funnel.js`
- `scripts/funnel-report.mjs`, with options `--db`, `--days` (up to 90), `--date`, `--json` and `--out`
- `test/sourcing/funnel.test.js`

**How it runs:** it opens the store read-only and never migrates it. On a WAL store with no `-shm` file, run it on a `VACUUM INTO` snapshot.

**Later additions:**

- boards owned by two employers;
- shown jobs whose check only says "page opened", by ATS;
- jobs hidden by the stale-read rule;
- national role-family jobs not stored;
- why 112 legacy boards read ok against 95 listed.

**Effort:** done. **Risk:** low.

### WI-1 Location fix (built; in parallel with WI-2)

**Gain:** few eligible jobs directly. It removes false DFW matches and reclassifies most of the 119 unknown. That also saves detail fetches, because `mightBeEligible` lets unknown locations through.

**Files:** `server/sourcing/classify.js` (`classifyLocation`) and `test/sourcing/classify.test.js`.

**Filter changes:**

- **A DFW city name followed by another state** is that state's town. The state must be in capitals and end the place:
  - "Arlington, VA" is not DFW;
  - "Dallas or Houston" and "Dallas, New York" still are.
- **"Arlington Heights" and "Allen Park"** are not DFW.
- **These are now read as US:**
  - "McLean VA" and "NC, Raleigh";
  - large US cities written without a state;
  - foreign-named US towns followed by their state ("Remote - Vienna, VA");
  - "New England" and "New Mexico".
- **These are now read as outside the US:**
  - many more countries and cities;
  - a trailing ISO code ("Budapest, HU"), except codes that are also US states, and SE and IT.
- **Work modes are not towns:** "Hybrid IN" stays unknown.

**Dead-link coverage:** unchanged.

**Tests:** table-driven cases from the store and from both reviews.

**Golden diff over all 587 distinct locations:**

| Change | Jobs |
|---|---|
| unknown → non_us | 107 |
| unknown → us_other | 29 |
| us_other → non_us | 4 |
| remote_us → remote_other ("Remote, South Korea") | 1 |

No job that was shown, saved or applied to changed class.

**Measured after:** funnel location counts after one full read.

### WI-2 Title families (built)

**Gain:** modest. Of 12 days of rejected titles, 45 distinct titles now match, 7 of them in DFW or US-remote. Integration titles often fail on seniority or score.

**Files:** `server/sourcing/classify.js` (`WIDE_FAMILIES`, `PHYSICAL_ENGINEERING`, `DOMAIN_SYSTEMS` and `EXCLUDE_TITLE`) and `test/sourcing/classify.test.js`.

**Filter changes:** the core families are unchanged. A second pass runs only when no core family matched. It adds these titles:

- **app_support:**
  - implementation or integration(s) engineer;
  - technical implementation specialist, consultant, analyst or engineer;
  - application(s) analyst or administrator.
- **sre_devops:** operations engineer with an IT qualifier (technical, SaaS, cloud, platform, infrastructure, data center, IT, site, systems, software).
- **tech_support:** support analyst with a qualifier (production, product, technical or application).

**What the second pass skips** (three reviews shaped this):

- **For engineers:** physical engineering only (plant, oil field, broadcast, vehicle, hardware, semiconductor, firmware, medical devices, systems integration, logistics, defense). An industry word there names the customer: "Implementation Engineer - Mortgage Software" is the target work.
- **For analysts and administrators:** domain systems (Epic and its modules, Cerner, PACS, lab, UKG, PeopleSoft, Hyperion, payroll, finance, fraud, lending), whichever word comes first.
- **A bare "Production Engineer" or "Operations Engineer":** mostly plant, oil-field or logistics work.

Only "RTL design engineer", ASIC and FPGA design and silicon design or validation are excluded for every family.

**Still out:**

- a bare Implementation Consultant or Specialist (D5);
- anything with "Manager";
- a bare Systems Engineer or Software Engineer;
- a bare Data or Business Analyst.

**Stored jobs affected:** none changes family, and one is now rejected (an RTL design job).

**Measured after:** for a week, role-family and shown counts, plus "Not for me" reasons on the new titles.

### WI-G Stale-read guard and check budget (next; before any national work)

**Gain:** none in count. It keeps dead jobs off Today.

**Effort:** half a day. **Risk:** medium, because it changes today's list.

**Files:** `server/sourcing/store.js` (`openJobs`), `server/sourcing/verify.js` (`checkTargets`) and their tests.

**Changes:**

- `openJobs` leaves out jobs from ATSs whose pages can't be checked when `last_seen_at` is more than 3 days old.
  - It starts with workday and oracle_hcm, and grows as the WI-0 "page opened" count shows more.
  - Saved and applied jobs are unaffected.
- `checkTargets` limits optional checks to `loc_class IN ('dfw','remote_us')`. Must-checks are unchanged.

**Tests:**

- A Workday job last seen 4 days ago is left out; one seen 2 days ago is kept.
- A Greenhouse job last seen 4 days ago is kept.
- A job hidden by location is never an optional check.

### WI-F Board finder for unread DFW employers (built)

**Gain:** DFW employers have the best rate of shown jobs per board (0.13 to 0.23), and 279 of the 510 have no readable board. Of those, 108 have only a careers sitemap with no jobs in it, and 93 have nothing at all.

**Files:**

- `server/sourcing/finder.js`
- `scripts/find-boards.mjs` (`--db`, `--only`, `--limit`, `--write`)
- `data/seeds/found-boards.json`
- `server/sourcing/cli.js`, which merges the found boards as seed hints
- `test/sourcing/finder.test.js`

**How it works:**

- **Keys tried:** the company name without legal suffixes, both joined and dashed, plus the website's first label. Keys under 4 characters are skipped.
- **ATSs tried:** Greenhouse, Lever, Ashby, Workable and Breezy, all through the polite client.
- **Accepted:** a board only when it lists a job in DFW or Texas.
- **Retried later:** robots.txt blocks, 429s, 5xx errors and network failures.

**Dead-link coverage:** found boards are ordinary seed-hint boards. They are read daily, and their jobs close like any other's.

### WI-3+4 Lean national pass with Greenhouse and Ashby discovery

**Status (2026-12-02):**

- **Built:** the lean pass (`cli.js --kind national`).
- **Changed after review:** the employer that first holds a board keeps it. A DFW run therefore leaves a board a national employer already reads, so no job is re-keyed.
- **Not built:** discovery. It needs Common Crawl (D8) or the published slug lists (D9). Until one is decided there is no `national-employers.json`, and the pass reads nothing.

**Gain:** plan for 15 to 40 more shown jobs from about 1,500 boards. Use the legacy national boards' shown-per-board rate once the funnel report has it.

**Effort:** 1.5 days. **Risk:** medium.

**Files:**

- `server/sourcing/cli.js`, `pipeline.js` and `reads.js`;
- new: `server/sourcing/sources/commoncrawl.js`, which only builds CDX URLs, parses lines and maps a URL to a board, with no I/O;
- new: `scripts/discover-boards.mjs` and `scripts/validate-boards.mjs`;
- new: `data/seeds/national-employers.json`;
- tests.

**Run:**

- `cli.js --kind national` writes `national-<day>.jsonl` and `national-run-<id>.json`. Neither name matches what `status.js` reads.
- Order within `--max-minutes`:
  - boards with stored open jobs first;
  - then the boards checked longest ago.

  That gives read tiers without a schema change.

**Lean option in `fetchBoard` (`pipeline.js`):**

- It stores only role-family jobs in `dfw`, `remote_us` or `unknown`. `seen` is unchanged.
- It writes no rejection rows.
- Stats are totals only, plus a count of role-family jobs not stored.

**Board ownership:**

- Validation skips any `(ats, board_key)` the live store already has and has not retired.
- The national pass checks again at read time. The DFW employer wins.
- National slugs carry a prefix, so they never collide with an existing employer.

**Board details:**

- **Company name** comes from the API (Greenhouse `GET /v1/boards/{token}`), with the slug as the fallback. Whether Ashby returns a name is unverified.
- **A national board that answers 404** is retired at once.
- **`coverage()`** leaves out national employers.

**Common Crawl lookups:** one thread, paged with `showNumPages`, and only in the one-off discovery script, never in the daily run. See D8.

**Filter change:** national jobs hidden by location are not stored, so they never appear on Filtered out (D6).

**Dead-link coverage:**

- Greenhouse and Ashby return the whole board in one read, so a missing job closes within about a day.
- Shown jobs get the morning posting check.
- If Ashby job pages only say "page opened", Ashby joins the WI-G set.

**Tests:**

- One board with two owners: the second is rejected.
- With `national-run-*.json` and `national-*.jsonl` present: no banner, and freshness unchanged.
- Lean storage keeps only the three classes and writes no rejections.
- The `coverage()` total is unchanged.
- A national 404 retires the board.

**Measured after:** a pilot of about 300 boards for a week.

**Kill rule:** under 0.02 shown per board after a week stops the expansion, keeping only boards that produced a shown job.

### WI-5 Workday expansion (DFW offices of employers based elsewhere)

**Gain:** at most 0.13 shown per board. That upper bound comes from employers based in DFW.

**Effort:** 1 day. **Risk:** high, because Workday tenants share one rate-limited lane.

**Files:** `server/sourcing/ats/workday.js`, `store.js` (`syncBoardJobs`), `pipeline.js` and tests.

**Changes needed before adding any tenant:**

- **Skip known jobs.** The adapter takes known open job IDs and aliases and skips their detail request.
- **Refresh only `last_seen_at` for a skipped job.** A sitemap stub has a slug-made title and no description, so overwriting the stored row would blank the description and could flip the key.
- **Cap details per pass**, on top of the 25 per board.

**Dead-link coverage:** only board reads close Workday jobs, so WI-G must be live first.

**Tests:**

- A known job gets no detail request and keeps its description and key.
- The cap defers the rest.
- A job whose title changed is fetched again.

### WI-6 JazzHR

**Source:** `app.jazz.co/robots.txt` declares sitemaps of customer job URLs: about 106,000 jobs from 7,371 employers.

**First, a 30-minute check:** does `<company>.applytojob.com/apply` list the jobs in plain HTML, and does robots.txt allow it?

**If yes:**

- Use the sitemap only to pick companies whose job slugs match a role family.
- Read each one as a normal complete board, with no migration.
- Keep the selection narrow: about 7,000 origins would cost one robots.txt fetch each.

**If no:** stop and re-plan.

### Store upkeep

Build `compactClosedJobs` and run pruning and near-miss expiry only if the funnel report shows growth that matters.

### WI-7 to WI-10 (carried from v1; blocked on Tyler's decisions)

**WI-7 Himalayas as board discovery (after D3):**

- Use each job's `applicationLink` only to find the employer's own ATS board, then validate that board live.
- Never crawl Himalayas pages or display their content.

**WI-8 USAJobs (after D1 and D2):**

- **Robots exception.** USAJobs' robots.txt says `Disallow: /`, but its terms permit keyed API use. Add a narrow, documented exception that covers:
  - that exact host and path only;
  - only when a key is set;
  - never HTML pages.
- **Keys** come from the environment and are redacted from logs.
- **Postings** link to the official usajobs.gov announcement and credit USAJOBS.

**WI-9 Adzuna as leads (after D1 and WI-7):**

- Leads are kept in a new `aggregator_leads` table (a migration).
- Each lead ends in one of three states:
  - `matched`: matched to an open employer job;
  - `board_added`: the company's ATS board was found, validated and lists the title;
  - `employer_posting_not_found`: kept and retried, never dropped.
- Nothing from Adzuna is displayed, so its labelling rule does not apply yet.

**WI-10 A Leads list on the page (after D4, and after PRs #56 to #59 merge):**

- Unmatched leads get their own list, labelled "employer posting not found", with the attribution the source requires.
- They are never offered to Autopilot.

### Not planned

- **Paycom, Paylocity and Dayforce:** their terms and endpoints are unverified. At most a research spike.
- **BambooHR, Recruitee and Teamtailor:** each needs a list of company slugs first.
- **Remotive, RemoteOK and Jobicy:** low volume, and no link to the employer's posting.

## Risks

| Risk | Mitigation |
|---|---|
| A DFW employer later claims a national board, which flips job keys | The WI-0 two-owner count; fix by hand when it appears |
| The stale-read guard hides a live job when a Workday board is deferred 3 days running | Boards checked longest ago are read first; the count hidden is reported |
| National yield is too low | The 300-board pilot and its kill rule |
| The night and morning runs overlap | A time budget on the night task, with a gap before 08:00 |
| The location fix moves a job Tyler acted on | The golden diff showed none |

## What Tyler must do

1. Answer the decisions below.
2. Once WI-3+4 merges, create the nightly scheduled task for the national pass. The PR gives the command.
3. If D2 is yes, register a free USAJobs API key and set `USAJOBS_API_KEY` and `USAJOBS_EMAIL`.
4. If D1 is yes, set `ADZUNA_APP_ID` and `ADZUNA_KEY` for the scheduled task. The values are already in the Resume Copilot `.env`.
5. Read the funnel report after each item and say go or stop.

## Decisions for Tyler

| | Decision | Recommended |
|---|---|---|
| D1 | Allow keyed APIs (USAJobs, Adzuna) under the WI-8 policy, though their hosts' robots.txt says `Disallow: /`? | No, until you say yes |
| D2 | Do you want federal jobs? They have citizenship and grade rules, and you apply on usajobs.gov. | Your call |
| D3 | Use Himalayas only to find employer boards, displaying none of its content? | Your call |
| D4 | Show unmatched aggregator leads? | Yes, on their own list |
| D5 | Include a bare "Implementation Consultant/Specialist" and a bare "Automation Engineer"? | No |
| D6 | Accept that national jobs hidden by location never appear on Filtered out? | Yes |
| D7 | Keep national employers off the Companies page? | Yes |
| D8 | Allow the one-off discovery script to query Common Crawl's index? See below. | Yes, for the discovery script only |
| D9 | Download the published ATS slug lists once (feashliaa, LastRound) as the national seed list? Each slug is validated live before use. | Yes |
| D10 | Sign up for JSearch (free tier first; Pro $25 a month) and Fantastic.jobs' 14-day trial ($45 a month after)? | JSearch yes; Fantastic.jobs only if needed |

D8 in full: Common Crawl's index hosts (`index.commoncrawl.org` and `data.commoncrawl.org`) say `Disallow: /` in robots.txt. A comment in the same file says the rule is for crawlers and that API use and downloads are welcome.

## Success criteria

- [ ] The funnel report runs, on the live store or a snapshot, before and after each item.
- [x] After WI-1, no shown, saved or applied job changed location class unreviewed (met by the golden diff).
- [ ] After WI-G, no shown job from an ATS whose pages can't be checked was last seen more than 3 days ago.
- [ ] After a national run, the banner, freshness, reader alerts and Companies total are unchanged.
- [ ] No `user_actions` row loses its job.
- [ ] The national pilot reaches 0.02 shown per board, or it is stopped.
- [ ] A Workday pass stays under 45 minutes, and the daily run within 40.
- [ ] After WI-5: at least 75 shown jobs standing, and 3 new a day on a 7-day average. The stretch goal of 150 to 200 standing depends on WI-6 to WI-10.
- [ ] Zero dead postings on Today after the morning check.

## Unconfirmed

**Board sources:**

- **Ashby:** whether the API returns a company name, and whether its job pages name the job in their HTML.
- **JazzHR:**
  - whether the per-company page is rendered on the server and allowed by robots.txt;
  - what a removed job page returns;
  - whether the sitemaps carry `lastmod`.
- **Greenhouse:** the bandwidth of 1,500 feeds with full descriptions.

**Clearlist's own store:**

- why 112 legacy boards read ok against 95 in the legacy list;
- whether anything besides the funnel report reads `sourcing_runs`.

**APIs:**

- **USAJobs:** how it words a closed announcement.
- **Adzuna:** its rate limits.
- **Himalayas:** whether `applicationLink` is the employer's own URL.

**Common Crawl slug counts** (from the research, not re-checked):

| ATS | Slugs |
|---|---|
| Greenhouse | about 2,000 to 2,500 |
| Ashby | about 700 |
| Workday tenants | about 2,000 to 2,800 |

The crawl index does not cover Lever.
