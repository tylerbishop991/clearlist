# Sharpen: a second pass on a drafted résumé

Sharpen sits on a version page (Résumés tab, one version). It never writes to a page by itself. It finds the lines a recruiter would pass on, offers a sharper wording for each from your confirmed facts only, and waits for you to accept or reject every one.

Built from the coordinator's brief; the long design note was not readable from the build session, so this file is the record of what was built.

## What runs

| Step | Who | Model | What it returns | Held by |
| --- | --- | --- | --- | --- |
| Critic | `clearlist-critic` (no tools) | Sonnet, medium | 0 to 3 flags (an exact quote, why a recruiter would pass, a type) and the sections it skipped, with reasons. No score. | Each quote must be one whole line of the page, word for word (a title, date or contact line is not a line). Known type, a reason, at most three, nothing you dismissed before. Zero flags ends the run: no sharpener call, no re-grade. |
| Sharpener | `clearlist-sharpener` (its own skills: xyz-bullets, generic-phrases, and the writer's truthful-language and summary) | Sonnet, medium | One rewrite per line it is given: accomplished X, measured by Y, by doing Z, with the fact ids it used. Also handles the summary and the lines of sections the critic skipped. | See "Code checks". |
| Keyword match | code only | none | The tools a pasted posting asks for: on the page, backed by your notes but not on the page, or a gap that is never claimed. | Same posting reading as the matcher. |
| Re-grade | the existing `clearlist-reviewer` (Opus) | unchanged | The usual nine-criterion grade. | Offered once every rewrite is decided; you start it. Sharpen adds no new Opus call. |

## Code checks on every rewrite

- Every line check any line gets (`checkLine`): cites confirmed facts of that job, numbers only from the main cited fact (same unit, hedges kept), verb ceilings, tools named by a cited fact, your exclusions.
- Never Postman or Playwright, even if no exclusion fact names them (a floor in `sharpen.js`, `ALWAYS_EXCLUDED`).
- No generic phrases ("responsible for", "worked on", "improving efficiency" and the like); no hype adjectives on the summary.
- A bullet says how it was done (a "by", "using", "in" part) and is at most 25 words; the measure it names must be in the line.
- Not the same words as the line it replaces or as another line on the page; never a wording you rejected before.
- One printed page: a rewrite that would push the page past it (or make an already long page longer) is dropped. Any failing rewrite gets one repair try with the reason, then is dropped.

## Rules in short

- **No score.** The critic gives findings only; the keyword list is code; the only grade is the existing nine-criterion reviewer.
- **Zero to three flags, never padded.** The critic is told that none is a good answer. No flags ends the run: the sharpener and the re-grade are not called. A dismissed flag is remembered.
- **A posting is data.** In Sharpen a pasted posting is read by code only (keyword match) and never sent to a model. The page text sent to the critic is marked as data to read, not instructions.
- **Longer rewrites** that would push the page past one printed page are shortened (one repair try) or dropped, and are measured again at Accept.
- **No screen-time claim.** Nothing in the agents says how long a recruiter reads (see `server/agents/docs/writer-evidence.md`, which also lists each Sharpen rule as convention or product choice).
- **Once per base version, not per job.** Sharpen works on a version. Fitting a version to one posting stays with the tailor (Haiku), which only re-orders approved lines, including accepted sharpened ones.

## No number in the facts

The line stays X by Z, without Y. Code (not a model) builds an open question from the fact: how could you tell it went well, or how many, how long or how often; a rough number is fine; "I don't know" is an answer. An answer is saved word for word as an estimate in your notes (`resume/notes/sharpen-*.txt`). It becomes a fact only when the reader proposes it from your notes and you confirm it. Until then the line keeps no number.

## Your decisions

- **Accept**: the rewrite is checked again against the bank as it is, added as a new approved line (`origin: sharpen`), and put in the old line's place on this version only. The old line stays approved, so it stays in the pool the tailor may swap from. The page needs approving again, because its words changed.
- **Reject**: remembered. That wording is never proposed again, on any version.
- **Dismiss a flag**: remembered by the line's words. The critic is told, and a flag on the same words is dropped.

State lives in `resume/sharpen.json` beside the bank (ignored when damaged). The bank itself changes only on Accept or Reject.

## Truth rules (unchanged)

No invented experience. Facts, dates and titles come from your confirmed notes. Tools you never used (such as Postman or Playwright) are never claimed.

## Cost and the trial

A normal Sharpen run is two short Sonnet calls (critic, then sharpener, plus at most one repair call), capped at $0.50. No new Opus.

`scripts/sharpen-trial.mjs` compares the critic on Haiku and on Sonnet, runs the sharpener, and runs the writer's rewrite mode (the existing Opus writer) on a copy of the bank, then prints a table. It does nothing until `--yes`, caps the whole trial at $2.50 (stage shares: critic 10% each, sharpener 20%, writer 50%), and never writes your real bank.

```powershell
node scripts/sharpen-trial.mjs --track <version id>
node scripts/sharpen-trial.mjs --track <version id> --yes
```

## Where the code is

`server/resume/sharpen.js` (checks, critic, sharpener, keywords, state), `server/resume/sharpen-shop.js` (the background run and your decisions), `server/daily/sharpen-section.js` (the section on the version page), `server/agents/home/.claude/agents/clearlist-{critic,sharpener}.md` and the two new skills, `test/resume/sharpen.test.js`.
