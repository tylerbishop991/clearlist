# Daily page design

## Goal

Clearlist's page is a calm daily triage tool. Within ten seconds of opening it you know how many jobs are new and which one is best. Each decision takes one key or one click. Every number on the page can explain itself: why a job is shown, why it was hidden, and what a filter does.

It should look like a finished product that a hiring manager would take seriously in a portfolio. That means dense but readable, quiet colour, and no stock-dashboard look.

## Principles

1. **List and detail.** Scannable rows on the left and the selected job on the right. On a phone, the list and the job are separate full pages.
2. **Evidence first.** "Why it's a match" pairs what the posting asks for with what you have. Watch-outs are amber, and nothing uses red unless something is wrong.
3. **One-key decisions with Undo.** `a`, `s` and `n` (then `1` to `7`), and `u` to undo. A toast confirms each decision and offers Undo.
4. **No urgency patterns.** No applicant counts, streaks, badges or promoted slots.
5. **Local and strict.** No external fonts, scripts or images. The Content-Security-Policy stays nonce-only, so there are no `style=""` attributes; geometry lives in SVG attributes or classes.
6. **Themes and widths.** Light and dark themes come from the same tokens. The page works from 360 px wide, with 44 px touch targets on phones, and respects reduced motion.

## Tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#f7f6f2` | `#121211` | page |
| `--surface` | `#ffffff` | `#1c1c1a` | cards, rows |
| `--ink` / `--muted` | `#1a1a17` / `#5f5e58` | `#edece7` / `#a3a29b` | text |
| `--line` | `#e2e0d9` | `#33322e` | borders |
| `--accent` (+ `-soft`) | `#2450c8` | `#8ab4ff` | selection, links, primary |
| `--good` / `--warn` / `--bad` (+ `-soft`) | green / amber / red | lighter | applied, watch-outs, errors |

The type is the system UI stack: 15 px body, 28 px page title, 22 px job title and 12 px uppercase section labels. Numbers use tabular figures. Corners are 10 px on rows and buttons and 14 px on panels.

## Screens

**Header**
- A sticky header holds the wordmark, the views (each with a count) and when the data was updated, in local time.
- A banner shows when the daily run has a problem.

**Today**
- The lead line reads "14 worth a look · 563 checked · 549 filtered out".
- Each row is about 56 px high:
  - a score ring with its number;
  - the title, then one facts line (company · pay · setup · age), with pay in ink and missing pay muted;
  - a glyph on the right for saved, watch-out or limited details.
- Saved jobs sit under a "Saved" label after the open ones.
- The detail panel shows, in order:
  - the title as a link, the company and the place;
  - a large ring with its band (Strong, Good or Fair);
  - a facts strip: setup, pay, years, degree and posted;
  - a sticky action bar: Open posting, Applied, Save, Not for me;
  - Why it's a match: a label plus evidence, which expands to the posting's wording;
  - Watch out, including reposts;
  - They ask for;
  - Skills, with the ones you have marked.
- "Not for me" opens a small popover. It has the reasons numbered 1 to 7 and an optional note.
- When nothing is left to review, a caught-up panel shows today's counts and links to Done and Filtered out.
- A shortcut hint strip sits under the list on wide screens, and `?` opens the full key list.

**Done**
- Today's decisions, newest first.
- Each one has a status pill (Applied, Not for me · reason, or Saved) and Undo.
- Click a reason pill to change the reason.

**Filtered out**
- Groups, largest first, each with its count and a link to the rule in Settings.
- Each row shows the title, the company and the exact reason.

**Settings**
- Cards for "Hide before scoring":
  - a switch for each rule, with how many jobs it hides today;
  - toggle pills for the seniority levels;
  - a stepper for the years limit.
- A "Show line" card with a slider and its number.
- A "Save and re-check" button, which reports how many jobs now show.

## Behaviour

- Decisions post to `/api/action` and then reload, so the page always shows the stored truth.
- The toast and your place in the list survive the reload in `sessionStorage`.
- Undo posts `cleared` for that job.
- Changing a reason on Done records a new `not_for_me` action with the new reason. The newest action wins.

## Not in this version

- "Show on Today anyway" for a filtered job. It needs an override that matching respects, so it is tracked separately.
- A command palette and company logos. Logos would be external fetches.

## Look (v0.3)

