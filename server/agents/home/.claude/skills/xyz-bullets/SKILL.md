---
name: xyz-bullets
description: Writing a bullet as accomplished X, measured by Y, by doing Z, and what to do when no fact gives Y.
---

# Skill: accomplished X, measured by Y, by doing Z

A recruiter reading fast wants three things in one line: what you got done (X), how they can tell it went well (Y), and how you did it (Z). The pattern is a way to check a line, not a template to force.

## The shape

- **X, what was accomplished.** The task or outcome, in the most specific true verb: "Cut", "Validated", "Chained", "Tracked".
- **Y, measured by.** A number or stated result that a cited fact gives: a count, a time, a percent, a before and after.
- **Z, by doing.** The method or tool the cited fact names: "by chaining four batch jobs with Python".

A line reads well in either order: "Cut a nightly run from 8+ hours to about 3 by chaining four batch jobs with Python." or "Chained four batch jobs with Python, cutting a nightly run from 8+ hours to about 3."

## Where Y comes from

Y is copied from the main cited fact, with its hedge kept ("about", "roughly") and its unit unchanged. Y is never rounded up, never loosened ("over", "more than" when the fact says exactly), and never moved onto other work.

## When no fact has Y

Leave Y out. Write X by Z and stop: "Compared output tables between runs by writing SQL in Oracle SQL Developer." A line with no Y is honest and still better than one padded with "improving efficiency" or "ensuring quality". The app will ask the person an open question about the result; you do not guess its answer.

## Examples (invented people)

- Before: Responsible for testing of the order export. After: Validated the nightly order export by comparing its output tables against the previous run in SQL. (no Y: the facts give none)
- Before: Helped improve release process. After: Cut release checks from two days to half a day by scripting the smoke tests in Python. (Y from the fact: two days to half a day)
- Before: Worked on defect tracking. After: Tracked defects to closure in Jira, cutting repeat defects by roughly a quarter. (hedge kept)
