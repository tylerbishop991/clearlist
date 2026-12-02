# Plan: more live jobs for Clearlist

Status: draft v1, written 2026-12-02 from the code on `main` and from two reports: a funnel measurement taken from a snapshot of the live store, and source research that read robots.txt files live. External numbers (Common Crawl counts, JazzHR counts, API terms) come from that research and were not re-checked when the plan was written. Section 10 lists what could not be confirmed.

## 1. Overview

Clearlist shows about 25 jobs a day because it reads only 249 working boards. This plan adds a separate national pass over a few thousand employer boards on ATSs Clearlist already reads. It also adds a JazzHR feed and aggregator feeds, which are used mainly to discover employers. Two small filter fixes come first: every later gain depends on them.

## 2. What the funnel numbers say

Baseline on 2026-12-02:

| Stage | Jobs |
|---|---|
| Postings read | 111,620 |
| In a target role family | 929 |
| Eligible: DFW or US-remote | 201 |
| Shown | 25 |

Of the 929 role matches, 515 were dropped by location. Then 67 were dropped by seniority, 27 by low score, 22 as too old and 13 for asking more than 5 years. Over 12 days, 27 distinct jobs were shown.

**The 12% eligible-to-shown rate is a blend.** By source on 12-02:

| Source | Boards ok | Eligible | Shown | Shown / eligible | Shown / board |
|---|---|---|---|---|---|
| Legacy national boards (Greenhouse, Ashby, Lever) | 112 | 114 | 4 | 3.5% | 0.036 |
| SEC EDGAR DFW | 13 | 17 | 4 | 24% | 0.31 |
| Wikipedia DFW | 130 | 75 | 17 | 23% | 0.13 |

National remote roles convert at about 3.5%, mostly because of Tyler's seniority rule: 38 of the 67 seniority rejections were remote-US. DFW-sourced jobs convert at about 23%. The national figure rests on one day (4 of 114), so it is very uncertain. The estimates below use 3.5% to 12% for national boards and about 23% for employers with a DFW presence.

**"25 a day" is a standing list, not a flow.** Only 27 distinct jobs were shown in 12 days, so about 0.5 genuinely new jobs appear per day. A bigger employer list gives a one-time backlog, since everything is new to Tyler in the first week. After that the flow is roughly the standing stock divided by 30, per day. An "endless" supply needs both numbers tracked, and the funnel report (WI-0) reports both.

**Payoff order:**

1. Measurement script
2. Location fix: a prerequisite, because `classifyLocation` returns `dfw` for "Arlington, VA"
3. Wider title families: about +25% on every later source
4. Plumbing for the national pass, then Greenhouse and Ashby boards
5. Workday tenants with DFW triage: employers with DFW offices whose headquarters are elsewhere. This source converts best.
6. JazzHR
7. Himalayas, USAJobs and Adzuna

**Expected totals** (central estimates, with every source on):

| | Today | After |
|---|---|---|
| Eligible open jobs | 201 | 1,500 to 3,000 |
| Shown (standing list) | 25 | 150 to 200 |
| New distinct jobs shown per day | about 0.5 | 4 to 7 |

## 3. Hard rules and how the plan follows them

- **robots.txt and site terms.** Every request goes through `server/sourcing/http.js:createHttpClient`. It checks robots.txt for each origin and for each redirect hop.
  - Never read: Taleo, iCIMS, UltiPro/UKG, SuccessFactors, the SmartRecruiters API, The Muse, Careerjet.
  - No getting past bot walls or CAPTCHAs. A blocked page stays "unverified".
