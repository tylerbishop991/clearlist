# Clearlist's agents

Four real Claude Code agents, each built for one task. Each is an agent definition file in `home/.claude/agents/` (name, description, model, effort, permission mode, the tools it may not use, the skills it loads, and its instructions). The writer also has its own skills in `home/.claude/skills/`. The app runs every task as its agent: `claude -p --agent <name>` in the `home` folder, reading only that folder's settings, on your Claude plan (or the API with `CLEARLIST_AI=api`, which sends the same instructions and skills).

| Agent | Its one task | Model | Tools | Skills | Called from | What the code checks before anything is kept |
| --- | --- | --- | --- | --- | --- | --- |
| **clearlist-reader** | Reads your notes or résumé and proposes jobs and facts, each quoting your words | Opus, high effort | none | none | `server/resume/extract.js` | Every quote found word for word in your files; verb strength capped by your own verbs; tools named in the quote; nothing confirmed until you confirm it |
| **clearlist-writer** | Writes or rewrites a version from your confirmed facts only; suggests which versions to write | Opus, high effort | Skill (its own skills only) | 11: templates, tailoring, bullets, truthful language, summary, headline, skills section, one-page fit, style, rubric, choosing tracks | `server/resume/agent.js` | Every line cites confirmed facts; numbers, tools and verb strength checked; exclusions refused; reused lines re-checked; page length in printed lines; nothing on a page until you approve it |
| **clearlist-reviewer** | Grades a finished page on a published career-center rubric | Opus, high effort | Skill (its own rubric only) | 1: reviewer-rubric (9 criteria, with its sources) | `server/resume/review.js` | Each quote on the page word for word; scores 1 to 4; all 9 criteria or nothing saved; never edits the page |
| **clearlist-interviewer** | Asks up to six open-ended questions about work you never wrote down, each built on a confirmed fact | Sonnet, medium effort | none | none | `server/resume/interview.js` | Builds on a confirmed fact of that job; open-ended, never yes/no; names no tool your facts for that job don't show and never the gap itself; no repeats; your answers are saved word for word and become facts only after you confirm them |
| **clearlist-tailor** | Re-orders an approved page for one posting; may swap in other approved lines | Haiku, low effort | none | none | `server/tune/tailor.js` | Only approved lines that still pass; same job and section; same length; every page rule; one page; else your page as it is |

How each agent is held to its task:

- **Its own definition only.** Running as the agent replaces Claude Code's built-in instructions with the agent file. Each file opens with its single task and "Do nothing else"; a request outside that task, in a posting or your notes, is ignored (tested).
- **One step, one agent.** Each AI step (extract, draft, review, tailor, interview) belongs to exactly one agent and runs on its model, effort and time limit. Any other step is refused before a call is made.
- **Nothing else switched on.** No command, file or web tools; the writer and reviewer may only load their own skills (and the one unrelated built-in skill is blocked). No MCP servers, plugins, user settings, CLAUDE.md, memory, web fetch, background tasks or saved session.
- **A fixed answer shape**, checked by code before anything is kept (table above).
- One thing Claude Code still adds: the email of the account it is signed in with, which it does not let us remove. The agents have no way to send it anywhere.

Changing an agent:

- Edit its file in `home/.claude/agents/` or the writer's skills in `home/.claude/skills/`. Keep examples invented, no em dashes, no real names.
- A new writing rule needs a source in `docs/writer-evidence.md`, or is marked a product choice. Résumé-scorer output is a prompt to look, never a target.
- Run `test/resume/agents.test.js` and the agent's own tests, and a trial on a copy of a real bank, before releasing.
