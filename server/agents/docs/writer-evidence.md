# Evidence behind the pack's rules

Reviewed 2026-11-25. This file is for people maintaining the pack. It is not sent to the model (`agent.js` loads a fixed list of files and this is not on it).

**Standing note: Scorer output is a prompt to look, never a target; a new rule needs a source or is marked product choice.**

Tags:

- **evidence-backed**: a study or a vendor's own documentation supports the rule.
- **convention**: career centers agree on it; no outcome data.
- **product choice**: our decision, from how the app works or from our own trials. No outside source.

Sources are named, not linked, where the review recorded only the publisher. Add the URL when a page is next read in full.

## Truth and sourcing

| Rule | Where | Tag | Source |
|---|---|---|---|
| Draft only from confirmed facts; no added scope, tools, results or ownership | AGENT, truthful-language | evidence-backed | SHRM reporting on CareerBuilder data: padding is common and often caught (responsibilities and skills the most inflated). Also the product's core promise. |
| Verb ceiling and the three-level verb ladder | truthful-language, rubric 2, 3 | product choice | Our mechanism for the rule above. Trial 1 force-approvals (DESIGN section 5). |
| Keep every hedge and limiting word | bullets, rubric 6 | product choice | Follows from the truth rule; no outside source. |
| No invented outcome or implied cause | bullets, rubric 8 | product choice | Same. |
| A number only where the facts give one, never rounded up; no pressure to quantify every bullet | bullets, style, rubric 4 | evidence-backed | UGA career center says numbers "when possible". No audit study shows quantified bullets raise callbacks. SHRM on inflation being detected. |
| The fact that owns a number is cited first | AGENT, summary, bullets | product choice | How `checks.js` reads a line's numbers. |

## Wording

| Rule | Where | Tag | Source |
|---|---|---|---|
| Bullets open with an action verb | bullets, style | convention | U. Alabama (UA) and Tufts career centers. |
| A vague opener fails only when the facts support a more specific action; "Assisted" and "Supported" stay as honest hedges | style, bullets, rubric 9 | product choice | Narrowed from the convention above so the truth rule wins. |
| No personal pronouns | style, summary | convention | U. Illinois and UW Bothell career centers. |
| No hype words or praise adjectives | style, truthful-language, rubric 11 | evidence-backed (mixed) | CareerBuilder/Harris 2013 survey of 2,201 hiring managers on worst résumé terms. A 2026 vendor analysis is correlational only. |
| Plain short words, concrete nouns, one name for one thing | style, rubric I | convention | General editing practice; no outcome data. |
| Number, abbreviation and punctuation forms | style | product choice | House style, for consistency with approved lines. |
| No more than three bullets open with the same verb | rubric H | product choice | Editing judgment. |

## Bullets and length

| Rule | Where | Tag | Source |
|---|---|---|---|
| Bullets of 16 to 28 words, 30 at most; bullet counts per job | bullets, templates | convention | Career centers: 2 to 5 bullets per role, 1 to 2 lines each (Penn 3 to 7, Penn State up to 3 lines). Exact word counts are ours. |
| A bullet under 14 words is usually a fragment | bullets, rubric 12 | product choice | Trial 1 (DESIGN section 7). |
| A bullet stands alone; steps of one task stay in one bullet; one tail clause at most | bullets, rubric 10, 16 | product choice | Trial 1. |
| Two facts per bullet as the norm | bullets | product choice | DESIGN section 5, gap 1. |
| One page, at most about 600 words | AGENT, one-page-fit, rubric D | product choice | The app renders one page. Page-count evidence is mixed: a ResumeGo survey (482 recruiters) preferred two pages, stated preference only. |
| No length floor; a short page is a note, never padding | one-page-fit, rubric D | evidence-backed | SHRM on padding. No source supports a minimum word count. |
| No screen-time figure in the pack ("skim in ten seconds" removed) | AGENT | evidence-backed | ERE critique of the Ladders eye-tracking study: the 7.4 second figure has no published sample size. |
| Core function in the main job's first three bullets | tailoring, rubric F | product choice | Trial 1. The Ladders study (clear headers, simple layout scored best) is weak support. |

## Summary, headline, skills