- **Keyed APIs whose host robots.txt says `Disallow: /`** (Adzuna, USAJobs) are off by default. WI-8 adds a narrow, documented exception that only Tyler can turn on (decision D1).
- **Dead postings never show.** Every new source writes through `store.syncBoardJobs`, which closes jobs that drop off a board read. Before a job reaches Today, `verify.js:verifyPostings` and `liveness.js:checkPosting` check it. Each work item says how this applies to it.
- **Autopilot applies only on employer sites.** A new module, `server/sourcing/origin.js`, exports `isEmployerPosting(job)`. Aggregator leads are never applied to. A lead that can't be matched to the employer's own posting is kept with the state `employer_posting_not_found`.
- **Private repo, local CI.** Every PR runs `npm test`, `node scripts/scan-secrets.mjs --tree .`, and `node scripts/ci/local.mjs` where that script exists. The visual gate applies only to the deferred UI item.
- **Files left alone.** Nothing here touches these files, which the auto-apply PRs #56 to #59 change:
  - `package.json`, `server/config.js`
  - `server/daily/app.js`, `server/daily/render.js`
  - `scripts/daily-server.mjs`, `docs/LOCAL-CI.md`, `scripts/ci/*`

  The one exception is WI-10, which is deferred until those PRs merge. New commands run as `node scripts/x.mjs`; no npm scripts are added.
- **Tyler's reject rules** in `server/matching/reject-rules.js` are not changed anywhere.

## 4. Time and storage design (shared by WI-3 to WI-7)

**A separate national pass.** The 08:00 daily run (`scripts/deploy/daily-run.cmd`, 40 minutes) is left alone. A second scheduled task runs a new `scripts/deploy/national-run.cmd` at night, with its own time budget and a hard `--stop-at 07:45`. The two passes never share the Greenhouse host or the Workday lane.

Estimated cost of one national pass:

| Lane | Requests | Time |
|---|---|---|
| Greenhouse (one host, at least 1 s apart) | ~2,000 | 50 to 70 min |
| Ashby (separate host, runs in parallel) | ~600 | ~15 min |
| Workday lane, with tiering | ~1,500 | 30 to 40 min |
| JazzHR | 5 sitemaps plus new pages | 2 to 5 min after the first backfill |

**Rotation.** `cli.js` already reads the least recently checked employers first and defers the rest when time runs out. On top of that, each board gets a tier:
- **A:** had an eligible role-family job or DFW postings in the last 30 days. Read daily.
- **B:** read every 3 days.
- **C:** empty, or no US postings. Read weekly.

**Things in the current code that a national pass would break, unless handled:**
- `server/daily/status.js:collectionProblems` treats the largest `sourcing-run-*.json` as the "full run" and ignores runs under half that size. A 3,000-employer run would make every daily run look like a manual one. `runStatus` also takes freshness from the newest `sourcing-run-*.json`. So the national pass writes `national-run-<id>.json` and `national-<date>.jsonl`, never files named `sourcing-*`.
- `scripts/match-run.mjs` matches every open job in every location and keeps results for 90 days. Storing all national role-family jobs (about 4 per board) would add about 10,000 location-hidden rows a day to `match_results`.
- `store.syncBoardRejections` keeps a row for every rejected posting, and keeps near-misses forever. A national pass reads about 400,000 postings, which would swamp the table.
- `sourcing_runs.stats` stores the full per-employer array, and nothing prunes it.
- `server/sourcing/reads.js:coverage` counts employers refreshed in the last 3 days. Thousands of rotating national employers would distort the Companies numbers.
- Backups are full copies, capped at 200 MB in total (the `server/config.js` defaults). The bigger the store, the fewer backups are kept.

**Lean storage for national boards:**
- **Jobs:** store only role-family jobs whose `locClass` is `dfw`, `remote_us` or `unknown`. `seen` still lists every ID, so a stored job that moves to an ineligible location closes as `filtered`. That logic already exists in `syncBoardJobs`.
- **Rejections:** store only near-miss titles in an eligible location, expiring after 30 days, with nothing kept forever. Everything else becomes counts in the run stats.
- **Run stats:** `sourcing_runs.stats` keeps only totals for national runs. The full detail goes to the log file.
- **Reports:** `coverage` and `insightsInputs` leave out national employers and national runs.

## 5. Work items

Each item is one PR on its own branch off `main`, listed in merge order.

Every PR closes out the same way:
1. Tests written first.
2. `npm test`, the secret scan, and `scripts/ci/local.mjs`.
3. code-reviewer on the diff, plus security-reviewer where noted.

Tests use `test/sourcing/helpers.js:fakeHttp` and fixtures, with no network.

Three items add migrations: WI-3 (v7), WI-6 (v8) and WI-9 (v9). Each takes the next free number at rebase time.

