# Writer pack: design notes

For the app's maintainer. The agent never sees this file.

## 1. What the pack is

```
writer/
  AGENT.md                      identity, inputs, working order, how the page is assembled, fixed rules
  skills/bullets.md             shape, merging, hedges
  skills/truthful-language.md   verb ladder, inflation patterns, adjectives
  skills/summary.md             2 to 3 sentence positioning
  skills/headline.md
  skills/skills-section.md
  skills/tailoring.md           reading titles, selecting, ordering, mirroring
  skills/one-page-fit.md        counting, short and long procedures
  skills/style.md
  templates/choosing.md         decision order
  templates/{experienced-ic,early-career,career-changer,support-operations,generic}.md
  rubric.md                     per-line and whole-page self-review
```

Note: `skills/summary.md` could not be written by the authoring agent (a file-name guard blocked it); its full text was returned in the hand-off report and needs saving to that path.

Every example in the pack uses invented people in other fields. Nothing in it comes from a real bank.

## 2. Assembling a step's prompt

`claude-code.js` already builds the agent prompt as `GUARD + skill`. Keep that; change what `skill` is. Add a loader beside `skill(name)`, for example `pack(step)`, that concatenates files in a fixed order with a `---` line between them and throws if a file is missing.

| Step | Files, in this order |
|---|---|
| **draft** (propose all tracks) | AGENT, step text "choosing tracks" (see section 3), templates/choosing + all five templates, tailoring, bullets, truthful-language, summary, headline, skills-section, one-page-fit, style, rubric |
| **draft one** (`only`) | Same, without the "choosing tracks" step text |
| **rewrite** (`only.replace`) | Same as draft one. The difference is in the user message (section 4) |
| **repair** (new, optional, section 4) | AGENT, bullets, truthful-language, style, rubric. No templates |
| **propose facts** (extractor) | extractor.md as it is, plus only the "verb ladder" section of truthful-language.md |

Why this shape:

- The whole pack is about 8,750 words, roughly 12,000 tokens. It fits one prompt with room for a 60-fact bank. Sending all five templates costs about 900 words and lets the model choose per track; choosing in code would need a career-stage classifier that does not exist yet.
- Rubric goes last so it is the freshest thing before the answer.
- **The extractor keeps its own skill.** It reads notes and produces facts; it is not writing a page, and the writer's craft rules would push it to polish claims. The one thing it should share is the ladder, so `verbCeiling` means the same thing in both steps.
- Add a test that loads each step's pack and asserts: every file exists, total under a size cap (say 60 KB), no em dash, and the level lists in truthful-language.md agree with `VERBS` in vocab.js (see section 4, item 7).

## 3. What in drafter.md becomes redundant

- **"Drafting lines"**: all of it. Replaced by bullets, truthful-language, summary, headline, skills-section, style and AGENT.
- **"Filling one page"**: all of it. Replaced by one-page-fit and the templates.
- **Keep "Choosing the tracks" and "Notes"** (about 200 words). They are instructions for one step, not writing craft. Move them to something like `writer/steps/draft-tracks.md` and delete drafter.md.

Three places where drafter.md and the pack disagree, and the pack is deliberate:

1. drafter.md says a bullet "should read as that quote made résumé-shaped". That produces paraphrased notes. The pack starts from the quote but builds action, object, tool, scale and outcome, and merges facts under stated limits.
2. drafter.md allows "1 to 3 bullets" under a school. `compose()` filters education roles out of the jobs list, so those bullets never reach the page. The pack tells the writer not to place bullets under a school.
3. drafter.md's skills examples ("Testing: ...") invite activity phrases, which `checkLine` then flags as "not a tool". The pack makes skills lines names only.

## 4. Recommended changes outside the pack (described, not made)

**Schema (`DRAFT_SCHEMA`)**