- **Depth:** a soft accent glow behind the header area, a frosted sticky header, and elevated cards with layered shadows. The selected row gets an accent ring.
- **Identity:** each company gets a monogram avatar in a stable colour (a hash of its name picks one of 8 hues), with solid fills and white initials. The same avatar appears on Today, in the job header and on Done.
- **Hierarchy:** the hero pairs the date and counts with four stat tiles: worth a look, strong matches, DFW or remote, and pay listed. Scores are coloured badges (Strong green, Good blue, Fair grey) that carry the band word, not colour alone.
- **Facts as chips:** pay is a green chip when listed and a dashed "Pay not listed" chip when not. Setup and age are neutral chips. The job's facts are a chip row instead of a grid.
- **Sections:** sections are tinted cards: green for "Why it's a match", amber for "Watch out", and neutral for the rest.
- **Type:** headings use Segoe UI Variable Display with tight tracking, and the body uses Segoe UI Variable Text.

## Layout v2 (v0.4)

This supersedes the earlier "Today: list + detail" layout. The look tokens above still apply.

- **Shell:** a left sidebar holds the brand, the views (with icons and counts), a "Today's run" card (checked, worth a look, filtered out, decided), the keys and freshness. On a phone it becomes a sticky top bar with the views in a row.
- **Today:** one job at a time.
  - The header pairs the date and counts with a progress bar of decided against total.
  - An "Up next" strip is a horizontal, scrollable listbox of job chips (avatar, title, company, score). Saved jobs come last under a "Saved" label.
  - The focus card shows the header (avatar, title, dial) and the fact chips. Below them, a two-column grid has "Why it's a match" on the left and "Watch out" plus "They ask for" on the right, with skills underneath.
  - A decision dock (previous and next, Not for me, Save, Applied, Open posting) is sticky at the bottom of the card. On a phone it is fixed to the bottom of the screen.
- **Done:** a board with three lanes (Applied, Not for me, Saved), each with a count and its cards.
- **Filtered out:** a "Why jobs were hidden" overview of groups with proportional bars, which link to the groups beside it.
- **Settings:** the filters card on the left. The show line, how-it-works and save sit on the right.

## Motion (v0.5)

The timings were measured in a browser on Linear, Raycast, Superhuman and Levels.fyi:
- hovers take 100–200 ms;
- movement takes 160–300 ms on a strong ease-out (`cubic-bezier(0.23, 1, 0.32, 1)`);
- entrances fade and slide up;
- progress animates.

What Clearlist does:
- **Buttons:** they lift 1 px on hover with a shadow (160 ms) and press to 96% on click. The primary button brightens.
- **Strip chips:** they lift on hover and press on click. The chosen chip pops (220 ms) and the strip glides to it.
- **Next and previous:** the new job card slides in from the direction of travel (240 ms).
- **Decisions:** the card leaves the way the decision points while the save is in flight (220 ms): Applied to the right, Not for me to the left, Save upward. After Applied or Not for me, the next job arrives from the right once the page reloads. If the save fails, the card comes back and nothing is remembered.
- **Entrances:** the header, the cards in the strip (staggered 30 ms) and the card fade and rise on load. On Done, Filtered out and Settings the lanes, panels and columns do the same. The score ring draws in (400 ms).
- **Progress and counts:** the progress bar grows from the last value this tab saw, and the sidebar numbers tick to their new values (450–500 ms).
- **Overlays:** the toast slides up. The popover and the keys dialog scale in. Opened groups' rows fade up.
- **Reduced motion:** with "reduce motion" set, none of this runs. CSS durations collapse, and the script checks the setting before every animation.

The motion check in the visual gate fails if:
- moving between jobs doesn't animate the card and the chip;
- any movement takes more than 400 ms or an entrance more than 560 ms;
- anything is still moving after 1 s;
- a hover response is slower than 200 ms;
- anything animates under reduced motion.

## The Docket (v0.6)

This supersedes "Look" and "Layout v2". The Motion timings and the visual gate still apply.

**Concept:** each job is a lit paper card on a desk, and you stamp it. The card is paper in both themes; only the desk changes (dark `#100F0D` with one warm lamp glow, light `#E4DCCD`). The spec came from Fable's art direction, after four rounds of feedback that earlier passes were too small.

**Brand**
- **Wordmark:** "Clearlist" in Fraunces 600, beside a three-bar deck logo whose top bar is vermilion and offset as if mid-swipe. The logo is inline SVG.
- **Colour:**
  - paper `#F3EDE2` (dark) or `#FBF8F2` (light);
  - ink `#1A1814`;
  - vermilion `#B8321A` for the brand and Pass;
  - green `#0F6B47` for Strong and Applied;
  - blue `#23479E` for Good;
  - amber `#8A5A00` for Fair, Saved and watch-outs.
  - The primary button is ink, not blue.
- **Type:** Fraunces (display), Geist (text), Geist Mono (labels and stamps). All three are OFL fonts to be self-hosted. Until they ship, local fallbacks are used: Palatino/Georgia, Segoe UI and Cascadia Mono/Consolas.
- **Material:** inline-SVG paper grain (`feTurbulence`) at 5%. Stamps have a rough edge from `feDisplacementMap`. There are no image files.