### WI-0. Funnel report by source (branch `sourcing/funnel-report`)

| Gain | Effort | Risk |
|---|---|---|
| None directly. It measures everything else, before and after. | 0.5 day | Low |

**Files:**
- New `server/sourcing/funnel.js`: pure queries.
- New `scripts/funnel-report.mjs`, with `--db`, `--days`, `--json` and `--out`.
- New `test/sourcing/funnel.test.js`.
- A short section in `docs/SOURCING.md`.

**Design:**
- Open the database read-only (`new DatabaseSync(file, { readOnly: true })`). Never use `openStore`: it would run a branch's migrations on the live store.
- Group by the employer's provenance source and by ATS.
- **Per group:**
  - boards ok and postings read
  - open role-family jobs, and open eligible jobs
  - jobs shown, and jobs hidden by `reason_group`
  - shown per eligible job, and shown per board
- **Overall:**
  - new distinct jobs shown per day (the first `run_date` on which a `dedupe_key` was shown)
  - the backlog of shown jobs Tyler hasn't acted on
  - dead and unverified counts from `check_state`
  - row counts per table, and the store's file size
  - run durations and request counts

**Tests:** an in-memory store seeded with a few employers, jobs and match rows, with each number asserted.

**Measuring:** run it before WI-1 and save the output to `data/reports/` as the baseline.

### WI-1. Location classifier fixes (branch `sourcing/location-fix`)

| Gain | Effort | Risk |
|---|---|---|
| Fewer than 10 more eligible jobs; 0 to 1 more shown | 0.5 to 1 day | Medium: it changes which stored jobs are eligible |

The real value is elsewhere:
- It removes false DFW matches.
- It reclassifies most of the 142 "unknown" jobs.
- That saves Workday detail fetches, because `mightBeEligible` treats an unknown location as worth a request.

**Files:** `server/sourcing/classify.js:classifyLocation`, `test/sourcing/classify.test.js`.

**Filter changes:**
1. A DFW city name followed by a non-Texas state ("Arlington, VA", "Mansfield, OH", "Plano, IL") is not `dfw`. Mirror the logic already in `seeds.js:isDfwHeadquarters`.
2. Accept "City ST" with no comma and the state in capitals ("McLean VA", "Riverwoods IL").
3. Map large US cities written without a state (San Francisco, Palo Alto, New York, Seattle and so on) to `us_other`.
4. Extend `NON_US_RE` with the countries and cities it missed (Penang, Sweden, Bulgaria, Hungary, Israel, Korea, and a fuller country list).
5. "Hybrid", "In-Office" and empty locations stay `unknown`.

**Dead-link coverage:** unchanged.

**Tests:** table-driven cases, including every example from the funnel report. Multi-location strings stay DFW when any location is in DFW ("Dallas, TX; Arlington, VA" is `dfw`).

**Measuring:** the funnel report's unknown count (target: under 40), plus a hand check of 20 jobs classified as DFW.

### WI-2. Wider title families (branch `sourcing/title-families`)

| Gain | Effort | Risk |
|---|---|---|
| About 233 currently rejected postings would match. At the current 21.6% location rate, that is about +50 eligible and +6 shown now, then roughly +25% on every later source. | 1 day | Medium: false positives |

The 233 break down as: Integration 120, Implementation 52, Operations Engineer 28, Automation 16, Support Analyst 15, Application Analyst 2.

**Files:**
- `server/sourcing/classify.js:ROLE_FAMILIES`
- `test/sourcing/classify.test.js`
- A new fixture of real rejected titles exported from the `rejections` table.

**Filter changes.** New titles map into the existing families, so `profile.targetFamilies` and `engine.js:hardFilterReasons` need no change.
- **`app_support`:**
  - implementation engineer
  - integration(s) engineer, solutions integration engineer
  - technical implementation specialist or consultant
  - application(s) analyst or administrator
- **`sre_devops`:**
  - production engineer
  - operations engineer, bare or with a technical qualifier (IT, cloud, systems, infrastructure, platform, data center, site, service)