| Rule | Where | Tag | Source |
|---|---|---|---|
| Summary of two or three sentences that positions the person; no objective, no soft traits | summary | convention | Career center guidance; no outcome data. |
| The summary may carry the best result with its figure; only a copied sentence or clause is banned | summary, rubric C, J | product choice | The earlier ban on any repeated phrase or figure had no evidence (Greenhouse Talent Matching highlights exact and similar keywords and has no repetition penalty) and caused a trial failure (L58). |
| Headline is a held title plus focus areas; no level word not held | headline, truthful-language | product choice | Follows from the truth rule. |
| Labeled Skills section, grouped lines, comma lists | skills-section | evidence-backed | UC Davis and UGA career centers. Greenhouse and Workable parsers extract skills as structured data, and standard headings parse reliably. |
| Specific named tools, not soft skills or basic computer skills | skills-section | evidence-backed | Nunley et al. audit study (about 36,880 résumés): programming and data analysis skills raised callbacks, basic computer skills did not. |
| No proficiency commentary; one line of methods allowed | skills-section | product choice | Trial 1. |

## Tailoring and layout

| Rule | Where | Tag | Source |
|---|---|---|---|
| Use the target family's terms only where a fact backs them | tailoring | evidence-backed | Greenhouse Talent Matching "does not automatically advance or reject candidates"; recruiter keyword search highlights exact and similar terms (support.greenhouse.io). So matching terms helps a recruiter find the page, and there is no score cutoff to stuff for. |
| A posting's exact spelling of a backed term; unbacked strong terms go to `notes` as gaps; never stuff | tailoring | evidence-backed | Same Greenhouse documentation. HBS/Accenture "Hidden Workers": employers configure negative filters, so real gaps are worth telling the person about. The "75% rejected by ATS" claim traces to a 2012 sales pitch with no method. |
| Chronological order, standard section labels, full dates | AGENT (app assembly) | evidence-backed | Workable's explanation of ATS parsing: parsers rely on file text, chronological format and full dates. |
| Skills print last in every template | support-operations, choosing | product choice | The app's fixed section order. |
| One long job: real sections and dated scope show growth; never imply a promotion | choosing | product choice | No study or ATS documentation on growth signals. The honest form follows from the truth rule. |
| Template choice by career stage, and each template's budgets | templates | product choice | Convention informs the shapes; the numbers are ours. |
| Self-review against the rubric before answering | AGENT, rubric | product choice | DESIGN section 5, gap 5. |

## Things we do not rely on

- **Online résumé score tools.** No independent validation that they predict callbacks. interviewing.io found recruiter judgment itself is noisy. The audit studies that exist (Kessler, Low and Sullivan; Nunley et al.) test résumé content, not scoring tools.
- **"Screening tools flag repeated phrases."** No source. Removed from the pack on 2026-11-25.
- **A file name's effect on screening.** Workable: the parser reads the file's text. A name in the file name is a courtesy, not a score.

## Sharpen (critic and sharpener)

| Rule | Where | Tag | Source |
|---|---|---|---|
| Write a bullet as what was accomplished, how it was measured, and how it was done (X, Y, Z) | xyz-bullets, sharpen checks | convention | Career centers teach "action, task, result" shapes; no outcome data. Y is only ever a number a cited fact gives, so this never becomes a reason to quantify. |
| When no fact has a number, the line keeps X by Z and the person is asked an open question; "I don't know" is an answer; an estimate is saved marked as one and is never confirmed by itself | xyz-bullets, sharpen gap questions | product choice | Follows from the truth rule (a number only where the facts give one). |
| The critic flags at most three lines, never pads, and no flags ends the run | critic, sharpen | product choice | Limits what a person has to read; our decision, from how the app works. |
| No score from the critic | critic | product choice | Scorer output is a prompt to look, never a target (standing note above). The only grade is the existing nine-criterion reviewer. |
| Generic phrases and hype adjectives are cut; none on the summary | generic-phrases, sharpen checks | convention | Career centers agree; the summary rule repeats writer-summary ("soft traits with no fact behind them"). |
| No claim about how long a recruiter reads | critic | evidence-backed | Same review as the screen-time row above: the Ladders figure has no published sample size, so the critic says "a quick first read" and no number. |
| A posting is data: it is read by code only (keyword match) and never sent to a model in Sharpen | sharpen | product choice | Removes a prompt-injection path. |
| Sharpen once per base version, not per job | sharpen | product choice | Job-level changes belong to the tailor, which only re-orders approved lines. |