**Today**
- **Dateline:** a mono line: date, how many are left, how many are strong, checked, filtered out.
- **Progress ticks:** one tick per job. Decided jobs are coloured marks; jobs still to decide are a listbox of buttons, so a tick jumps to its job.
- **The deck:** the top card, with the next two jobs peeking beneath it ("Next · company · score").
- **The card:**
  - a kicker line (company · place);
  - the title in 40px Fraunces;
  - a mono facts line divided by hairlines;
  - the score as a 128px numeral in its band colour, with a 20-tick ruler;
  - ruled sections: why it matches, watch out (amber rule), they ask for, skills (yours underlined in green);
  - an action footer that stays visible while you scroll the card.
- **Stamps:**
  - `a`: APPLIED slams on (140 ms), the card dips, holds, and flies right.
  - `n`: asks why, then PASSED, and the card flies left.
  - `s`: SAVED, and the card lifts away.
  - **Drag:** the card follows the pointer, rotating up to 12°, and the stamp fades in with distance. Release past 110 px, or flick fast, to commit: right for Applied, left to Pass.
  - **Failed save:** the card comes back and the stamp clears.
- **Empty state:** "Desk clear." in 72px display type, with the day's tally.

**Other pages**
- **Done:** a ledger of slips under Applied, Passed and Saved. Each slip has a small rotated stamp, a Fraunces title, the score and Undo. Click a Pass stamp to change its reason.
- **Filtered out:** "N jobs never reached your desk." Each reason is a row with a large Fraunces count and a bar. It opens to struck-through slips with the exact reason.
- **Settings:** one paper sheet of ruled rows. Switches are 52×32 with an ink track when on. The show line is a 56px Fraunces number with a ruler slider coloured by band.

## Applications (Signal)

- **Flow:** one chart of every application's main path, merged by step name at each depth: Applied, then each step, then how it ended (Offer, Rejected, No reply) or that you are waiting. Colour means one thing each: blue for a first reply, violet for later steps, green for an offer, rose for a rejection, grey for waiting. Below 900 px the same flow shows as rows of bars.
- **Tree:** each company is a branch of its roles, and each role is a path of steps with dates. A step can branch from an earlier one (a take-home beside Round 1). The soonest step ahead has a filled violet dot; planned and undated steps are dashed.
- **Follow-ups:** a chip on the role, red when overdue, orange for today and the next two days, grey later. The same recruiter on two roles at one company says so; a referral shows on the company.
- **Update:** each role opens a panel to add a step (free name, optional date and time, optional branch), set the follow-up, the outcome and the details (recruiter, referral, and which résumé you sent, with names used before offered again), and add notes. Writes go to `POST /api/application`; a refused change keeps what you typed and says why.
- The visual fixture holds the only sample applications (made-up employers). Real stores show the empty state until you apply.

## Insights and Profile (Signal)

The owner's priority: line up the skills you have against what employers ask for, so you know what to push and what to get better at.

- **Skills map (Insights):** your strength runs in rows (solid or strong, basic, not on your profile), and how many open postings ask for a skill runs across. A dashed line at the median demand splits each row:
  - **Push:** in demand and you are strong.
  - **Grow:** in demand, but basic or missing.
  - **Keep:** strong, but asked for less.
  - **Skip for now:** neither.
  - Labels never collide; they move to a new sub-line. On phones the map becomes rows of bars.
- **Choosing a skill:** each skill is a `#skill-…` link, so the choice follows the address and Back works, and it still works without script through `:target`. The panel beside the map shows:
  - postings asking, and today's jobs asking;
  - your level and evidence;
  - the top employers asking;
  - its median pay against the overall median.
  - The pay chart highlights that skill's postings. All / Push / Grow / Only mine filter the map.
- **Profile:** your skills, most asked-for first, each with its zone, evidence and a link to its place on the map. Beside them is "Worth adding evidence for" (in demand, not on your profile), then your roles and places by name.
- One model serves both pages: `server/daily/skills-model.js`, which is pure and tested.

## Editing your profile

- **Make it Clearlist's own:** copies the profile file named in settings into `<data>/profile.json` as version 1 and points settings at it, so the daily run reads the same profile from its new home. The original file is only read, and `copilotDb` keeps Résumés pointing at Resume Copilot.
- **Edit:** each skill opens for its level (Basic, Solid or Strong), years and evidence; Remove (with Undo) and Add (search, or the in-demand skills you are missing). Basics, roles and places are toggles.
- **Nothing changes until Save:** a save bar lists the changes. See the effect rescores every open job with the draft and shows what would join or leave Today and how many scores move. Save and rescore keeps a new version, and Restore brings an earlier one back as a new version. History only grows.