- **`tech_support`:** support analyst, bare or with a qualifier (operations, production, product, technical, software). The billing, sales and customer-service terms in `EXCLUDE_TITLE` still apply.
- **NOC** is already matched (`noc`, `network operations`, `operations center`). Add tests only.
- **Stay out:**
  - anything with "Manager"
  - bare Systems Engineer, Software Engineer, and Data or Business Analyst
- **Decision D5:** bare "Automation Engineer" and bare "Implementation Consultant/Specialist" stay off until Tyler says yes.

**Risk:** "Production Engineer" at a plant is a manufacturing job. `EXCLUDE_TITLE` catches titles that say manufacturing or process, and the rest should score low.

**Dead-link coverage:** unchanged.

**Tests:** every fixture title has an expected family or an expected rejection. Every existing test still passes.

**Measuring:** for a week, the role-family count, the shown count, and the "Not for me" reasons given on the new titles.

### WI-3. National pass plumbing and store growth controls (branch `sourcing/national-pass`)

| Gain | Effort | Risk |
|---|---|---|
| None on its own, apart from moving the ~95 legacy national boards out of the 40-minute daily budget. It enables WI-4 to WI-6. | 2 to 3 days | Medium-high: it touches the store and the pipeline. Add security-reviewer, since it also writes files. |

**Files:**
- **`server/sourcing/cli.js`:**
  - `--set national`, `--ats`, `--stop-at HH:MM`
  - `--seeds` accepts several files
  - tier ordering
  - `national-` names for the log and run files
- **`server/sourcing/pipeline.js:runPipeline`:**
  - a new `storage` option (`{ ineligible: 'skip', rejections: 'eligible-near-miss' }`), applied in `fetchBoard`
  - a `runKind` field in the stats
  - a totals-only `finishRun` for national runs
- **`server/sourcing/store.js`:**
  - Migration 7: adds `employers.scope`, plus `last_relevant`, `last_eligible`, `dfw_postings` and `us_postings` on `employer_boards`.
  - `markBoard` extended.
  - New `compactClosedJobs`: nulls the description of jobs closed more than 60 days ago that have no action or application.
  - New `pruneRuns`.
- **`server/sourcing/reads.js:coverage` and `insightsInputs`:** leave out national employers.
- **New** `scripts/deploy/national-run.cmd` and `scripts/deploy/run-national.bat.template`.
- **New** `data/seeds/national-employers.json`, seeded with the legacy boards only.
- **`scripts/build-dfw-seeds.mjs:nationalSeeds`:** stop merging the legacy boards into the daily seed file. Do this in a second commit, after one good national run.
- Docs.

**Open point (decision D6):** keeping hidden `match_results` rows for less time (for example 21 days) would cut growth a lot. First check who reads old hidden rows: `scripts/label-report.mjs` and `server/matching/traits.js`.

**Dead-link coverage:** the same kind as today. Tier B and C boards are read less often, so a board-read closure can lag by up to 3 or 7 days. `verify.js:checkTargets` still checks every shown, saved or applied job each morning, so a dead job drops off before Today.

**Tests:**
- `pipeline.test.js`:
  - lean storage skips ineligible jobs
  - a stored job that becomes ineligible closes as `filtered`
  - the rejection limits hold
- `store.test.js`:
  - migration 7 on an old store
  - compaction keeps jobs that have actions
  - run pruning
- A national run writes no file matching `^sourcing-run-`.
- Tier ordering, tested as a pure function.

**Measuring:**
- the daily run's duration and deferred count, which should fall
- the store's file size, before and after
- no new banners on the page

### WI-4. Common Crawl discovery of Greenhouse and Ashby boards (branch `sourcing/cc-discovery`)

| Gain | Effort | Risk |
|---|---|---|
| About +50 to 80 standing shown, +1 to 4 new per day | 2 days, plus a one-off discovery run of a few hours | Medium |

How the gain is estimated:
- **Candidates:** about 2,000 to 2,500 Greenhouse slugs and about 700 Ashby slugs.
- **Validation:** assume 60% to 75% pass.
- **Yield:** long-tail boards give 0.3 to 0.7 eligible jobs each, against about 1.0 for the legacy boards. That is +600 to 1,600 eligible.
- **Shown:** +25 to 60 at the measured 3.5%, up to +120 at 12%. Planning figure: +50 to 80 standing.

