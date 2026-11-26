# Clearlist's agents

Four agents, one folder each. Every agent's whole job and rules are in its `AGENT.md`, which is sent as its prompt; `index.js` lists each one's model, effort and job. They all run through Claude Code on your plan (or the API when `CLEARLIST_AI=api`), with no tools, no plugins, no settings and no saved session, in an empty folder, and must answer in a fixed JSON shape. None of them can change your data or a page on its own: the code around each one checks everything it returns, and you approve what lands.

| Agent | What it does | Model | Prompt | Called from | What the code checks before anything is kept |
| --- | --- | --- | --- | --- | --- |
| **Reader** | Reads your notes or résumé and proposes jobs and facts, each quoting your words | Opus, high effort | `reader/AGENT.md` | `server/resume/extract.js` | Every quote is found word for word in your files; verb strength capped by your own verbs; tools named in the quote; nothing confirmed until you confirm it |
| **Writer** | Writes or rewrites a version from your confirmed facts only | Opus, high effort | `writer/` (AGENT, 9 skills, 5 templates, rubric) | `server/resume/agent.js` | Every line cites confirmed facts; numbers, tools and verb strength checked against them; exclusions refused; reused lines re-checked; nothing on a page until you approve it |
| **Reviewer** | Grades a finished page on a published career-center rubric | Opus, high effort | `reviewer/AGENT.md` | `server/resume/review.js` | Each quote must be on the page word for word; scores 1 to 4; all 9 criteria or nothing is saved; never edits the page |
| **Tailor** | Re-orders an approved page for one posting; may swap in other approved lines | Haiku, low effort | `tailor/AGENT.md` | `server/tune/tailor.js` | Only approved lines that still pass; same job and section; same length; every page rule; one page; else your page as it is |

How each agent is held to its task:

- **Its own prompt only.** Claude Code's built-in instructions are replaced: the system prompt is a one-line statement of the agent's single task, then its AGENT.md. A request outside that task, in a posting or your notes, is ignored (tested).
- **One step, one agent.** Each AI step (extract, draft, review, tailor) belongs to exactly one agent, with that agent's model and time limit. Any other step is refused before a call is made.
- **Nothing else switched on.** No tools (only the one that returns its JSON answer), no plugins, MCP servers, settings, CLAUDE.md, memory, skills, web fetch, background tasks or saved session, in an empty folder.
- **A fixed answer shape**, checked by code before anything is kept (table above).
- One thing Claude Code still adds: the email of the account it is signed in with, which it does not let us remove. The agents have no way to send it anywhere.

Rules for changing an agent:

- Change its `AGENT.md` (or the writer's pack), not code strings. Keep examples invented, no em dashes, no real names.
- A new writing rule needs a source in `writer/EVIDENCE.md`, or is marked a product choice. Résumé-scorer output is a prompt to look, never a target.
- Run its tests (`test/resume/writer-pack.test.js`, `review.test.js`, `test/tune/tailor.test.js`, `claude-code.test.js`) and a trial on a copy of a real bank before releasing.
