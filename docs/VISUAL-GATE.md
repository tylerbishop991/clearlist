# Visual gate

Passing unit tests do not prove the page looks right. The visual gate renders every page, as a browser would, and fails the PR on any visual defect.

## What it covers

It covers 8 scenes:
- Today
- Today with the "Not for me" reasons open
- Today with the shortcut keys open
- the phone job view
- Done
- Filtered out, with every group open
- Settings
- an empty store

Each scene runs in 4 projects: desktop 1440×900 and phone 390×844, each in light and dark. The data comes from a fixed fixture with a frozen clock (`test/visual/fixture-server.mjs`). The fixture refuses POSTs, so a run never changes it.

## What fails it

| Check | Rule |
| --- | --- |
| Errors | Any console error, page error or Content-Security-Policy violation |
| Contrast | Every visible piece of text meets WCAG AA: 4.5:1, or 3:1 for large text. This includes text over gradients (the worst stop counts) and faded text (opacity counts). |
| Horizontal scroll | The page is wider than the viewport |
| Clipped text | Text overflows its box without an ellipsis or a scroll area |
| Touch targets | Buttons, rows and the nav are at least 44 px tall on phones. Every other control is at least 24 px (WCAG 2.5.8). Inline links in text are exempt. |
| Overlaps | Two controls that are on top overlap by more than 2 px. A popover or dialog floating over the page is allowed. |
| Names | A control has no accessible name |
| Focus | One of the first 25 Tab stops has no visible focus outline |
| Pixels | The screenshot differs from the approved one in more than 25 pixels. Renders on the pinned runner image are deterministic, and a cosmetic change such as rounder corners must fail. |

A failure lists every problem in the scene at once, naming each element. CI uploads the HTML report, with side-by-side image diffs, as the `visual-report` artifact.

## Running it

```
npm run test:visual              # all checks; pixels are compared on Linux only
npm run test:visual:mutants      # proves the gate fails on planted defects
```

Pixel comparisons run only on the Linux CI runner, because fonts render differently on each system. The other checks run everywhere.

## Changing how a page looks

1. Make the change. Locally, `npm run test:visual` must pass all the non-pixel checks.
2. Add the **update-visual-baselines** label to the PR. (Once the workflow is on main, you can also use **Actions → Visual baselines → Run workflow** on the branch.) The workflow renders every scene on the CI runner and commits the PNGs to `test/visual/baselines/linux/`.
3. The PR now shows the image changes. Review them as part of the PR; approving the PR approves the new look.

The strict checks run during that workflow too. A page with a contrast or layout defect cannot produce approved screenshots.
