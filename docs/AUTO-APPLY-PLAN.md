# Clearlist hands-off apply + linked inbox: implementation plan (v3)

Date: 2026-12-02. Status: plan only, no code. Supersedes `plan-v2.md`. Revised against `review-opus.md` (37 findings, v2) and `review-fable.md` (24 findings, this version). The revision log at the end covers both. Factual claims carry a source URL. "(reviewer check)" marks facts a reviewer confirmed today. Anything nobody confirmed is marked **unverified**.

---

## 0. The short version

1. **Hands-off is the target, reached by the shortest path.** You give written standing consent once. Clearlist then submits every job that meets your rules, with no daily button. The build order is a thin path straight to that on Greenhouse (12 small steps), with the full inbox and everything else after.
2. **No API shortcut exists.** Greenhouse, Lever and Ashby submit APIs all need the employer's key, so Clearlist drives the employer's normal web form in a visible browser on your PC, from your home connection, with nothing hidden.
3. **The honest ceiling is well under 100%, and one new fact lowers it.** Greenhouse scores applicants with reCAPTCHA and may ask for a code sent by email. Clearlist treats that as a bot check and hands it to you. Base case 20 to 35% of your jobs fully automatic, pessimistic 5 to 15%. A two-day test (M0.5) with a numeric go/no-go replaces the guesses.
4. **"Hands-off" still needs your PC on, awake and logged in to Windows** during the run window, because the browser is visible. Clearlist wakes the PC for the window and does not steal focus.
5. **Your plain, real email address goes on applications.** How Clearlist reads replies is decided by a 15-minute test: Google's read-only access for a personal app if it works, otherwise a small dedicated mailbox fed by forwarding.
6. **Code does the clicking and the deciding. Agents only label things**, with tools switched off, and code checks every output. Before every Submit, Clearlist reads the filled form back and compares it with what was approved.
7. **Never automated:** LinkedIn Easy Apply, Indeed Apply, CAPTCHAs, bot checks, sites whose terms ban automated access. Better than globalwork means fewer, better applications that provably landed, each tied to its emails.

---

## 1. Honest expectations

**What "hands-off" means here.** Under standing consent, Clearlist opens the form, fills it, uploads an approved résumé, reads the form back, submits, checks the confirmation page, then matches the confirmation email. You do nothing. The PC must be on, awake and logged in to Windows (C10).

Things that stop a job from being fully automatic, none of which can be engineered away inside your rules:

- **CAPTCHAs, bot scoring and bot walls.**
  - Greenhouse: "uses Google's reCAPTCHA to help keep robots and spammers from easily applying", scores "mouse movements and typing patterns", and "a user may be asked to verify their email" by submitting "a code from their email"; it is "automatically built into careers page integrations options 1-4" (https://support.greenhouse.io/hc/en-us/articles/115005448066, reviewer check).
  - SmartRecruiters runs DataDome (https://datadome.co/customers-stories/smartrecruiters-crushes-spam-job-applications-without-disrupting-real-users/). Oracle lets employers enable hCaptcha on "Apply to Job" (https://docs.oracle.com/en/cloud/saas/talent-management/faimh/enable-hcaptcha.html). Workable uses "CAPTCHA for suspicious traffic" (https://help.workable.com/hc/en-us/articles/35293126257815-Managing-AI-generated-and-automated-job-applications). Ashby rejects submissions over an employer-set spam threshold (https://docs.ashbyhq.com/job-board-application-spam-protection).
- **Questions you have never answered.** Mostly cleared in one 15-minute session per ATS (F2).
- **Sites whose terms ban automated access.** Section B.

**Estimated mix once Greenhouse, Lever, Ashby and Workday drivers exist** (estimates; M0 and M0.5 replace them):

| Bucket | Base case | Pessimistic case | What it means |
|---|---|---|---|
| Auto (standing consent) | 20 to 35% | 5 to 15% | Zero touches |
| Auto after one approval | 5 to 10% | 5 to 10% | A new question, an employer-specific essay, a new kind of attestation |
| One human step | 25 to 40% | 40 to 50% | Emailed code, CAPTCHA, sensitive field, existing account |
| Packet only | 20 to 30% | 30 to 40% | Banned or unsurveyed sites; you submit with everything prepared |

Changes from v2 and why: the automatic share's lower ends dropped because an unmodified automated browser is exactly what Greenhouse's scoring is built to notice, and how often it then asks for the emailed code is unknown. If it asks most of the time, Greenhouse jobs move from "auto" to "one human step" (you type a six-digit code; everything else is done). The "one approval" bucket shrank because question mappings are now confirmed in bulk up front.

Caveats:
- **ATS mix.** Until the Workday driver ships, the automatic share cannot exceed the share of your matches on Greenhouse, Lever and Ashby. M0 counts it.
- **Tools that do use evasion report only "roughly 20 to 40% of targeted jobs"** succeeding (https://jobicy.com/tools/how-to/productivity/how-auto-apply-job-services-really-work). Without evasion, expect less unless the mix is favorable. Globalwork's own reviewers say "I had to manually submit 65% of my applications" (https://ca.trustpilot.com/review/globalwork.ai).

**Why quality wins.** Applications per hire went from about 100 in 2021 to 300+ in 2025 (Ashby figures quoted at https://www.jobscan.co/blog/auto-apply-job-tools/). In Greenhouse's 2026 employer survey, 90% of US employers think they may have rejected real candidates because applications looked fake or AI-generated, and 81% caught applicants claiming skills they lacked (https://www.hrdive.com/news/job-candidates-ai-usage-is-obscuring-their-viability-report-finds/875232/). Reported callback rates for fully automated tools are about 1 to 6% (Jobscan link).

---

## A. How competitors actually submit, and how it goes for them

| Tool | How it submits | What is reported |
|---|---|---|
| globalwork.ai | Auto-apply "where eligible"; inbox with a per-user forwarding address (your screenshot shows `@postlybox.com`). Exact mechanics **unverified**; the pattern matches Kombo below. | Trustpilot rating hidden "due to a breach of our guidelines", 180 reviews, 42% five-star, 41% one-star; "The majority of jobs required me to apply manually"; billing complaints (https://ca.trustpilot.com/review/globalwork.ai). A competitor's review (LoopCV, biased) lists $89.99 per 3 months, weak filters, duplicates (https://blog.loopcv.pro/global-work-ai-review/). |
| Kombo "AI Apply" (B2B engine) | New ATS account per application with "a unique proxy email address"; completes email verification and emailed 2FA codes; forwards mail; candidate takes over by password reset (https://docs.kombo.dev/ai-apply-candidate-account-creation). | Clearest public description of the "forwarding address + auto account" design. |
| LazyApply | Chrome extension; bulk applies on LinkedIn, Indeed, ZipRecruiter, Dice; 15/150/1,500 a day; no review (https://6figr.com/blog/?p=780, Jobscan link). | Trustpilot about 2.1 to 2.4 of 5; blank fields, wrong data, failing Indeed CAPTCHA (same sources). LinkedIn bans widely reported; frequency **unverified**. |
| Sonara | Cloud-based, applies on its own (Jobscan, 6figr). | 900 applications, 48 interview requests for one user; duplicates; 40 to 50 applications with 0 interviews for another. |
| JobCopilot | Cloud-based, no review in autopilot (Jobscan). | Trustpilot 3.4. |
| AIApply | Web app plus extension; Auto / Hybrid / Review; 10 to 100 a day (6figr). | Mixed reliability reviews (Jobscan). |
| LoopCV | Cloud-based, 20 to 30+ boards (Jobscan, 6figr). | Trustpilot 4.1; gap between "matched" and "sent". |
| Simplify | Extension autofill; user submits; autopilot beta up to 20 a week (6figr). | 4.9 on Chrome store, 1M+ installs (Jobscan). |
| Scale.jobs | Humans apply by hand (Jobscan). | Vendor-claimed 40 to 60% callbacks, unaudited. |

**Takeaways.** (1) It is all browser automation (Jobicy). (2) Many use anti-detect profiles and spoofed fingerprints (Jobicy); Clearlist will not. (3) Complaints repeat: wrong jobs, wrong or invented answers, failures counted as "applied", duplicates, no proof. Each is a design requirement below.

---

## B. Per-ATS matrix

**The API question, settled (reviewer-confirmed):** Greenhouse submit needs the employer's Basic Auth key, "Any form posts should be proxied by your own servers" (https://docs.greenhouse.io/job-board.html); its read side (job plus questions) is public. Lever apply needs a `key` that "a Super Admin of your account can generate" (https://github.com/lever/postings-api). Ashby `applicationForm.submit` "Requires the candidatesWrite permission" (https://developers.ashbyhq.com/reference/applicationformsubmit).

**Verdict key:** *Caution* = eligible for standing consent; expect challenges. *Human finish* = Clearlist prepares, you do the gated step. *Not allowed / Packet only* = never automated. No ATS is rated plain "Auto OK" any more.

| ATS | Account? | Bot protection and email checks | Terms and robots | Verdict |
|---|---|---|---|---|
| Greenhouse | No. Optional MyGreenhouse account (https://support.greenhouse.io/hc/en-us/articles/43418495049499-MyGreenhouse-FAQ-for-Candidates) | Invisible reCAPTCHA scoring; possible emailed-code challenge depending on the employer's sensitivity setting (reCAPTCHA article above). Fraud report to employers from IP, user agent, email, phone; admin blocklists (https://support.greenhouse.io/hc/en-us/articles/45397232315035-Fraud-Detection-and-Spam-Blocklist-Security-Privacy-FAQ). "Real Talent" tiers bulk automated applications lower (https://www.greenhouse.com/newsroom/greenhouse-real-talent-tm-launches-to-fix-overwhelming-candidate-pipelines-while-combatting-fraud-and-spam-in-hiring) | Vendor candidate terms: read by you at M0 (**unverified** today). `job-boards.greenhouse.io` robots.txt has no active rules (reviewer check, v2 review) | **Caution.** Still the first driver unless M0.5 says otherwise. |
| Lever | No | hCaptcha commonly reported (**unverified**; M0.5) | Vendor terms read at M0. `jobs.lever.co` robots.txt allows all with `Crawl-delay: 1` (reviewer check) | **Caution.** |
| Ashby | No | Spam scoring with silent reject over threshold; fraud detection (https://www.ashbyhq.com/blog/all/ashby-launches-the-first-ats-integrated-fraud-detection-system) | Vendor terms read at M0. `jobs.ashbyhq.com` has `Disallow: /api/` (reviewer check); never requested by Clearlist code | **Caution.** |
| Workday | Yes, per employer (https://www.froghire.ai/blog/why-new-workday-account-each-employer) | Tenant-dependent; verification email and sign-up CAPTCHA common (**unverified**) | Workday's site terms ban robots on "Sites" defined as workday.com, pages referencing the terms, Community, APIs; tenants not mentioned (https://workday.com/en-us/legal/site-terms.html). Each tenant shows its own terms at sign-up. Robots **unverified** | **Caution.** A Candidate Profile with one-time-password sign-in is "expected to be available in early 2027" (https://blog.workday.com/en-us/workday-candidate-profile.html); it may reduce account friction, account model not stated. |
| Oracle HCM | Light email identity check (**unverified** detail) | Optional hCaptcha (Oracle link) | Per employer | **Caution.** |
| Workable | No | WAF, CAPTCHA for suspicious traffic; "AI-assisted" tag (Workable link) | Per employer | **Caution**, low priority. |
| SmartRecruiters | Optional | DataDome | Per employer | **Human finish.** |
| Eightfold, Jobvite, ADP, Breezy, Rippling, Taleo, BrassRing, Phenom, Paylocity, Dayforce, NEOGOV | **unverified** | | | **Packet only** until surveyed (M22). |
| iCIMS, UKG, SuccessFactors | Yes | Varies | Clearlist's sourcing already treats these as forbidding crawling (per the brief; source of each ban **unverified**, recorded at M22) | **Packet only.** Revisited at M22 with the actual terms text. |
| LinkedIn Easy Apply | | Behavioral detection | Bans "bots or other unauthorized automated methods" (secondary capture: https://conductatlas.com/platform/linkedin/linkedin-user-agreement/provision/CA-P-023526/prohibition-on-bots-or-inauthentic-automated-engagement/). You open https://www.linkedin.com/help/linkedin/answer/90586 and https://www.linkedin.com/help/linkedin/answer/a1341387 once at M0 and paste the wording | **Not allowed.** Rerouted. |
| Indeed Apply | | CAPTCHA walls | Bans "Use of any automation, scripting, or bots to automate the Indeed Apply process" (https://www.indeed.com/legal?hl=en, section A.3.5, reviewer check) | **Not allowed.** Rerouted. |

**LinkedIn and Indeed jobs** are matched to the same job in Clearlist's own employer-board data and applied to on the employer's site. No match: you paste the company-site link, or packet only.

**Stance on terms.** Most of the market is unclear. Clearlist: applies once per job for the real applicant with true answers; never hides that it is automated; never answers a bot check; checks robots.txt and the terms of **the host it actually navigates** (C7); treats an explicit ban on automated access as final, with no click-through; keeps volume low. Not legal advice.

---

## C. Execution architecture on the PC

### C1. Pieces

```
Clearlist server (existing, 127.0.0.1:4318, hardened per C8)
  ├─ Queue UI, inbox UI, autopilot settings, counters page
  ├─ Triage          (public read APIs only)
  ├─ Compliance gate (robots.txt + terms record for the navigated host)
  ├─ Autopilot decider (evaluates the conditions; the Runner never decides)
  ├─ Runner          (separate Node child process over stdio; owns Playwright; one job at a time)
  │    └─ ATS drivers
  ├─ Mail fetcher    (read-only)
  ├─ Secrets         (Windows Credential Manager; never served over HTTP)
  └─ Agent wrapper   (C9)
```

The Runner boundary stays because it is a security boundary: the Runner handles untrusted pages, so it gets jobs in and reports events out, and holds no authority.

### C2. Browser

- Playwright driving installed Chrome (`channel: "chrome"`), **always headed**. No headless mode exists in the product.
- Fresh browser context per run; nothing kept on disk. Workday signs in each run with the vault password. Fallback if tenants demand re-verification every time: a per-tenant encrypted session file, as a separate reviewed step.
- Default pipe transport; no `--remote-debugging-port`. The Runner blocks requests to `127.0.0.1:4318` and `localhost:4318`.
- The window opens without taking keyboard focus so a run does not interrupt you (mechanism confirmed at M8, **unverified**).
- **Forbidden techniques, enforced by a build check:** `playwright-extra`, stealth plugins, changes to `navigator.webdriver`, user-agent spoofing, proxies, synthetic mouse paths, CAPTCHA-service SDKs, `--disable-blink-features=AutomationControlled`, `--remote-debugging-port`, `headless: true`.
- Standard automation signals stay on. No custom user-agent token is sent (default; you can change it).

### C3. One form schema, and what "unchanged" means

- The **rendered schema** is extracted from the live page by one extractor. Field identity: the ATS's field id or name attribute where present; otherwise the nearest stable container id plus the label text. Position is not used.
- Each field records label, type, required flag and, for short lists, its options. **Typeaheads and long lists** (school, degree, location) record only the chosen option.
- Public read APIs are for **triage** only. They are never what you approve or what autopilot checks.
- **Conditional questions** are found by rehearsal: a headed fill that enters resolved answers and records every field that appears. Nested conditionals are walked as far as answers exist.
- **"Unchanged" is three checks, not strict equality:**
  1. No field on the page is missing from the packet.
  2. Every answered packet field still exists with the same label, type and chosen option.
  3. Attestation texts are identical.
  A removed optional field does not stop the run.
- **When a later visit reveals a new field:** everything already approved stays approved. If the new field resolves by exact map, the run continues. If not, only that field goes to the queue.
- **Answering an unknown in the queue:** dropdown questions are answered from the options the rehearsal recorded, so the answer is valid on the next visit.

### C4. The run, step by step

1. **Triage** (no browser): robots gate, terms verdict, duplicate check, public-API question list, bank lookup.
2. **Rehearsal** (headed): open the form, extract the schema, fill, upload the résumé, walk conditionals, screenshot each page, build the packet.
3. **Read-back, on every driver:** read each field's value back from the page (text, selected option, uploaded file name) and compare with the packet. Any mismatch stops the run (`readback_mismatch`).
4. **Decision, made by the server:** the Runner sends the packet. The server evaluates standing consent (section E) and returns "go" bound to the packet hash, or "queue".
   - Go: continue in the same window.
   - Queue: close the window. After approval, a second visit repeats steps 2 and 3 and applies the C3 checks.
5. **Last look:** immediately before the click, the Runner extracts the schema once more and confirms the hash is unchanged.
6. **Submit:** write "submit intent" to the database, click once, never retry the click.
7. **Classify the page after the click** into exactly one outcome, each with a positive landmark defined per driver:
   - `submitted_page`: confirmation URL or text.
   - `rejected_validation`: still on the form, error markers, no navigation. Nothing was sent. Goes to the queue with a screenshot. No resubmit, no suspend.
   - `human_step_email_code` or `human_step_captcha`: a challenge appeared after the click.
   - `submitted_unverified`: none of the above.
8. **Verify by email** (C5).

**Supervised runs:** each driver's first three real jobs get one dry-run visit (steps 1 to 3, stop) and then one live visit with you present. All three count toward the trial of five.

**Honest notes on rehearsals.** A rehearsal sends no application, but on these forms **the résumé file is uploaded to the ATS when it is chosen, not at Submit** (reviewer note; M0.5 confirms in the network panel, along with any other background posts). So even a dry-run puts your résumé on the ATS's servers. That is acceptable for jobs you intend to apply to and is one more reason rehearsals only run on jobs that passed triage.

**Workday differences**
- Account creation is an outward act: a candidate record, acceptance of the tenant's terms, an email. It needs "Approval A" per tenant until the Workday consent line exists (added at M20, section E).
- "Save and Continue" stores each page with the employer, so a Workday rehearsal **leaves a draft**. A stopped run resumes into it. If you skip the job, Clearlist shows a "withdraw or delete this draft" reminder; whether candidates can delete drafts varies (**unverified**).
- "Autofill with Resume" is declined where possible; otherwise every experience and education field is cleared and rewritten from the approved résumé's confirmed facts. The read-back in step 3 catches anything left wrong.

### C5. Post-submit verification

1. `submitted_page`: confirmation page seen; screenshot kept.
2. `confirmed_email`: a confirmation email matched within 24 hours.
3. `acknowledged`: any later employer email.

Clearlist records, per employer board or tenant, whether a confirmation email has ever arrived. "This employer sends confirmations" is therefore data. A missing email only counts as a warning where one was expected.

### C6. Rate limits (defaults; change them in settings)

- 10 submissions a day, at least 4 minutes apart, one browser, sequential.
- 1 application per employer per day, 3 per employer per 30 days, unless you override for a job.
- Run window default 8am to 8pm.
- Block page or HTTP 403/429: that tenant or host pauses for 24 hours and resumes by itself. No retry loops. You can pause any ATS by hand.
- A visible CAPTCHA or emailed-code prompt pauses only that job (section H).

### C7. Compliance gate

**robots.txt** (built on the thin path, M6)
- Applies to URLs Clearlist's own code requests, not to sub-resources a legitimately opened page loads.
- Per host, cached 24 hours, matched for `ClearlistAssistant` and `*`, stricter result wins. The `ClearlistAssistant` name is a self-imposed rule for matching; it is not an identity Clearlist announces.
- `Crawl-delay` honored. 404 means no restrictions; timeout or 5xx means treat as disallowed for now (RFC 9309). Disallowed means Human finish for that job.

**Terms, for the host the Runner actually navigates**
- **Greenhouse, Lever, Ashby hosted forms** (`job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`): the page belongs to the ATS vendor. You read each vendor's candidate-facing terms once at M0 and the text, date and your verdict are stored. No agent. Drivers prefer the vendor-hosted URL; whether every employer has one is **unverified**.
- **Employer-hosted or embedded forms, and Workday tenants:** per-host record, built at M20. Code fetches the terms shown for that host; a keyword scan runs; `clearlist-terms-reader` (tools off) returns `no_mention`, `forbids_automated_access` or `unclear` plus the sentence it relied on. Code requires the quote to appear word for word and forces `unclear` if the keyword scan hit but the agent said `no_mention`.
- **Policy (decision 4):**
  - `no_mention` or no terms found: proceed.
  - `forbids_automated_access`: packet only. **No click-through.** Your limit is to respect site terms, and a click does not make a ban respected.
  - `unclear`: one click from you, showing the quoted sentence.
- Honest consequence: tenants whose own terms carry "no robots or automated means" boilerplate become packet only. That will remove some Workday employers from automation.

### C8. Local HTTP hardening

- Reject any request whose `Host` is not exactly `127.0.0.1:4318` or `localhost:4318`.
- State-changing routes need same-origin `Origin` / `Sec-Fetch-Site`, a CSRF token, and a `SameSite=Strict; HttpOnly` session cookie.
- No HTTP route ever returns a secret.
- A typed confirmation phrase is required to enable autopilot the first time and to widen its scope. Resuming after a suspend is one click.

### C9. Agent wrapper

- Invocation: `claude -p --agent <name> --tools "" --disallowedTools "*" --strict-mcp-config --setting-sources project --json-schema <schema> --output-format json --max-turns 1 --no-session-persistence --model <the pinned Haiku id clearlist-tailor uses>`. Flags per https://code.claude.com/docs/en/cli-reference and https://code.claude.com/docs/en/headless (reviewer check). `--bare` is not used because it ignores the subscription login (reviewer check).
- The result is read from the `structured_output` field; if it is absent, that is "no answer".
- **Spawned without a shell**, with an argument array, pointing at the real executable. On Windows an empty-string argument can be dropped when a `.cmd` shim runs through a shell, which would silently leave tools on. That is why `--disallowedTools "*"` is also passed and why the wrapper asserts **from the run's own output** that no tools were available (exact field confirmed in the smoke test, **unverified**).
- `--max-turns 1` together with `--json-schema` is untested (**unverified**); a five-minute smoke test of this exact command is part of M0.5.
- Definition files say `tools: []`. Working directory is a clean folder under `%LOCALAPPDATA%\Clearlist\agent-cwd\` holding only hash-checked agent definitions. Input on stdin. 60-second timeout, one attempt, hand-written validators.
- Any failure (timeout, CLI missing, not logged in, usage limit, invalid output) is "no answer" plus an "agents offline" banner.
- **What leaves the PC:** the text given to an agent goes to Anthropic through the Claude Code CLI. Stated on the onboarding screen.

### C10. Process lifecycle, and what "hands-off" needs from the PC

- A visible browser needs your Windows session. **The PC must be on, awake and logged in during the run window.** Whether runs work with the screen locked is confirmed at M8 (**unverified**).
- Task Scheduler starts the server at logon and wakes the PC at the start of the window; the PC may sleep after the batch.
- During a run only, the Runner asks Windows not to sleep (mechanism confirmed at M8, **unverified**).
- Missed windows catch up on resume.
- Human steps raise a local Windows toast (mechanism confirmed at M8, **unverified**; fallback is a banner plus sound).

---

## D. ATS accounts and secrets

**Account rules**
- Registered to your plain application email. One account per employer tenant, reused.
- `existing_account` is assumed in advance **only when your tracker shows an earlier application on that same Workday tenant**. Otherwise Clearlist attempts sign-up and lets the tenant report an existing account.
- Password: 24 random characters from `crypto.randomInt`, shaped to the tenant's rules, unique, never logged; no screenshots on password pages.
- Existing account: you enter the password once through the terminal tool, or approve a reset request for that one tenant. Resets are never covered by standing consent.
- Sign-up CAPTCHA: handed to you.

**Secrets**
- Windows Credential Manager, one entry per account plus the mail credential, through `@napi-rs/keyring` (https://www.npmjs.com/package/%40napi-rs%2Fkeyring; prebuilt binaries; behavior on your PC confirmed at M2, **unverified**). Fallback `@primno/dpapi` (https://github.com/primno/dpapi).
- SQLite holds only a non-secret index. Nothing in `.env`.
- Protects against another Windows user or a copied disk. Does not protect against malware running as you.
- **Seeing a password:** `node tools/vault.js show workday:<tenant>` in a terminal. No web route, no bulk export. A password reset on the tenant's site always works because every account is on your email.

---

## E. Approval model: standing consent first

| Mode | What you do | When |
|---|---|---|
| **Autopilot (standing consent)** | Nothing | Target mode: every job meeting all conditions below |
| **Queue approval** | Answer or approve the specific thing that is new | Fallback |
| **Supervised** | Watch | Each driver's first three jobs |

**The consent record**
- A written text you accept by typing a phrase. It is **versioned and hashed**, and it **names what it covers**. Version 1, at setup (M4), covers: submitting applications on Greenhouse, Lever and Ashby that meet the conditions below; acknowledging privacy notices on those forms; reusing truthfulness certifications you have confirmed.
- **Widening needs a new consent** (a new ATS, a new attestation class, Workday accounts). Narrowing does not.
- **Workday line, added at M20** after you have watched one live account creation. It says plainly that Clearlist will create accounts in your name and accept each tenant's terms **that you have not read**, and that drafts may be left. Clearlist stores the full terms text and its hash at each acceptance.
- **Emailed codes from a bot check (Greenhouse): not covered. You type them.** This is my reading of your CAPTCHA rule, since the code is demanded because the form's bot score looked automated. It is in decision 2 so you can rule on it after M0.5 shows how often it happens.

**Per-ATS trial.** An ATS switches to autopilot after five submissions that reached `confirmed_email`, with no correction from you. Supervised runs count. A submission to an employer that has never sent a confirmation does not count, and is not held against the ATS.

**Autopilot conditions (all must hold; the server checks them and stores the evidence)**
1. Fit score at or above a **fixed number** you set from the M0 score distribution.
2. ATS past its trial; tenant not paused; robots and terms verdicts clear.
3. Every required field is answered by a profile field or an **exact, confirmed** question map.
4. Free text: optional fields left blank; required ones only via a reusable answer you approved; employer-specific essays go to the queue.
5. **Résumé:** a deterministic role-family rule picks it (the job's role family, from the existing fit classification, maps to one approved résumé). No family or more than one: queue. The file must be byte-identical to an approved résumé by SHA-256. Tailored résumés are never auto-sent; once you approve one it joins the approved list. The packet shows the choice and the reason.
6. **Attestations, by class:**
   - *Privacy-notice acknowledgment* ("I have read the privacy policy"): covered by the consent text. The notice URL and a hash of its text are stored with the application.
   - *Truthfulness certification* ("the information is true"): matched after the employer's name is replaced by a token; confirmed by you once, then reusable.
   - *Everything else* (arbitration, background-check authorization, non-compete, typed signature, terms of use): queue the first time, per exact text.
7. No sensitive field (F4).
8. **No knockout**, defined as a bank key whose value is on your knockout list (F4). Everything else is answered truthfully and sent.
9. Under caps; not a duplicate; bank entries not expired; read-back clean (C4 step 3).

Each autopilot submit stores an **approval record**: consent version id, packet hash, and the evidence for each condition.

**Suspend rules**
- `submitted_unverified` or "Report a problem": that ATS goes to queue-only until you resume it (one click).
- Missing confirmation email where one was expected: flag that application. Two within seven days suspend the ATS.
- Block page: 24-hour tenant pause only (C6).
- `rejected_validation`, emailed code, CAPTCHA: affect only that job.
- Master off switch on the main screen.

**Queue**
- Shows only what needs you: the new question, the new attestation, the essay, or the full packet during supervision. Approvals expire after 72 hours. Duplicates, expiry and posting status are re-checked before every submit.
- "Report a problem with this application" records the incident, suspends that ATS, and shows a contact or withdrawal link if known.

**Packet hash.** Canonical JSON of: job URL and posting ID; ATS and tenant; résumé SHA-256 and the rule that chose it; every field identity, label, answer, and options (chosen option only for typeaheads and long lists); attestation texts and classes; free-text answers; account-creation intent; robots and terms verdicts with dates. Résumés live in a content-addressed folder and are re-hashed immediately before upload.

---

## F. Screening questions

### F1. Answer bank (your facts only), filled at onboarding

- `work_authorized_us`, `needs_sponsorship_now_or_future`
- `salary_expectation`: truthful range per role family; number-only fields use midpoint, low end or "skip if optional", your choice
- `earliest_start`, `willing_to_relocate` = No, `location` = DFW, work-mode preferences, `commute_ok_cities`
- `years_experience:<skill>`: only confirmed skills, whole years; unknown is never zero
- `education_highest`, `certifications`, `over_18`, `background_check_ok`, `drug_test_ok`, `non_compete`, `security_clearance`, `shift_availability`, `travel_percent_ok`
- **`employers_worked_for`**: one list, entered once. "Have you ever worked for {employer}?" answers Yes if the employer is on it, otherwise No.
- **`relatives_at`**: one list, entered once (may be empty). Same logic for "Do you have relatives at {employer}?".
- `how_did_you_hear`: derived per job from the sourcing record; no record gives `needs_answer`.
- EEO questions: default "decline to answer".
- Reusable free-text answers, each approved by you.
- **Knockout list:** which values disqualify. Starter set for you to confirm: not authorized to work; needs sponsorship; under 18; unwilling to relocate when the job is on-site outside DFW.

### F2. Mapping a question to an entry

1. **Normalize:** lowercase, strip punctuation, and **replace the employer's name with a token** so one confirmation covers every employer.
2. **Exact map**, global across ATSs by default (per employer only when you mark it so). The only kind autopilot accepts.
3. **Rule patterns.** Shown as "matched by rule" until confirmed once.
4. **Agent** `clearlist-question-mapper`.
5. No match: `needs_answer`.

**Bulk confirmation, so you are not in the queue for weeks.** When an ATS is added (first at M6 for Greenhouse), Clearlist pulls the question lists for all your current matches on it through the public API, groups identical normalized texts, and shows one screen sorted by how often each appears, with the rule suggestion pre-filled (and the agent's, once M17 exists). One sitting of about 15 minutes confirms most of what autopilot will meet.

### F3. The mapper agent

- Pinned Haiku, tools off per C9. **Input:** question text, field type, bank keys with descriptions. Never your answers or the options.
- **Output:** `{key | "none", reason}`.
- Code checks the key exists and picks the option deterministically from the bank entry's allowed forms; no matching option gives `needs_answer`. Suggestions are shown for confirmation and never count as exact maps until confirmed.

### F4. Knockouts and sensitive fields

- **Knockout:** code checks only the list in F1. A hit means `skipped_knockout` with the question and answer recorded. Answers are never flipped. You can override with "apply anyway, truthfully".
- **Never fill, never store:** SSN or national ID, full date of birth, driver's license, bank details, passport number, mother's maiden name. `human_finish_sensitive`.

---

## G. Inbox

### G1. Address and access

**On applications: your plain Gmail address.** Greenhouse counts "an email address older than one year" as a positive signal (fraud FAQ); Workable flags system-generated addresses; a "+jobs" variant would duplicate your candidate record at employers you already applied to.

**How Clearlist reads replies: decided by a 15-minute test at the start of M3.**

| | D. Gmail API, read-only, Google "Personal" user type, on your main mailbox | A. Dedicated Gmail collector fed by a forwarding filter | B. Hosted mailbox (Fastmail) | C. Own domain + Cloudflare |
|---|---|---|---|---|
| What Google or the provider says | The Personal user type is limited to the account that created it, does "not require OAuth app verification", and is "not subject to the OAuth user cap or 7-day test user token expiration" (https://support.google.com/cloud/answer/15549945, reviewer check). **Whether it actually grants `gmail.readonly` without verification or expiry is unverified.** | App passwords exist, need 2-Step Verification, are revoked on password change, and are unavailable with security-key-only 2SV, Advanced Protection, or work/school accounts (https://support.google.com/accounts/answer/185833). Third-party IMAP access continues (https://support.google.com/mail/answer/16604719) | Read-only API tokens, not on Basic plans (https://www.fastmail.help/hc/en-us/articles/5254602856719) | 25 MiB per message, 200 rules (https://developers.cloudflare.com/email-service/platform/limits/) |
| Setup for you | Create a Google Cloud project and consent once | New Gmail account, forwarding filter, occasional filter updates | New address on applications | Domain, Worker, new address |
| Coverage | All job mail, including recruiters writing from company addresses; no filter | ATS-system mail plus what the filter catches; mail in Spam is not forwarded | All mail to the new address | Same |
| What the credential can do | **Read only.** Cannot send or delete. | Read, change, delete and send, but only on a mailbox holding forwarded copies | Read only | Pull from your Worker |
| If the credential leaks | **All your mail is readable, including password-reset links for other services.** That is the real cost. | Only forwarded job mail is exposed | Only job mail | Only job mail |
| Employer trust | Best | Best | Lower | Lowest |

**Recommendation:** D if the M3 test passes; otherwise A, with the filter widened by subject phrases ("your application", "thank you for applying", "interview") and Clearlist prompting you only when a new employer's domain is missing. Under D, Clearlist's code only ever queries by ATS sender domains, the domains of employers you applied to, and a short list of job phrases; it does not download other mail. That limits what Clearlist stores, not what a stolen token could read. If that leak scenario worries you more than the filter upkeep, choose A outright.

**The M3 test, with pass criteria:** create a Personal-type OAuth client; request only `gmail.readonly`; confirm (1) consent completes without a verification demand that blocks use, (2) a refresh token is issued, (3) a read call works, and (4) it still works on day 8. Criterion 4 takes a week, so the fetcher is written so that switching between D and A is a small change, and A's setup instructions stay ready.

**Why this differs from v2:** v2 said the Gmail API was impractical because of a 7-day token expiry. The reviewer found that expiry applies to "Testing" status, not to the Personal user type. For a multi-user product the restricted-scope verification and yearly CASA assessment still apply (https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification).

### G2. Fetcher

- Outbound HTTPS (D) or IMAP over TLS with `EXAMINE` only (A). No listening port, except the momentary loopback redirect during the one-time Google consent under D.
- A test asserts the code contains no send, modify or delete calls. Under D the scope makes that true for the credential as well; under A it is a code-level guarantee only.
- Clear status on failure (`mail_auth_failed`), with the likely cause.
- Polls every 5 minutes; every 30 seconds for up to 10 minutes while a verification is pending.
- Stores message-id, date, from, to, subject, plain text capped at 20,000 characters, links. No attachments, HTML or remote images.
- Dependencies: none under D (Node's built-in fetch). Under A: one IMAP client and one MIME parser, pinned.

### G3. Classifier

**Rules:** sender-domain table per ATS (`myworkday.com`, `greenhouse-mail.io`, `hire.lever.co` from the brief; the rest from your real mail, **unverified**) and subject/body patterns for Action needed, Interview, Offer, Rejection, Update.

**Agent** `clearlist-mail-sorter` (pinned Haiku, tools off). Input: from-domain, subject, first 4,000 characters with links replaced. Output: `{category, confidence, employer_name_guess, one_line_summary}`. Code validates; the confidence cut-off is calibrated on your labeled set; below it goes to Unsorted. The output only sets a label and summary. Agent-labeled Offer or Rejection shows as *suggested*.

### G4. Linking

First match wins: an ATS reply token seen at submit (**unverified** per ATS); tenant or employer domain plus requisition ID or exact title; employer match within 48 hours with one open application; otherwise Unlinked with a picker.

### G5. Verification links and codes for accounts Clearlist creates

This covers **routine account verification** that every new user gets (Workday sign-up). It does not cover codes demanded by a bot check, which go to you (section E).

A link is opened only if: an account creation or sign-in Clearlist started for that tenant is pending within 30 minutes; the sender domain matches the ATS; the link is HTTPS and its host is the tenant's or a click-tracker on that sender's allow-list; and the Runner, following redirects with interception, lands on the expected host (it aborts before the final page loads otherwise). The redirect chain is logged. No other link in any email is ever opened.

### G6. UI and replies

Tabs: All / Action needed / Updates / Interviews / Offers / Rejections / Unsorted, each row with "View application" and the no-reply notice. Clearlist has no send path; "Reply" opens Gmail in your browser.

---

## H. Failure handling

Every run writes a step log and ends in exactly one status.

| Situation | What Clearlist does | Status |
|---|---|---|
| Unmapped required field | Ask you once; only that field | `needs_answer` |
| New field on a later visit | Continue if it exact-maps; else queue only that field | `needs_answer` |
| Answered field changed (label, type, option) or attestation changed | Stop before Submit | `changed_since_approval` |
| Read-back differs from packet (wrong typeahead pick, default kept, no file shown) | Stop before Submit | `readback_mismatch` |
| Upload fails; résumé hash differs | One retry for upload; none for hash | `upload_failed` / `resume_changed` |
| Session timeout | Sign in once more; restart fill | continues or `session_failed` |
| Visible CAPTCHA (before or after click) | Toast. Wait up to 5 minutes. Solved: continue. Not solved: park the job, move on. "Resume" re-runs to the challenge | `human_step_captcha` |
| Emailed-code prompt from a bot check | Same wait, park and resume. You type the code | `human_step_email_code` |
| Inline validation error after click | Nothing was sent. Queue with screenshot. No resubmit, no suspend | `rejected_validation` |
| Block page, 403, 429 | Stop; pause tenant/host 24h | `blocked` |
| Duplicate | Do not submit | `skipped_duplicate` |
| Posting closed | Mark closed | `skipped_closed` |
| Click made, no recognizable outcome, or crash after click | Never resubmit. Flag. Wait 24h for email. Suspends the ATS | `submitted_unverified` |
| Crash before click | One automatic retry | `retry_scheduled` then `failed` |
| Network error | 3 tries, 5 minutes apart, before click only | `failed_network` |
| Unknown layout | Stop | `unknown_layout` |
| Sensitive field / existing account / knockout | Stop / stop / do not apply | `human_finish_sensitive` / `existing_account` / `skipped_knockout` |
| Agent unavailable or invalid | No answer; banner | `needs_answer` / Unsorted |
| Robots unreadable; terms unclear; terms ban | Hold; one click; packet only | `compliance_hold` / `packet_only` |
| PC sleeps mid-run | Treated as crash, by whether submit intent was logged | as above |

"Submit intent" is written before the click.

**Storage caps (absolute; checked at startup, no separate panel):** run screenshots 60 days or 500 MB; kept before/after-Submit screenshots 1 GB total; step logs 90 days except submitted applications (12 months after close); packets, approval and consent records 12 months after close (consent versions while in force plus 12 months); mail 5,000 messages or 12 months. All under `%LOCALAPPDATA%\Clearlist`; startup refuses a OneDrive path; password pages never captured.

---

## I. Risk summary

| Approach | Risk | Notes |
|---|---|---|
| Hosted form, your data, low volume, no evasion, compliance gate | Low to moderate | Mostly unclear terms; explicit bans respected with no override |
| LinkedIn / Indeed automation | High | Excluded; rerouted |
| Answering bot checks (CAPTCHA, emailed code) | Excluded | Handed to you |
| Auto-opening email links | Low with G5 | Routine account verification only |
| Standing consent | A wrong confirmed mapping repeats until noticed | Read-back, exact maps only, trial at email confirmation, cap, suspend rules, approval records |

**Per ATS:** Greenhouse low to moderate (reCAPTCHA scoring, possible emailed code, fraud report). Lever low to moderate. Ashby low to moderate with silent-reject risk. Workday moderate. Oracle, Workable moderate. SmartRecruiters human finish. iCIMS, UKG, SuccessFactors packet only. LinkedIn, Indeed never.

**To you personally**
- **Flags you cannot see:** a "high risk" fraud report or low reCAPTCHA score (Greenhouse), an "AI-assisted" tag (Workable), a threshold reject (Ashby). Low volume, home IP, real address and true answers help; none is a guarantee.
- **Wrong data sent:** read-back before every Submit, packet hash, server-side decision, supervised first runs.
- **Mail credential:** under option D a leaked token exposes all your mail to reading; under A only forwarded job mail, but that credential can also send and delete there.
- **Local attack surface:** C8; secrets never over HTTP; no saved browser sessions.
- **Data leaving the PC:** applications themselves; the résumé on rehearsal; short text snippets to Anthropic through agents; mail API calls. SSN, DOB and similar are never filled or stored.

---

## J. Later: the multi-user product (notes only; nothing is built for it now)

- **Browser:** a local runner app per user, not server browsers (data-center IPs, liability, your localhost rule).
- **Credentials:** each user's OS vault; the server never holds ATS passwords.
- **Email:** user's own mailbox means Google restricted-scope verification and yearly CASA; product-owned addresses cost employer trust.
- **Consent and liability:** the versioned consent records, approval records and compliance records built here are the foundation.
- **Shared question maps** (question text to key, never answers) are the network effect.
- **What is deliberately not built now:** `user_id` columns, a "mail source" interface, a "secret store" interface. For one user they are cost without benefit, and adding them is a mechanical change if a product ever happens. What is kept because it earns its place today: the Runner boundary, consent and approval records, driver selectors as data files.

---

## K. Milestones

Small, reviewable alone. "Fixture" is a saved local HTML form on 127.0.0.1. **Automated tests never submit to a real employer.**

### Thin path to the first hands-off submit

**M0. Decisions, measurements, vendor terms.** You answer section L. Count current matches by ATS and plot the fit-score distribution. You read and paste the candidate-facing terms for Greenhouse, Lever and Ashby hosted forms and the two LinkedIn pages, with dates. Add the forbidden-techniques build check. *Accept:* decisions stored; ATS-mix table and score distribution produced; vendor terms recorded with a verdict each; the build check fails on a banned name, `headless: true`, or `--remote-debugging-port`.

**M0.5. Reality spike (1 to 2 days, throwaway script, you watching).**
- Headed, unmodified Playwright Chrome on about 10 real Greenhouse, Lever and Ashby postings you might apply to; fill; stop before Submit.
- Record per posting: challenge widgets loaded; any challenge during fill; whether the résumé is uploaded on selection; any other background posts; what error and confirmation pages look like; whether an embedded board behaves differently from `job-boards.greenhouse.io`.
- Then 2 or 3 real applications you want: script fills, **you** press Submit. Record whether an emailed-code prompt appeared and when, and whether confirmation emails arrive.
- Five-minute smoke test of the exact C9 agent command.
- **Go/no-go numbers (decision 5), fixed before the spike:** *Go* if at least half the fills reach Submit with no visible challenge and every hand-submitted application produces a confirmation email. *Partial* (20 to 50% unchallenged, or emailed codes on most Greenhouse submits): continue, expecting a mostly "one human step" product; your call. *No-go* (under 20%, or a hand-submitted application gets no confirmation): stop the apply track.
- *Accept:* a one-page result that updates section 1, the driver order and decision 2's emailed-code question.

**M1. Local HTTP hardening (C8).** *Accept:* a cross-origin fixture page cannot approve, toggle autopilot or change settings; foreign `Host` rejected; no CSRF token, no change; no route returns a secret.

**M2. Secrets.** Credential Manager access and `tools/vault.js`. *Accept:* round trip on the PC; a known test secret is absent from the database, logs and `.env`; startup refuses a OneDrive path.

**M3. Mail fetch and confirmation matching only.** Starts with the Personal-OAuth test (G1); builds the fetcher for whichever option passes; matches confirmation emails to applications by employer plus title or requisition. No inbox UI yet. *Accept:* test result recorded against the four criteria; a confirmation email for a manual application is matched; code contains no send/modify/delete calls; caps enforced; auth failure shows `mail_auth_failed`.

**M4. Answer bank, onboarding, consent v1.** Includes `employers_worked_for`, `relatives_at`, knockout list, fixed fit threshold. *Accept:* cannot save years for an unconfirmed skill; EEO defaults to decline; `how_did_you_hear` derives from the sourcing record; consent text, version, hash, phrase and time stored; widening scope without a new consent is impossible (test).

**M5. Matcher (rules), packet, hash, résumé store and résumé rule.** *Accept:* table tests on at least 60 real question texts, including employer-name questions resolving through the token; knockout list hit gives `skipped_knockout`; SSN label gives `human_finish_sensitive`; hash stable and sensitive to each hashed element; typeahead hashes only the chosen option; a job in no role family or two goes to the queue; a swapped résumé file is detected.

**M6. Robots gate, Greenhouse triage, bulk map confirmation.** *Accept:* robots tests for allow, disallow, crawl-delay, 404, 5xx; no code path requests `jobs.ashbyhq.com/api/`; for your current Greenhouse matches the grouped question screen appears sorted by frequency; confirming a group creates one global exact map.

**M7. Minimal queue.** Answer one unknown (dropdowns from recorded options), approve one packet, 72-hour expiry, hash binding, partial approval retained, "Report a problem". *Accept:* editing an answer voids only that field's approval; expired approvals are not honored; an answer chosen from recorded options is accepted on the next visit.

**M8. Runner skeleton.** Child process over stdio; headed, fresh context, no focus steal; schema extractor; rehearsal and dry-run; read-back; server-side go; last-look hash check; submit intent before click; four-way post-click classifier; CAPTCHA and emailed-code wait, park, resume; toasts; wake and keep-awake; counters on one plain page; storage caps. *Accept, by fixture:* dry-run stops before Submit; conditional and nested-conditional fields are recorded; a field absent from the packet stops the run; **a typeahead that selects a different value stops before Submit**; each of the four post-click outcomes is classified correctly; a challenge fixture times out, parks, the next job runs, Resume works; killing the process gives the right status; runs work with the screen locked or the limitation is documented; the Runner cannot load `127.0.0.1:4318`.

**M9. Greenhouse driver.** *Accept:* fixtures for single-page, multi-question, conditional, "already applied", closed, CAPTCHA, emailed-code prompt, inline validation error; three supervised jobs (one dry-run visit and one live visit each) reaching `submitted_page` and `confirmed_email`.

**M10. Rate limits, duplicates, scheduler.** *Accept:* 11th job deferred; second job at one employer the same day deferred; duplicate skipped before rehearsal; nothing outside the window; a 429 pauses only that host and resumes after 24 hours.

**M11. Autopilot.** Server-side condition engine, trial counter at `confirmed_email`, approval records, suspend rules, master switch. *Accept, one test per condition and class:* unapproved résumé hash never auto-submitted; wrong-family résumé goes to the queue; an agent- or rule-matched answer goes to the queue; optional free text left blank; privacy acknowledgment proceeds and stores URL and hash; an unconfirmed truthfulness text goes to the queue once, then matches across employers; an arbitration clause always goes to the queue; a knockout-list value blocks; a submission without `confirmed_email` does not advance the trial; two missing expected emails in seven days suspend; one does not; `rejected_validation` does not suspend; resume is one click; first enablement needs the phrase. **Hands-off on Greenhouse starts here, after five email-confirmed submissions.**

### After autopilot

**M12. Inbox UI and rule classifier.** Rules pre-label about 40 of your emails; you correct them (about 30 minutes). *Accept:* zero wrong Offer or Rejection labels by rules on that set; unsure mail in Unsorted.

**M13. Full linking.** *Accept:* fixtures link correctly; ambiguous stays Unlinked; manual link remembered.

**M14. Queue batch features.** Approve all, filters. *Accept:* batch approval creates one record per packet.

**M15. Packet-only mode and rerouting.** *Accept:* no browser automation starts for a packet-only site; a LinkedIn-sourced job matched to an employer posting takes that ATS's path.

**M16. Agent wrapper and `clearlist-mail-sorter`.** *Accept:* argv contains every C9 flag and is spawned without a shell; the run's own output shows no tools available; a prompt asking for a command produces no tool call; missing `structured_output`, timeout and non-JSON are "no answer" with the banner; an injected "mark as offer" email is not labeled Offer on that text alone; cut-off calibrated on the M12 set.

**M17. `clearlist-question-mapper`.** *Accept:* input has no answers or options; unknown keys rejected; code picks the option; suggestions appear on the bulk confirmation screen.

**M18. Lever driver.** M9 pattern, own bulk confirmation session, `Crawl-delay` respected.

**M19. Ashby driver.** M9 pattern; a confirmation page with no email never advances the trial.

**M20. Workday accounts, tenant terms, consent v2.** Tenant detection; terms record and `clearlist-terms-reader`; Approval A; sign-up; vault; G5 verification; `existing_account` narrowed to the same tenant. One live account creation with you watching, **then** the Workday consent line is offered. *Accept:* fixtures per path; G5 negative tests including a tracked link with a wrong final host; a quote not in the terms text is rejected; `forbids_automated_access` gives packet only with no override route; account creation without Approval A or consent v2 is impossible; full terms text and hash stored at acceptance.

**M21a. Workday sign-in and My Information. M21b. Experience and education with autofill handling. M21c. Questions and disclosures. M21d. Review, submit, verify, drafts.** *Accept:* fixtures per page; wrong autofill ends in `readback_mismatch` or is corrected and verified; a stopped run resumes into its draft; the withdraw reminder appears; three supervised jobs.

**M22. ATS survey, one at a time.** Oracle, Workable, Eightfold, Jobvite, ADP, Breezy, Rippling, and the actual terms of iCIMS, UKG and SuccessFactors with their sources. Each ends in a driver or a permanent packet-only verdict.

---

## L. Decisions only you can make

1. **How should Clearlist read your job email?** Your plain Gmail address goes on applications either way.
   - *Recommended:* run the 15-minute Google "Personal" read-only test at M3. If it passes, Clearlist reads your main mailbox read-only (no second account, no filter, recruiter replies included; a leaked token could read all your mail). If it fails, use a new dedicated Gmail account fed by a forwarding filter.
   - *Alternatives:* choose the dedicated account outright if the "all mail readable on a leak" risk bothers you; or a paid hosted mailbox with a new address on applications.

2. **What does your standing consent cover at setup?**
   - *Recommended:* submits on Greenhouse, Lever and Ashby that meet every condition in section E; privacy-notice acknowledgments; truthfulness certifications once you have confirmed the wording; a trial of five email-confirmed submissions per ATS; a fixed fit-score threshold chosen from the M0 distribution. Emailed codes from a bot check are typed by you. Workday account creation is added later, at M20, after you watch one.
   - *Alternatives:* a stricter trial (10); queue approval for everything; or, after M0.5, allow Clearlist to enter emailed codes sent to your own address (I advise against it under your CAPTCHA rule, since the code is a bot check).

3. **Build the thin path to autopilot first, or the full inbox first?**
   - *Recommended:* thin path. Hands-off Greenhouse submits arrive after 12 small steps; the inbox screens, batch queue and packet-only mode follow.
   - *Alternative:* full inbox first (useful sooner for jobs you apply to by hand, but autopilot arrives about four steps later).

4. **Standard answers and terms policy.**
   - *Recommended answers:* EEO declined; salary as a truthful range per role family, midpoint for number-only fields; optional free text left blank; your "employers I have worked for" list, "relatives at" list and knockout list entered once.
   - *Recommended terms policy:* an explicit ban on automated access to the site being automated means packet only, with no override; unclear wording waits for one click from you; no mention proceeds.
   - *Alternatives:* answer some EEO questions; low end instead of midpoint; require your click on every new employer (safer, much less hands-off).

5. **Go or no-go after the M0.5 spike, by these numbers.**
   - *Go:* at least half the test fills reach Submit with no visible challenge, and every application you submit by hand through the script produces a confirmation email.
   - *Partial:* 20 to 50% unchallenged, or emailed codes on most Greenhouse submits. Recommended: continue, accepting that most jobs will need one short step from you.
   - *No-go:* under 20%, or a missing confirmation. Recommended: stop the apply track; keep the inbox and packet-only mode.

**Defaults that are no longer questions** (change them in settings if you disagree): 10 submissions a day, 4 minutes apart, 1 per employer per day, 3 per employer per 30 days; no custom user-agent token; dependencies limited to Playwright and one credential-vault binding (plus an IMAP client and MIME parser only under mail option A), all version-pinned; driver order follows the M0 count.

---

## Sources used

- Greenhouse Job Board API: https://docs.greenhouse.io/job-board.html
- Lever Postings API: https://github.com/lever/postings-api
- Ashby applicationForm.submit: https://developers.ashbyhq.com/reference/applicationformsubmit
- Ashby spam protection: https://docs.ashbyhq.com/job-board-application-spam-protection
- Ashby fraud detection: https://www.ashbyhq.com/blog/all/ashby-launches-the-first-ats-integrated-fraud-detection-system
- Greenhouse fraud FAQ: https://support.greenhouse.io/hc/en-us/articles/45397232315035-Fraud-Detection-and-Spam-Blocklist-Security-Privacy-FAQ
- Greenhouse Real Talent: https://www.greenhouse.com/newsroom/greenhouse-real-talent-tm-launches-to-fix-overwhelming-candidate-pipelines-while-combatting-fraud-and-spam-in-hiring
- MyGreenhouse FAQ: https://support.greenhouse.io/hc/en-us/articles/43418495049499-MyGreenhouse-FAQ-for-Candidates
- Workable on automated applications: https://help.workable.com/hc/en-us/articles/35293126257815-Managing-AI-generated-and-automated-job-applications
- SmartRecruiters and DataDome: https://datadome.co/customers-stories/smartrecruiters-crushes-spam-job-applications-without-disrupting-real-users/
- Oracle hCaptcha: https://docs.oracle.com/en/cloud/saas/talent-management/faimh/enable-hcaptcha.html
- Workday site terms: https://workday.com/en-us/legal/site-terms.html
- Workday Candidate Profile: https://blog.workday.com/en-us/workday-candidate-profile.html
- Workday per-employer accounts (third party): https://www.froghire.ai/blog/why-new-workday-account-each-employer
- Indeed terms: https://www.indeed.com/legal?hl=en
- LinkedIn provision (secondary capture): https://conductatlas.com/platform/linkedin/linkedin-user-agreement/provision/CA-P-023526/prohibition-on-bots-or-inauthentic-automated-engagement/
- Kombo AI Apply: https://docs.kombo.dev/ai-apply-candidate-account-creation
- globalwork.ai on Trustpilot: https://ca.trustpilot.com/review/globalwork.ai
- LoopCV on Global Work AI (competitor): https://blog.loopcv.pro/global-work-ai-review/
- Jobscan: https://www.jobscan.co/blog/auto-apply-job-tools/
- 6figr (vendor blog): https://6figr.com/blog/?p=780
- Jobicy: https://jobicy.com/tools/how-to/productivity/how-auto-apply-job-services-really-work
- HR Dive on the Greenhouse 2026 report: https://www.hrdive.com/news/job-candidates-ai-usage-is-obscuring-their-viability-report-finds/875232/
- Google OAuth testing limits: https://support.google.com/cloud/answer/15549945
- Google restricted scopes: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Google app passwords: https://support.google.com/accounts/answer/185833
- Google 2026 Gmail change (reviewer check): https://support.google.com/mail/answer/16604719
- Cloudflare email limits: https://developers.cloudflare.com/email-service/platform/limits/
- Fastmail API tokens: https://www.fastmail.help/hc/en-us/articles/5254602856719
- @napi-rs/keyring: https://www.npmjs.com/package/%40napi-rs%2Fkeyring
- First review's spot checks (robots.txt contents, CLI flags, Gmail facts): `/mnt/project-files/auto-apply-plan/review-opus.md`
- Greenhouse invisible reCAPTCHA (reviewer check): https://support.greenhouse.io/hc/en-us/articles/115005448066
- Claude Code CLI reference and headless docs (reviewer check): https://code.claude.com/docs/en/cli-reference, https://code.claude.com/docs/en/headless
- Second review: `/mnt/project-files/auto-apply-plan/review-fable.md`

## Still unverified (each tied to the step that settles it)

1. Whether Google's Personal user type grants `gmail.readonly` without verification or expiry (M3 test, four criteria).
2. How often Greenhouse asks for the emailed code from an unmodified automated browser; Lever hCaptcha frequency; Ashby silent rejects; résumé upload timing and background posts; embedded versus hosted boards (M0.5).
3. Candidate-facing vendor terms for Greenhouse, Lever, Ashby (you read them at M0).
4. `--max-turns 1` with `--json-schema`; the output field that proves no tools were available (M0.5 smoke test, M16).
5. Windows mechanisms: Credential Manager binding (M2); no-focus window, locked-screen runs, wake, keep-awake, toasts (M8).
6. Workday sign-up, robots.txt, drafts, re-verification on fresh sign-in (M20, M21).
7. Lever public API coverage of custom questions (M18).
8. ATS sender domains and click-tracker hosts (M12, M20).
9. Source of the iCIMS, UKG, SuccessFactors bans; unsurveyed ATSs (M22).
10. Whether every Greenhouse, Lever, Ashby employer has a vendor-hosted form URL (M9, M18, M19).
11. How globalwork.ai submits (not needed to build).
12. Every percentage in section 1 (M0, M0.5, then the M8 counters).

---

## Revision log

### From review-opus.md (applied in v2; milestone numbers in these rows are v2's)

| # | Severity | What changed in v2 |
|---|---|---|
| 1 | MUST | New C8 and milestone M1: Host check, Origin and CSRF, strict cookie, Runner blocked from the UI, cross-origin acceptance test. Reveal and Export removed from the web UI entirely; secrets only through a terminal tool (D). I chose this over a Windows re-auth helper because it removes the route instead of guarding it. |
| 2 | MUST | New C9: exact `claude -p` flags, `tools: []` in definitions, clean working directory, stdin input, tests for argv and for "no tool call". Excluding user-level settings is marked unverified and covered by the behavior test. |
| 3 | MUST | Standing consent is now the target mode (section 0, E). Granted at setup (M6), trial of 5 per ATS, autopilot built at M15 directly after Greenhouse and rate limits, before Lever. Section 1 buckets renamed and estimated. |
| 4 | MUST | Autopilot sends only a byte-identical approved résumé, checked by SHA-256; tailored résumés need approval and then join the list (E condition 5; M15 test). |
| 5 | MUST | C4 "Workday is different": Approval A or consent line for account creation, in-flow page-by-page packet, drafts acknowledged, withdraw reminder; M21 and M22 acceptance updated. |
| 6 | MUST | C3: one rendered schema from one extractor, field-identity rule, API used for triage only, rehearsal walks conditional branches, any field outside the packet stops the run; conditional fixtures in M12, M13, M18, M19. |
| 7 | MUST | New M0.5 reality spike with a stop-and-re-plan rule, and decision 8. |
| 8 | MUST | New C7 and milestone M8: robots rules (token, cache, crawl-delay, unreachable), terms record, `clearlist-terms-reader`, Ashby `/api/` never requested, scope of the robots check stated. Verdict policy lets clear cases proceed without a click, so the gate is not an open-ended human step. |
| 9 | MUST | G1 rewritten: dedicated collector account, app password only for it, wording corrected to "the code never sends; the credential could", checklist and `mail_auth_failed` status. Decision 1 recommends it. Fully automatic detection of the three unavailable cases is not possible over IMAP, so they are an onboarding checklist plus a clear failure status. |
| 10 | MUST | CAPTCHA pauses only the job, 5-minute wait, park, Resume; only block pages and 403/429 pause a tenant; toast notifications; C6 and H now agree; tests in M12 and M18. |
| 11 | SHOULD | Section 1 now has a pessimistic column, states the evasion comparison correctly, and ties the estimate to the ATS mix measured in M0. |
| 12 | SHOULD | Plain address on applications; "+jobs" is opt-in only; tracker check for earlier manual applications before account creation (D, G1). |
| 13 | SHOULD | `how_did_you_hear` derived per job from the sourcing record (F1; M6 test). |
| 14 | SHOULD | Mapper returns only a key and reason; code picks the option (F3; M17 test). |
| 15 | SHOULD | Optional free text left blank; reusable approved answers qualify; employer-specific essays go to the queue (E condition 4). |
| 16 | SHOULD | LinkedIn and Indeed jobs rerouted to the employer's posting (B, M11). iCIMS, UKG, SuccessFactors: source marked unverified, kept packet only, added to M23 with an owner decision. I could not cite the original source because I cannot read the repo. |
| 17 | SHOULD | Headless removed everywhere and added to the forbidden list; public read APIs for triage; headed rehearsal at low rate (C2, C3). |
| 18 | SHOULD | Packet-only mode moved to M11; counters added in M12; M20 is only the dashboard. |
| 19 | SHOULD | Approvals expire after 72 hours; duplicates, expiry and posting status re-checked before every submit (E). |
| 20 | SHOULD | Packet hash contents specified; content-addressed résumé store; re-hash before upload (E; M7 test). |
| 21 | SHOULD | G5 allows listed tracker hosts per ATS sender, intercepts redirects, aborts on a wrong final host, logs the chain; M21 negative test. |
| 22 | SHOULD | Absolute caps for every store, Storage panel, startup check (H; M12). |
| 23 | SHOULD | Bulk plain-text export dropped. Not replaced with an encrypted export: password reset to your own email is always available, so the extra crypto code is not worth it. |
| 24 | SHOULD | Fresh browser context per run, nothing persisted; per-tenant encrypted sessions only as a later fallback (C2). Risk noted in I. |
| 25 | SHOULD | C10: Task Scheduler autostart, keep-awake during runs only, catch-up after sleep, "overnight" wording removed. |
| 26 | SHOULD | "Agent unavailable or invalid" row in H; timeout, no retry storm, banner (C9); tests in M8. |
| 27 | SHOULD | Workday autofill guard with read-back and `autofill_mismatch` (C4, H, M22b). |
| 28 | SHOULD | Workday apply split into M22a to M22d; M4 states about 30 minutes of your time with rules pre-labeling. |
| 29 | NIT | M0 has you open both LinkedIn pages and record wording and date. |
| 30 | NIT | Workday Candidate Profile wording corrected in B. |
| 31 | NIT | Mapper no longer has a confidence value; sorter cut-off calibrated on the M4 set (G3, M16). |
| 32 | NIT | Pause is per tenant or host, escalating to the ATS after two tenants (C6, M14). |
| 33 | NIT | Salary number rule is your choice of midpoint, low end or skip if optional (F1, decision 5). |
| 34 | NIT | Runner uses stdio; no remote debugging port; both in the build check (C1, C2, M0). |
| 35 | NIT | "What leaves the PC" stated in C9 and I, and on the onboarding screen. |
| 36 | NIT | "Report a problem with this application" added (E, M10). |
| 37 | NIT | Hand-written validators, pinned versions, prebuilt keyring binaries noted (C9, D, decision 7). |

### From review-fable.md (applied in v3)

| # | Severity | What changed in v3 |
|---|---|---|
| F1 | MUST | Greenhouse row corrected (reCAPTCHA scoring, emailed-code challenge), verdict now Caution, risk line updated. New status `human_step_email_code` with wait, park, resume. Emailed codes are typed by you by default and the question is in decision 2. M0.5 records the prompt and embedded-board differences. G5 now says it covers routine account verification only. |
| F2 | MUST | Three attestation classes in E condition 6. Workday consent line states you are bound by unread terms; full text and hash stored. One test per class in M11. |
| F3 | MUST | C3 rewritten: three-part "unchanged" check, no position in identity, typeaheads hash the chosen option only, partial approval retained, queue answers from recorded options, nested-conditional fixture in M8. |
| F4 | MUST | C4 step 7: four post-click outcomes with positive landmarks; `rejected_validation` added; fixtures in M8 and M9; M0.5 captures real pages. |
| F5 | MUST | Read-back before every Submit on every driver; server decides, Runner does not; last-look hash check; approval record per autopilot submit; typeahead fixture in M8 and M11. |
| F6 | SHOULD | Employer-name token in normalization; `employers_worked_for` and `relatives_at` lists (F1, F2; M5 test). |
| F7 | SHOULD | Bulk map confirmation screen per ATS (F2; M6); exact maps global by default. |
| F8 | SHOULD | Suspend rules narrowed and aligned with C6; resume is one click; phrase only for first enablement and widening. |
| F9 | SHOULD | Trial counts at `confirmed_email`; per-employer record of whether confirmations arrive (C5, E). |
| F10 | SHOULD | Gmail Personal read-only access added as option D and tested at M3; fallback A gets a widened filter and targeted prompts. |
| F11 | SHOULD | Terms checked for the navigated host; vendor terms read by you at M0; per-host reader only for employer-hosted forms and Workday; explicit ban means packet only with no click-through. I merged the two "forbids" verdicts into one, since both are bans on automated access. |
| F12 | SHOULD | Consent versioned, hashed and scoped; widening needs new consent; Workday line moved to M20. |
| F13 | SHOULD | Deterministic role-family résumé rule; ambiguous goes to the queue (E condition 5; M5, M11 tests). |
| F14 | SHOULD | Knockout defined as a listed bank value set at onboarding (F1, F4). |
| F15 | SHOULD | C9: `--output-format json` and `structured_output`; `--setting-sources project`; `--disallowedTools "*"`; no shell; assertion from the run's own output; smoke test in M0.5. |
| F16 | SHOULD | Stated in section 0 and C10: PC on, awake, logged in; wake at window start; no focus steal; locked-screen check at M8. |
| F17 | SHOULD | Cut: `user_id` columns, mail-source and secret-store interfaces, metrics dashboard milestone (counters page in M8 instead), Storage panel, typed phrase on re-enable, two-tenant escalation. Deferred: terms agent to M20. Runner boundary kept. |
| F18 | SHOULD | `existing_account` assumed only for an earlier application on the same Workday tenant (D). |
| F19 | SHOULD | Thin path adopted: M0 to M11 reaches autopilot; inbox UI, batch queue, packet-only and agents follow. I kept a small robots gate and a minimal queue on the path because autopilot cannot run without them. |
| F20 | NIT | C4 states the résumé is uploaded on selection; M0.5 confirms. |
| F21 | NIT | Fit threshold is a fixed score from the M0 distribution. |
| F22 | NIT | Supervised wording fixed: three jobs, one dry-run and one live visit each, all counting toward five. |
| F23 | NIT | One line in C7: the robots token is a self-imposed matching rule, not an announced identity. |
| F24 | NIT | Decision 5 has numbers, set before the spike. |

Decision changes adopted: all five of the reviewer's. One point where I am firmer than the reviewer: entering a bot-check emailed code automatically is offered as an alternative in decision 2 but advised against, because I read it as falling under the hard limit on answering bot checks.

---

## Sign-off

**Verdict: SIGNED OFF** to start M0, M0.5 and M1. Both reviews' MUST-FIX items are in the plan. Everything from M4 onward depends on the M0.5 result against the numbers in decision 5.

**Open risks that remain**

1. **The first driver's target has bot scoring.** Greenhouse scores exactly the signals an unmodified automated browser shows. If it asks for an emailed code most of the time, Greenhouse becomes "one short human step per job", not hands-off. M0.5 measures this in two days. This is the largest risk to the owner's stated goal, and inside the hard limits there is no fix for it.
2. **Standing consent trades review for speed.** A wrong confirmed mapping repeats until noticed. Read-back catches fill errors, not a wrongly confirmed fact.
3. **Mail option D is unverified** and, if it works, puts a read-all-mail token on the PC. The owner should choose that knowingly.
4. **The terms policy is now stricter** (no click-through on bans). That is right under the hard limits and will make some Workday tenants packet only. How many is unknown until M20.
5. **Workday remains the least verified part** (sign-up, drafts, robots, re-verification).
6. **Several Windows and CLI mechanisms are unconfirmed** (locked-screen runs, wake, no-focus window, toasts, the tools-off proof field). Each has a named step that tests it; locked-screen failure would mean the PC must also stay unlocked.
7. **Employer-side flags are invisible.** Reply rates from the counters are the only indirect signal.
8. **v3 itself has not been re-reviewed.** The changes are local (no redesign), but C3, C4 and E conditions 5 to 9 carry the most new rules and deserve one read before M8.
