# Clearlist: rules for AI-assisted work

These are the owner's rules for any AI agent (or person) changing this repository.
They exist so the code stays small, readable and trustworthy, and so every change
can be checked against a written standard. When a rule and a request conflict, ask.

## What Clearlist is

A job-sourcing pipeline that reads IT jobs straight from Dallas–Fort Worth employers'
own job systems, politely, and records why each job is kept or dropped. Matching and the
web app come later. Design notes: `docs/SOURCING.md`.

## How to write code

- Follow the `ponytail` skill (`.claude/skills/ponytail/SKILL.md`): the smallest change
  that fully solves the task, reuse before writing, nothing speculative, and never cut
  validation, error handling, security or tests for risky logic.
- Node 24, ES modules, the standard library only. There are **no third-party runtime
  dependencies**; adding one needs the owner's approval and a one-line reason in the PR.
- Keep the existing layout:
  - `server/sourcing/http.js` is the only place that makes network requests.
  - `server/sourcing/ats/<name>.js` is one adapter per job system. Each exports `ats` and
    `fetchJobs(boardKey, { http, company, logger })` returning `{ jobs, total }`, and keeps
    its parsing in pure functions that tests can call without the network.
  - `classify.js` and `normalize.js` are pure; `store.js` is the only place that touches SQLite;
    `pipeline.js` orchestrates and isolates failures per employer and per board.
- One job per function. Split by job, never by line count. Files over about 250 lines are a
  signal to look for a second job, not a hard limit.
- Names say what a thing is: `fetchJobs`, `parseList`, `isAllowedOrigin`. No abbreviations
  beyond the ones already used (`ats`, `url`, `db`).
- Comments explain *why*, in one line. A known limit is written as
  `shortcut: <the limit>, <when to upgrade>`.
- Errors: a failing board or employer is logged with context and recorded, never thrown past
  the pipeline. A malformed record is skipped and counted, never fatal to its board.
- Logging goes through `log.js` (JSON lines with the run ID). No `console.log` in library code.

## Rules that are never broken

- **Politeness:** every request goes through `http.js`, which checks robots.txt (and every
  redirect hop), rate-limits per host, and identifies with the generic user agent. Never
  bypass it, spoof a browser, or read anything behind a login.
- **No personal data or secrets** in the repository: no names, emails, phone numbers,
  addresses, passwords, API keys or real resumes. Test fixtures are fictional.
  `npm run scan:secrets` must pass.
- **No republishing job descriptions** in anything public (demo, docs, status page):
  counts, extracted facts and links only.
- **Honest claims:** documentation states only what the code and measured results support.

## Definition of done

A change is done when all of these are true:

1. `npm test` passes, and new logic with a branch, loop, parser or money/security impact
   has one small test that fails if it breaks. Network code is tested with fixtures.
2. `npm run scan:secrets` reports 0 findings.
3. A `ponytail-review` of the change ends in `Verdict: Ship.`, or its findings are fixed.
4. Docs that describe the changed behaviour are updated in the same change.
5. The change is one pull request with a description that says what changed, why, and how it
   was checked.

## Workflow

- One branch and one pull request per task; `main` only changes through pull requests.
- Commit messages: a short imperative summary line, then the why.
- At the end of each phase in the plan, an independent reviewer reads the work cold before
  the phase is called done.