**Files:**
- New `server/sourcing/sources/commoncrawl.js`. It is pure: it builds the CDX URL, parses lines, and maps URLs to `{ ats, boardKey }` with `ats/detect.js:detectFromUrl`.
- New `scripts/discover-boards.mjs`: one thread, a slow interval, and extra retries for the unreliable CDX service.
- New `scripts/validate-boards.mjs`, modelled on `scripts/verify-national-boards.mjs:locate`.
- `data/seeds/national-employers.json`: generated, with provenance (crawl ID, a sample URL, the date checked).
- Tests and docs.

**Validation rules:**
- The board must fetch live through the existing adapter.
- A 404 is dropped.
- Zero postings puts the board in tier C.
- A board whose postings include no US or US-remote job is dropped.
- Boards already in `dfw-employers.json` are skipped.

**Risks:**
- Stale or test slugs: validation handles these.
- Non-US companies whose bare "Remote" reads as `remote_us`: partly handled by the US-posting rule.
- Poor company names: see section 10.
- Load on `boards-api.greenhouse.io`: one request per board, tiered, about one per second.

**Dead-link coverage:** Greenhouse and Ashby return the whole board in one read (`pipeline.js:FULL_FEED_ATS`). A job missing from a complete read closes within about a day. Shown jobs also get the daily `checkPosting`.

**Tests:**
- CDX fixture lines to slugs: both `boards.greenhouse.io` and `job-boards.greenhouse.io`, junk path segments, duplicates.
- Validation verdicts with `fakeHttp`.

**Measuring:** the funnel report row for source `common-crawl-cdx`: boards ok, eligible per board, shown per eligible. Refresh the discovery monthly.

### WI-5. Workday tenants with DFW triage (branch `sourcing/workday-national`)

This item covers employers with DFW offices whose headquarters are elsewhere.

| Gain | Effort | Risk |
|---|---|---|
| About +40 to 60 standing shown, +1 to 2 new per day. The least certain estimate in this plan. | 2 to 3 days | Medium-high: Workday rate limits |

How the gain is estimated:
- **Candidates:** about 2,000 to 2,800 tenants, perhaps 1,500 of them real.
- **DFW presence:** if 15% to 25% post DFW jobs, that is 250 to 400 employers.
- **Shown:** at the Wikipedia-DFW yield of 0.13 shown per board, about +30 to 50, plus remote-US roles.

**Files:**
- **`server/sourcing/ats/workday.js:fetchJobs`:** a `triage` option.
  - Read the sitemap only (one request).
  - Classify the stubs with `classifyRole` and `classifyLocation`.
  - Skip the search top-up when the sitemap worked.
  - Fetch details only for stubs that might be eligible. That rule already exists, with a cap of 25.
- **`server/sourcing/pipeline.js`:** record `dfw_postings` for each board.
- **`scripts/discover-boards.mjs` and `scripts/validate-boards.mjs`:**
  - Workday keys (`tenant|wdN|site`), at most two sites per tenant.
  - Drop sandbox and implementation tenants by name pattern, and tenants with zero postings.
- **Tiering:** tenants with DFW postings or an eligible job are tier A.
- Tests.

**Filter changes:** none. It depends on WI-1 for cheap, correct location triage from URL slugs.

**Dead-link coverage:**
- A sitemap read is `complete: true`, so jobs missing from it close.
- Workday job pages are built by script, so `classifyPosting` often answers only "page opened". As today, the board read is the main way jobs close.
- Tier A boards are read daily, so shown jobs come from boards read that day.

**Tests:**
- Sitemap fixtures, checking the triage counts.
- No search or detail calls when nothing is eligible (assert on `fakeHttp.calls`).
- Cap behaviour.

**Measuring:** Workday lane requests and 429 responses per pass, and the funnel row for the `dfw-office` scope with its own shown-per-eligible figure.

### WI-6. JazzHR feed (branch `sourcing/jazzhr`)

| Gain | Effort | Risk |
|---|---|---|
| About +20 standing shown, under 1 new per day | 2 days | Medium |