1. Add planning fields before `headline` in each track, so the model commits to a plan before writing: `template` (enum of the five names), `screensFor` (3 to 5 strings: what this family looks for), `leadFactIds`. Field order in a schema matters to output order.
2. Add `omittedFactIds` (relevant-looking facts left out, optional `why`). Code can then note "N confirmed facts unused" without guessing which were deliberate.
3. Change `skills` from `string` to `{ label, items: [string] }` or `{ text, factIds }`. Today a skills line cites nothing, so the writer has no forcing function to tie each item to a fact, and code can only check against the whole bank.
4. Add `words` (the writer's own count of its lines). Compare with `pageWords` and note large gaps; a writer that miscounts by 100 is not doing the fit step.

**User message and context (`draftContext`, the `ask` string)**

5. `linesAlreadyDecided` sends only id, kind, status and text. Add `factIds`, `roleId`, `sectionId`, and whether the line was approved with check errors. Without these the writer cannot reuse an approved bullet in the right place, and it treats force-approved lines as models to imitate.
6. State the fixed words: "the page count includes N words you do not write (name, titles, employers, section labels, certifications); your lines should total X to Y". Code can compute N exactly from `pageText`. The pack currently estimates 20 to 50.
7. For a rewrite, send the current draft: its lines in order with ids, each line's check errors and flags, the page word count, and the confirmed fact ids it does not cite. Replace the fixed phrase "which came out short" with the real reason (short, long, or the person's own instruction as free text). A rewrite prompted by "too repetitive" should not be told to add more.

**Checks and vocabulary**

8. Add the pack's unrated verbs to `VERBS` so they stop raising "the verb list doesn't rate" flags: level 1 processed, scheduled, reconciled, inspected, served, taught; level 2 drafted, compiled. The pack and vocab.js should be kept in step by the test in section 2.
9. `verbLevel` reads "launch", "redesign", "lead" and "build" as verbs wherever they stand, so "review with a team lead" fails as an ownership claim. A noun-position exemption (after "a", "the", "team", "tech") would remove a class of false errors. The pack already tells the writer to avoid strong words mid-line, so this is belt and braces.
10. `checkBullet` builds the allowed-words set from `claim + quote + variants`. Variants are model-written. A strong word in a variant therefore licenses that word in a line. Either stop generating variants in the extractor (the writer makes them unnecessary) or leave them out of `factText`.

**Flow**

11. Add one repair call. After `addLine`, collect new lines whose checks have errors and send them back once with the errors and the cited facts. Today a failing line is stored as drafted and the person must reject it or force it.

**Page assembly**

12. Education-kind facts have no bullet home: bullets under a school are dropped by `compose()`, and `checkLine` rejects non-project facts under projects. The early-career template needs one of: render bullets under education roles, or accept education facts under projects.
13. Section order is fixed in `toMarkdown`. If `template` is stored on the track, the renderer could honor two variations that matter: projects and education above experience for early career, and skills above experience for support and operations.

## 5. The biggest quality gaps in drafter.md and its output

Read against one approved track in a real bank (19 lines; lines cited by id only).

**1. Over-merging while the bank sits unused.** 8 of 12 bullets cite three or four facts and are flagged for it. The same track cites 37 of 59 confirmed facts and its lines total about 465 words, the bottom of the range. The writer packed several facts into each bullet, then ran out of bullets. Merged bullets also pick up errors from secondary facts (a tool named only in an uncited fact, in L28 and L38). drafter.md says "use more of the person's facts before writing a longer bullet" but gives no method for when to merge or how to find unused facts. Pack: bullets.md (two facts per bullet, what a merge may carry) and one-page-fit.md (unused facts first, then unmerge).

**2. Generic openers and stacked clauses.** L37 opens "Performed backend testing with", L40 "Participated in". Most bullets follow one pattern: verb, object, then two or three "-ing" clauses (L37, L39, L41 each chain three activities). Nothing lands because everything is in every line. One hedge is doubled and awkward (L32 says "about" and then adds a parenthetical estimate note). drafter.md offers a four-part formula in one sentence and no examples. Pack: bullets.md (specific opener, one tail at most, hedge inside the phrase) and rubric items 9, 10, 13.

**3. The same context repeated across the page.** The project's source and target languages appear in the headline, the first summary sentence, three bullets and a skills line; one request-format phrase appears in five lines; the single quantified result appears in full in both the summary (L3) and a bullet (L32). A recruiter reads this as a thin page restating itself. drafter.md has no whole-page view at all. Pack: style.md (state context once), summary.md (the summary refers, the bullet proves), rubric items C, H, I.

