# Whole-first workflow for Clearlist

Written 2026-11-21. It mirrors the Slice & Forge workflow that worked for tyler's game, adapted to a web app. It stands on its own and is meant for whoever runs the next piece of work, person or agent. "The owner" below means tyler.

## The rule in one line

Build the whole thing rough first, judge it in motion end to end, then refine.

This applies to anything the owner sees or moves through: pages, layout, type, colour, motion, interactions and flows. Server code still goes in small pieces, each reviewed before the next. That means sourcing, matching, the store, the actions API, settings, backups, the deploy scripts and anything that touches his data.

## Why: what this project learned

| What happened | Lesson |
| --- | --- |
| Four UI passes were each rejected as "too small": a recolour, then a layout change, then motion, then "elevate this 1000x". Each one passed its own checks and reviews. | A spec, a test or a reviewer's pass never proves a look. Only the whole thing in motion, then the owner's eyes, do. |
| "The Docket" started from one art direction for every screen, was built end to end, and was then watched as a whole flow at four sizes. That watch found what no single-screen check had: dragging selected text, and the phone decision bar leaking onto desktop. | Walk the whole flow, in motion and at more than one size, before polishing any one screen. |
| The design references were listed from memory. Nobody had watched how those sites behave. | References are watched and measured live (frames, timings), not recalled. |
| The visual gate passed while its checks were narrower than they claimed: a 0.1% pixel tolerance, "any animation counts", a stale toast message. | Every gate check is proved by a planted defect (`npm run test:visual:mutants`) before it is trusted. |
| Decisions, Undo and the settings re-check went in small reviewed steps. Reviews caught a double decision, a wrong-job decision while the reasons popover was open, and a saved job lost on Undo. | Server and data code stays small-step with independent review. A whole-first rough build would have hidden these. |

## Who does what

| Role | Model | Does |
| --- | --- | --- |
| Lead | Fable 5.2 | Plans the work, writes briefs and art direction, judges frames, makes rulings, diagnoses failures, designs fixes. |
| Builder | Opus 5.5 | Implements from a precise brief, including fixes after a review finding. |
| Gatherer / tester | Sonnet 5.5 | Captures references, frames and videos; runs the flow and measurement probes; gathers review data; does other easy tasks. |
| Independent reviewer | Fable 5.2, high effort or above | Reviews code before it ships, especially server and data code. Never the agent that built it. |
| The owner | tyler | Picks the direction, makes look and workflow calls, and gives the final sign-off on his own page. |

The lead looks at every frame itself before telling the owner anything is ready.

## Track A: pages and UI (whole first)

1. **Reference.** Open real reference products in a browser. For each one:
   - capture stills and short videos of the exact screens and interactions;
   - measure the motion: durations and easing from `document.getAnimations()` and computed transitions.

   Sonnet gathers; Fable checks every frame. The owner gets the links.
2. **Direction and spec.** One sheet per screen and interaction:
   - layout as shares of the viewport;
   - type scale, colour tokens and motion timings;
   - what each element is for.

   Mark every item as seen or guessed, and list the gaps. Written by Fable.
3. **Rough whole build.** Build every screen in the flow, wired together with real text and real data, in the real page. Opus builds it. Make the biggest moment too big, then trim.
4. **Did it draw.** Before anyone films, confirm the new version actually rendered:
   - no fallback font or old CSS;
   - no console or CSP errors;
   - every screen present.

   `npm run test:visual` covers the strict checks. Sonnet runs it; Fable reads it.
5. **Judge it in motion, end to end.** Run `node test/visual/flow.mjs` against a throwaway copy of the data. It captures load, next job, drag, decide, the next card and Undo at four sizes (wide, laptop, tablet, phone). Ask:
   - Does it read as one thing?
   - Does one shape and colour story carry through?
   - Is anything on screen too briefly, or is any part of the flow empty?

   If it fails here, fix the direction before touching details. Fable judges; Sonnet captures.
6. **Stills and a timed breakdown.** Stills of each screen at each size, plus a timetable of each animation (start, length), with gaps flagged. Sonnet produces them; Fable reviews.
7. **Refine.** Polish one change at a time, and re-run the whole flow after each round, not just the part that changed.
8. **Show the owner.**
   - Short real-use videos of the flow at normal and half speed.
   - A live preview he can click through on his PC: the branch running against a copy of his data, which never touches the real store.
   - Lead with those, not stills or setup steps.

   His live look is the gate.
9. **Integrate once.** After his yes, the change goes through Track B's review and evidence steps, then a release, which `update.ps1` installs on his PC.

## Track B: server and data code (small steps)

1. **Brief.** One small, precise change: what it must and must not touch. Written by Fable.
2. **Build.** Done by Opus.
3. **Independent review** of that change, before the next one starts. Fable, at high effort, sized so it can finish in one run.
4. **Evidence:**
   - `npm test`, with the coverage floor;
   - the visual gate, which runs the page's own browser code and must pass in CI;
   - a real run against a copy of his data: decisions, Undo, settings re-check, the daily run.

   Sonnet runs it; Fable checks.
5. **Next step.** Repeat. A failing finding is fixed, and the fix itself is reviewed.

## Standing gates (all work)

- A watched reference and a written direction before building any UI.
- Whole-flow frames at four sizes for every UI change, plus stills and a timed breakdown.
- Real-use videos at normal and half speed, plus a live preview for the owner.
- Independent review of code before it ships. Track B is reviewed by Fable at high effort.
- Real evidence: tests, CI and a run on a copy of his data. Never only a reviewer's word.
- The visual gate (`docs/VISUAL-GATE.md`) passes, and every one of its checks is proved by a planted defect.
- The owner's sign-off on his own page is the final gate. A reviewer's pass is not the finish line for a look.

## Rules that keep it safe

- **Approved work stays untouched.** Leave dirty or untracked files alone.
- **Rollback is always one step:** `update.ps1` to the previous release.
- **His real data is never the test bed.** Previews and flow runs use a scratch copy (`VACUUM INTO`).
- **Numbers are alarms, never targets:**
  - contrast under AA;
  - a motion over 400 ms;
  - more than one decision bar on screen.
- **Nothing loads from the internet.** Fonts and art are self-hosted or inline. No asset packs.
- **Keep his PC light.** Run one heavy job at a time, and none while he is working.
- **Don't hand him manual steps** or ask him to retype approvals. Ask only for access that can't be had, business settings, or steps outside what he authorised, batched into one ask.

## Quick checklist for a new piece of UI work

- [ ] References watched live; motion measured
- [ ] Direction and spec written in shares of the screen, gaps listed
- [ ] Whole flow built rough, end to end, on real data
- [ ] Did-it-draw check passed (`npm run test:visual`)
- [ ] Watched in motion at four sizes (`test/visual/flow.mjs`); reads as one thing
- [ ] Stills plus a timed breakdown
- [ ] Refined, re-watching the whole flow after each round
- [ ] Videos at normal and half speed, and a live preview, shown to the owner
- [ ] Owner signed off on his page
- [ ] Shipped through Track B: review, evidence, CI, release