How the gain is estimated:
- **Candidates:** about 1,031 job URLs nationwide have role words in them. The share that is DFW or remote is unmeasured.
- **Eligible:** assume 10% to 18%, so +100 to 180.
- **Shown:** small employers ask for less seniority, so assume 12% to 23%: +12 to 40.

**Files:**
- **New `server/sourcing/feeds/jazzhr.js`:**
  - Read the five sitemaps that `app.jazz.co/robots.txt` declares, via `http.robotsSitemaps`.
  - Parse `<co>.applytojob.com/apply/<id>/<slug>`.
  - Filter the slug with `classifyRole` before fetching any page.
  - Read pages with `ats/jsonld.js`.
- **New** `server/sourcing/feeds/run.js` and `server/sourcing/feeds-cli.js`.
- **`server/sourcing/http.js:host`:** one shared rate lane for `*.applytojob.com`.
- **`server/sourcing/store.js`:**
  - Migration 8: `feed_seen`, a small table of URL verdicts, so ineligible pages are not fetched again.
  - New `touchJobs`.
- **`server/sourcing/liveness.js`:** add `jazzhr` to `MARKUP_READERS`.
- `server/sourcing/origin.js`, tests, docs.

**Why `touchJobs` is needed:** `syncBoardJobs` closes an open job as `filtered` when it is in `seen` but not among the jobs passed in. A job that is still listed but wasn't re-fetched must be touched first, or it would wrongly close. This is easy to get wrong and needs its own test.

**Each company becomes an employer** with the board `jazzhr:<co>`, so the Companies pages and Autopilot treat it as an employer site.

**Dead-link coverage:**
- A URL that drops out of the sitemap is marked missing, then closes via `syncBoardJobs`.
- For shown jobs, `checkPosting` treats a page that lacks the job's markup and title as dead (the `MARKUP_READERS` rule). It also honours `validThrough`.

**Risks:**
- Volume: never fetch all 106,000 pages, and cap new page fetches per run.
- Titles taken from URL slugs can miss roles.
- How a closed JazzHR page looks has not been seen yet.

**Tests:**
- Sitemap and page fixtures.
- The slug filter.
- The `feed_seen` skip.
- The touch-then-sync case.
- Liveness fixtures for a live page and a removed one.

**Measuring:** the funnel row for `jazzhr`, pages fetched per day, and the eligible share of fetched pages.

### WI-7. Himalayas as board discovery (branch `sourcing/himalayas-discovery`)

| Gain | Effort | Risk |
|---|---|---|
| Perhaps 200 to 400 new boards after overlap: +5 to 20 standing shown | 1.5 days | Medium: how Himalayas' terms apply (decision D3) |

Himalayas finds employers that hire remotely in the US, including Lever boards, which Common Crawl can't see.

**Files:**
- New `server/sourcing/feeds/himalayas.js`.
- New `server/sourcing/leads.js`:
  - pure `matchLead`, reusing `liveness.js:namesTitle` and `normalize.js:normText`
  - `resolveEmployer`
- A seed overlay, `<data>/seeds/lead-employers.json`, read by the national CLI.
- Tests.

**Design:**
1. If a job's `applicationLink` is on a supported ATS host, `detectFromUrl` gives the board.
2. The board is validated live, and must list a job with a matching title before it is added.
3. From then on, jobs come from the employer's own board. Nothing from Himalayas is displayed, and Himalayas pages are never crawled.

**Dead-link coverage:** jobs come from employer boards, so the normal paths apply.

**Tests:** feed fixture to leads; link to board; a link that isn't on an ATS gives no board.

**Measuring:** boards added per week, and their funnel row (`lead-discovered`).

### WI-8. Policy for keyed APIs, and USAJobs (branch `sourcing/usajobs`)

| Gain | Effort | Risk |
|---|---|---|
| Low: perhaps 5 to 25 eligible federal IT jobs in DFW or remote, 1 to 5 shown. Only if Tyler wants federal roles (decision D2). | 1.5 days | Medium: policy and secrets. security-reviewer required. |

**Files:**
- **`server/sourcing/http.js`:**
  - A `termsGovernedApis` option (exact host plus path prefix, empty by default), used in `assertAllowed`.
  - Key parameters redacted from logged URLs and from `HttpError` messages.
