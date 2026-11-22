# Visual gate

Passing unit tests do not prove the page looks right. The current visual gate
renders its fixture scenes in a browser and blocks a PR on detected regressions.
It does not establish design acceptance or catch every possible visual defect.

> This guide describes the existing gate. Its scene list below is historical;
> the executable spec currently lists 22 scenes. The proposed
> [experience and quality plan](EXPERIENCE-AND-QUALITY-PLAN.md) defines the expanded
> state, breakpoint, persistence, motion and human-review gates. Those additions
> must be implemented and verified before being claimed as coverage.

## What it covers

It covers 12 scenes:
- Today
- Today with the "Not for me" reasons open
- Today with the shortcut keys open
- Today with a decision's confirmation toast
- Today with the saved job selected (Unsave)
- Today with the daily-run problem banner
- the phone job view, at the top and scrolled to the end (its last section must clear the fixed action bar)
- Done
- Filtered out, with every group open
- Settings
- an empty store

Each scene runs in 4 projects: desktop 1440×900 and phone 390×844, each in light and dark. The data comes from a fixed fixture with a frozen clock (`test/visual/fixture-server.mjs`). It includes:
- Strong, Good and Fair matches;
- full and limited postings;
- a reposted job;
- very long titles and company names;
- an Applied, a Not for me and a Saved decision.

The fixture refuses POSTs, so a run never changes it. Settings' save and validation messages are therefore not rendered; they are covered by the unit tests.

## What fails it

| Check | Rule |
| --- | --- |
| Errors | Any console error, page error or Content-Security-Policy violation |
| Contrast | Every visible piece of text meets WCAG AA: 4.5:1, or 3:1 for large text. This includes text over gradients (the worst stop counts) and faded text (opacity counts). |
| Horizontal scroll | The page is wider than the viewport |
| Clipped text | Text overflows its box without an ellipsis or a scroll area |
| Touch targets | Buttons, rows and the nav are at least 44 px tall on phones. Every other control is at least 24 px (WCAG 2.5.8). Inline links in text are exempt. |
| Covered controls | Checked at each control's centre, and only while no popover or dialog is open |
| Overlaps | Two controls overlap by more than 2 px, or a control is covered by something that isn't an open overlay or a pinned bar. A popover, dialog, toast or fixed bar floating over the page is allowed. |
| Names | A control has no accessible name |
| Focus | One of the first 25 Tab stops, taken in the scene's own state (a popover, a dialog or the phone job view), has no visible focus outline (a transparent outline counts as none) |
| Pixels | The screenshot differs from the approved one in more than 25 pixels. Renders on the pinned runner image are deterministic, and a cosmetic change such as rounder corners must fail. |

A failure lists every problem in the scene at once, naming each element. CI uploads the HTML report, with side-by-side image diffs, as the `visual-report` artifact.

## Running it

```
npm run test:visual              # all checks; pixels are compared on Linux only
npm run test:visual:mutants      # proves the gate fails on planted defects (CI runs this every time)
```

Pixel comparisons run only in the pinned Linux CI container (`mcr.microsoft.com/playwright:v1.65.1-noble`), because fonts render differently on each system. The other checks run everywhere. The CI container uses Linux fonts, not Segoe, so the real Windows page is also checked locally with `npm run test:visual`.

## Changing how a page looks

1. Make the change. Locally, `npm run test:visual` must pass all the non-pixel checks.
2. Add the **update-visual-baselines** label to the PR. (Once the workflow is on main, you can also use **Actions → Visual baselines → Run workflow** on the branch.) The workflow renders every scene on the CI runner and commits the PNGs to `test/visual/baselines/linux/`.
3. The PR now shows the image changes. Review them as part of the PR; approving the PR approves the new look.
4. Remove the label. That re-runs CI against the new screenshots; the bot's own commit does not start CI.

The strict checks run during that workflow too. A page with a contrast or layout defect cannot produce approved screenshots.
