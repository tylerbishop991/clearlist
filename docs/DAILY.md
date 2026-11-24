# The daily page

`npm run daily` (or `node scripts/daily-server.mjs`) serves the page at **http://127.0.0.1:4318**. It is local only. It reads the job store on every request, so it can stay running while the daily task refreshes the data.

## Views

The design goals, tokens and screen layout are in [DESIGN.md](DESIGN.md).

- **Today**: the jobs worth a look, best match first, as a list beside the selected job.
  - Each row shows the score, the title, and the company, pay, setup and age.
  - The job panel shows why it matches (what the posting asks for next to what you have), what to watch out for (including reposts), what they ask for, and the skills, with yours marked.
  - **Applied** and **Not for me** (pick a reason 1 to 7, with an optional note) move a job to *Done*. **Save** keeps it on Today under *Saved*.
  - A toast confirms each decision and offers **Undo**. Every click is stored in `user_actions` and will later tune the scores.
  - On a phone, the list and the job are separate pages, and the job has a fixed action bar.
- **Done**: today's decisions, newest first, plus your saved jobs.
  - **Undo** puts a job back on Today.
  - Click a "Not for me" reason to change it.
- **Filtered out**: every hidden job, under exactly one group (location, a reject rule, low score and so on), each with its reason in plain words. Groups that come from a rule link to it in Settings.
- **Settings**: switch each reject rule on or off, and see how many jobs each hides today.
  - Set the years limit and the seniority levels.
  - Set the show line (0 to 100).
  - Saving writes `settings.json` and re-checks today's jobs straight away. A bad value is refused and the file is left as it was.

A banner appears when:

- the last run finished more than 26 hours ago;
- this morning's job collection stopped before it finished (the collector also exits non-zero and logs "sourcing run ended before it finished");
- a step of the last daily run did not finish;
- the last collection checked job boards but brought back no jobs at all;
- one job-board reader (Lever, Workday, and so on) found jobs in each of the two runs before and none in the last one, which usually means a site change broke it;
- the last update failed;
- updates have been deferred for more than 3 days.

## Keys

| Key | Action |
| --- | --- |
| `j` / `k` | next / previous job |
| `o` | open the posting |
| `a` | applied |
| `s` | save |
| `n` | not for me |
| `1`–`7` | pick the "not for me" reason |
| `u` | undo your latest decision |
| `?` | show all keys |
| `Esc` | close, or go back to the list on a phone |

## Setup

- `settings.json` in the data folder needs `"profilePath"` pointing at your profile JSON, or set `CLEARLIST_PROFILE` instead.
- `npm run match` (`scripts/match-run.mjs`) records today's results. The daily task runs it after sourcing.

## Safety

- The server binds to 127.0.0.1 and only answers its own host names, which blocks DNS rebinding.
- Every POST must come from the page itself (`Origin`), be JSON, and be under 20 KB.
- Pages carry a nonce-based Content-Security-Policy.
- All text from postings is escaped, and only `http(s)` links are rendered.