- **New** `server/sourcing/keys.js`: reads environment variables only.
- **New** `server/sourcing/feeds/usajobs.js`.
- **Docs:** a "Keyed APIs" policy section in `docs/SOURCING.md`.
- Tests.

**Policy to document:**
- robots.txt governs crawling.
- A documented API that issued Tyler a key, and whose terms permit this use, is governed by those terms.
- The exception covers the exact API host and path only. It applies only when a key is present and `CLEARLIST_KEYED_APIS` names the API, and never to HTML pages.

**Details:**
- The API requires the registered email as the User-Agent. It is sent only to `data.usajobs.gov`.
- The posting URL is the official usajobs.gov announcement, shown with a USAJOBS credit.
- `isEmployerPosting` returns a separate value, `official`, so Autopilot can decide. It probably cannot apply through login.gov.

**Dead-link coverage:**
- Jobs past their `ApplicationCloseDate` are dropped when read.
- A job missing from a complete search read closes.
- Shown jobs get `checkPosting` on the announcement page. If that site's robots.txt forbids it, the job stays "unverified".

**Tests:**
- Search fixture to jobs.
- The closed-date drop.
- The robots exception applies only to the configured host and path.
- Keys never appear in logs or errors.

**Measuring:** the funnel row for `usajobs`.

### WI-9. Adzuna as leads, matched to employers (branch `sourcing/adzuna-leads`)

| Gain | Effort | Risk |
|---|---|---|
| Mainly finding employers with DFW jobs: perhaps 50 to 100 that can be resolved, at 0.13 shown per board, so +6 to 13 shown. Also a kept list of unmatched leads, possibly hundreds, which Autopilot can't use. | 2 to 3 days | Medium-high: terms, duplicates, name matching. security-reviewer required. |

It depends on WI-7 (`leads.js`) and on WI-8 (the policy and the redaction, since Adzuna keys travel in the query string).

**Files:**
- New `server/sourcing/feeds/adzuna.js`.
- `server/sourcing/store.js`, migration 9: a new `aggregator_leads` table.
- `server/sourcing/leads.js`.
- Funnel report rows.
- Tests.

**`aggregator_leads` columns:**
- source and external ID
- company, title, location and link
- attribution label and link
- state, and the matched job's ID
- first-seen, last-seen and closed dates

**Lead states:**
- **`matched`:** company and title match an open `sourced_jobs` row. Nothing new is shown; the match confirms coverage.
- **`board_added`:** the company name exactly matches a validated board in the discovery index, and that board lists the title.
- **`employer_posting_not_found`:** kept, tried again on every run, and never dropped.

**Limits:**
- No guessing at company domains.
- A small daily budget of API calls.
- Staffing agencies are still caught by the engine's agency rule.

**Display:** nothing from Adzuna is shown in this item, so its labelling requirement does not apply yet.

**Dead-link coverage:** matched and board-added jobs are employer postings, under the normal checks. Unmatched leads are not on Today.

**Tests:**
- The matching table: company suffixes like Inc and LLC, near-miss titles, the wrong company.
- State transitions.
- Parsing a search fixture.

**Measuring:** leads in each state per week, and the share resolved to an employer posting.

### WI-10 (deferred). Show unmatched leads with attribution

This item touches `server/daily/render.js` and `server/daily/app.js`, so it waits until PRs #56 to #59 merge. It needs the visual gate.

- Leads go in their own "Leads" list, not ranked on Today.
- Each lead is labelled "employer posting not found", with the Adzuna label and link (or the Himalayas link and the unchanged `applicationLink`).
- A lead is shown only if the API returned it within the last 24 hours.
- `isEmployerPosting` keeps leads away from Autopilot.
- Whether to build this at all is decision D4.

### Not planned