**4. Skills lines written as prose.** L42 is a list of activities, not tools (six flags). L43 lists query keywords in parentheses and a tool no fact names (three errors). L45 annotates items with commentary in parentheses. The drafter's own examples model this, and its rule "only tools the facts name" is contradicted by its sample categories. Pack: skills-section.md (names only, no commentary, order by target).

**5. No ladder depth and no self-review, so errors reach approval.** 6 of 19 lines carry check errors and were force-approved. Causes: a level 3 opener on a ceiling 1 fact (L6), a level 2 participle used as an adjective for the system under test (L37, L7), a role noun read as a leadership claim (L38). drafter.md lists five level 1 verbs and three level 2 verbs, says nothing about strong words mid-line, and never asks the writer to check its work. A related whole-page miss: the summary gives a full sentence (L36) to coverage work that none of the track's five target titles ask for and only one bullet supports. Pack: truthful-language.md (about 85 verbs across levels, nine inflation patterns with fixes), rubric items 2, 3, J, and the review step in AGENT.md.

## 6. What to watch after wiring it in

- First drafts will have more, shorter bullets. Check `MAX_NEW_LINES` (60) is not hit when drafting several tracks at once.
- Reused lines: the pack says to reuse approved lines word for word. If old approved lines are weak (merged, repetitive), a rewrite will keep them. Consider letting the person mark a rewrite as "fresh wording" so approved lines are context, not constraints.
- Measure, per draft: share of new lines with check errors, share of bullets citing three or more facts, share of confirmed facts cited, page words. Those four numbers would have caught every gap above.

## 7. Revisions after the first real rewrite (trial 1)

The first rewrite fixed the over-merging in section 5 and overshot: 18 bullets, most under 20 words, one task split into a bullet per step, the core work below the fifth bullet, a 31-word skills section and no number in the summary. Pack changes made in response:

- Bullets end with a period (the pack said the opposite while its own examples and every approved line had one).
- `bullets.md`: a "stands alone" test, a 14-word floor, and steps of one task stay in one bullet.
- `choosing.md`, `one-page-fit.md`: bullet counts are caps; fill slots before unmerging.
- `tailoring.md`: themes follow the headline, core function in the first three bullets.
- `summary.md`: the best number appears in the summary in short form.
- `skills-section.md`: one line of methods a fact states is allowed (supersedes section 3, item 3); budgets lowered.
- `AGENT.md`: rules for replacing an existing draft.

The prompt files total about 9,550 words.

## 8. Evidence review changes (2026-11-25)

Each rule was checked against outside evidence. `EVIDENCE.md` (not sent to the model) tags every rule as evidence-backed, convention or product choice. Scorer output is a prompt to look, never a target; a new rule needs a source or is marked product choice.

- `summary.md`, rubric C and J: the summary may carry the best result with its figure (short form, hedge kept). Only a copied sentence or clause fails. The claim that screening tools flag repeated phrases is deleted: it had no source, and the ban caused a trial failure (L58). This restores the trial 1 rule in section 7.
- `AGENT.md`, `summary.md`, rubric 4: one number rule. The fact that owns a number is cited first, because the check reads the first cited fact.
- `style.md`, `bullets.md`: the flat weak-opener list is gone. Both point to rubric item 9: a vague opener fails only when the facts support a more specific action. "Assisted" and "Supported" stay as honest hedges.
- `support-operations.md`: the reading order no longer promises skills after the summary. The app prints Skills last.
- Rubric D, `one-page-fit.md`, `AGENT.md`, template totals: no length floor. Only an over-length page fails. A short page gets a line in `notes`, never padding. "Skim in ten seconds" is reworded (no sourced timing figure exists).
- `AGENT.md`, `choosing.md`: sections may carry dates. A single long job shows growth through its real sections and the scope the facts state, and never implies a promotion or title change.
- `tailoring.md`: a new part on "terms these postings use". A posting's exact spelling only where a fact backs the term, strong unbacked terms listed as gaps in `notes`, no stuffing.
- Duplicate wording trimmed to make room (`one-page-fit.md` do-not list and examples, `style.md`, `skills-section.md`). No rule was removed by the trims.

The prompt files total about 9,590 words.
