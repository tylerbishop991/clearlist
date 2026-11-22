# Jobs screening and listing freshness

**Plan status — approved by Astra after review.** Build and demonstrate one slice at a time on the copied Jobs preview. Production promotion and the default freshness setting each have a separate decision point.

A job seeker should see their screening settings and when Clearlist last found the exact listing on the employer’s board before opening the posting. A source sighting establishes public availability at a particular time. The employer’s hiring intent remains unknown.

## 1. Show screening settings and the source observation

Keep the existing list membership. Put the current location, enabled seniority rule and required-years limit in one compact line with **Edit filters**. Read the effective profile and settings. Changes continue through the existing settings and re-match operation. A save can succeed while re-matching fails. Label the strip **Current settings** and date the scored results separately. Show a pending or failed re-match when known. A future claim that a particular result passed the current settings requires matching stored run context. If showing counts for an individual rule, use its stored rejection ID. Several rules can apply to one job.

Show the employer source link and **Last seen on employer site** on each result and its detail page. Take the link, employer board, external listing ID and sighting time from the same stored copy. Use **Posted** only for a known publication date. Use **First seen** for first discovery and **Source date unavailable** when needed. A match refresh or failed board check cannot refresh a listing’s sighting time.

Prefer the open copy identified by the saved match. If another open copy supplies the displayed posting, show its own source evidence and mark its fit as awaiting re-match. Keep the existing job group and action history reachable.

**Preview demo.** Inspect a fresh row and an older one on phone and desktop. Give two copies of one job different URLs and sighting dates, then check that the displayed URL and date belong together. Re-match the same jobs and settings without crawling. Observation times and list membership should be identical. Save a filter change with a failed re-match and verify the two states are distinguishable.

## 2. Establish when a listing actually left a source

Extend each adapter result with inventory coverage (`complete`, `partial` or `unknown`) and the stable external IDs observed on that board. Collect IDs before role, location and detail-fetch filtering. Coverage defaults to `unknown`. Start with one full-feed adapter whose payload shape, IDs and pagination can be validated. A capped search, missing pages or ambiguous empty response supplies insufficient evidence of absence.

Positive sightings update the exact source copy. A validated complete inventory can establish that an ID left that board. An explicit terminal response specific to that listing can also establish removal. Keep the previous sighting on an omitted ID after a partial, failed or deferred check. If an observed listing changes to an ineligible role, record its presence and invalidate its previous fit. Retain robots checks, rate limits and crawl budgets.

Reserve a monotonically ordered attempt per board before fetching. Commit observations, coverage, removal events and board result together. Reject a late result from an older attempt once a newer attempt has committed. Attach source provenance to each new removal or reopening event. Multiple simultaneous IDs for the same company, title and city are multiple listings. Describe an observed reappearance under a new ID as a possible repost.

Use additive storage changes. Preserve historical rows, events, dates and decisions. Legacy closure and repost records retain an unknown basis until new source evidence establishes a state. A later sighting can reopen a previously closed row. Keep historical records accessible and prevent older writers from creating authoritative events during rollback.

For future matching runs, select the most recently seen eligible open copy per job group, with a stable ID tie-breaker. Score that copy and record its ID. Use that same copy for its source link, observations, employer text and fit evidence. A change of representative requires a new score before its fit is presented as current.

**Preview demo.** Start with two source IDs. A capped scan finding only one leaves the other’s last-seen date intact. A later complete inventory missing that ID records removal. Replaying an older fetch cannot reverse the result. Exercise a changed title, a reopened ID and two simultaneous copies. Verify existing application and decision records still resolve.

## 3. Trial a reversible 48-hour view

On **For you**, offer **Seen in the last 48 hours** and **All matches**. The first requires an eligible open listing with a valid positive source sighting between the time of the request minus 48 hours and the request time, inclusive. Use elapsed UTC time. Older, missing, malformed or future observations fall outside this view. Confirmed removal takes precedence. Recent sightings from partial inventories qualify. A later unsuccessful check leaves the original time in force.

Keep older or uncertain open matches one click away. Long-running and reopened listings may qualify. Apply the gate to **For you** after personal screening and before counts and pagination. Search, pagination and return from detail carry the allowlisted Jobs query. **All open** and **Filtered out** keep their existing scope and remember the freshness selection when returning to **For you**. **All matches** restores the personal matched list.

Freshness is a view preference. Keep personal screening settings, scores and decision records independent. Preserve the existing job-group key for Save, Applied, Pass and Undo. Read saved or applied history by that key so previously acted-on jobs remain reachable after a listing ages out or closes.

**Preview demo.** With a fixed clock, test two equally scored jobs on opposite sides of the boundary, a sighting exactly 48 hours old and an unknown date. Advance the clock without crawling. Follow a result and return to the same filtered list, then restore all matches. Verify the same saved and applied records throughout.

**Default decision.** Start the trial with all matched jobs visible. The proposed 48-hour window allows roughly one missed daily check. Compare the counts and inspect the specific useful matches it would hide, including after a missed run. Adopt it as the default only after the product owner reviews those results. The daily release has its own approval boundary.