- **Paycom, Paylocity, Dayforce:** their terms and endpoints are unverified. A research spike only.
- **BambooHR, Recruitee, Teamtailor:** they need lists of company slugs first.
- **Remotive, RemoteOK, Jobicy:** low volume, and no links to employer sites.

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| National boards convert poorly (3.5% measured). | WI-5 and WI-9 target employers with a DFW presence. Measure by source, and stop adding national boards if shown per board stays under 0.02. |
| The store grows. | Lean storage, compaction and run pruning in WI-3. The funnel report prints the file size. |
| Rate limits at Workday and Greenhouse. | A separate time window, tiers, the existing 429 backoff, and `--stop-at`. |
| False eligibles: the wrong DFW city, or a non-US "Remote". | WI-1 goes before WI-4, and validation applies the US-posting rule. |
| Migration numbers clash with the auto-apply thread. | Migrations are additive; renumber at rebase and merge in the order above. |
| The page floods with 150+ jobs. | Not addressed here. Today is sorted by score, and the cutoff for showing a job is Tyler's setting. |

## 7. What Tyler must do

1. Register the second scheduled task for `run-national.bat` (the WI-3 PR will include the command). Say whether the PC is on at night (decision D7).
2. If D2 is yes: register a free USAJobs API key, and set `USAJOBS_API_KEY` and `USAJOBS_EMAIL`.
3. If D1 is yes: set `ADZUNA_APP_ID` and `ADZUNA_KEY` for the scheduled task. The values are already in the Resume Copilot `.env`.
4. After WI-2, review a sample of the newly matched titles.

## 8. Decisions for Tyler

| | Question | Default |
|---|---|---|
| D1 | Allow keyed APIs (USAJobs, Adzuna) under the WI-8 policy, even though their hosts' robots.txt says `Disallow: /`? | No |
| D2 | Do you want federal jobs at all? They come with citizenship and grade rules, and you apply on usajobs.gov. | — |
| D3 | Is it acceptable under Himalayas' terms, as you read them, to use Himalayas only to find employer boards and display nothing of theirs? | — |
| D4 | Should unmatched aggregator leads appear at all? If so, on their own list (recommended) or on Today? | — |
| D5 | Include bare "Implementation Consultant/Specialist" and bare "Automation Engineer"? | Off |
| D6 | Keep hidden match results for 21 days instead of 90? | — |
| D7 | Run the national pass at night, with results ready by 08:00 (recommended), or after the daily run, with results late in the morning? | — |

## 9. Success criteria

- [ ] A funnel report baseline is saved before WI-1 and re-run after each item.
- [ ] A standing list of at least 100 shown jobs within two weeks of WI-4 and WI-5 going live.
- [ ] At least 4 new distinct jobs shown per day, up from about 0.5.
- [ ] Zero dead postings on Today: the verify logs' `deadJobs` is empty after the morning check.
- [ ] The daily run still finishes within 40 minutes, and the national pass ends before 07:45.
- [ ] The store and its backups stay within the 200 MB backup limit.
- [ ] No aggregator lead is offered to Autopilot, and every unmatched lead has a stored state.

## 10. Not yet confirmed

- **The researcher's figures:** Common Crawl slug counts, JazzHR URL counts, and the terms verdicts.
- **The 3.5% national conversion rate:** it comes from one day.
- **Company names:** whether Greenhouse's board endpoint, Ashby's posting API and Workday's detail response return the company's name. If not, the fallback is a tidied-up slug, which weakens dedupe and lead matching.
- **Greenhouse, Ashby and Workday limits:**
  - rate limits on Greenhouse and Ashby, and whether they support conditional requests
  - whether Workday sitemaps are complete for very large tenants
- **JazzHR:**
  - what a removed page returns
  - whether its sitemaps carry `lastmod`
  - whether all `applytojob.com` subdomains share one backend
- **USAJobs, Adzuna and Himalayas:**
  - USAJobs: robots.txt on `www.usajobs.gov`, and the wording on a closed announcement
  - Adzuna: its rate limits
  - Himalayas: whether its `applicationLink` is the employer's own URL
- **Pruning and readers of old data:**
  - the store's current file size
  - whether anything prunes `sourcing_runs` or old log files (none was found)
  - who reads old hidden `match_results` rows
- **The scheduled task:** how it is registered. `cutover.ps1` is outside this repo.
- **Scoring:** Tyler's profile (`targetFamilies`), and how the engine scores the newly matched titles.
- **Legacy board count:** the funnel says 112 legacy boards read ok, while `national-boards.json` has 95 entries with an ATS. These have not been reconciled.
