# The daily page

`npm run daily` (or `node scripts/daily-server.mjs`) serves the page at **http://127.0.0.1:4318**. It is local only. It reads the job store on every request, so it can stay running while the daily task refreshes the data.

## Views

- **Today**: the jobs worth a look, best match first. Each card shows:
  - the posting link, company, location, pay, match score and posting age;
  - how often the posting was taken down and reposted;
  - why it was shown and what to watch out for;
  - the must-have requirements and the skills asked for.

  **Applied** and **Not for me** (with a reason and an optional note) move a job to *Done*, where **Undo** brings it back. **Save** keeps it in the list. Every click is stored in `user_actions` and later tunes the scores.
- **Filtered out**: every hidden job, under exactly one group (location, a reject rule, low score and so on), each with its reason.
- **Settings**: switch each reject rule on or off, set the years limit and the seniority levels, and set the show line (0 to 100). Saving writes `settings.json` and re-checks today's jobs straight away. A bad value is refused and the file is left as it was.

A banner appears when:

- the last run finished more than 26 hours ago;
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
| `u` | undo the latest decision in Done |

## Setup

- `settings.json` in the data folder needs `"profilePath"` pointing at your profile JSON, or set `CLEARLIST_PROFILE` instead.
- `npm run match` (`scripts/match-run.mjs`) records today's results. The daily task runs it after sourcing.

## Safety

- The server binds to 127.0.0.1 and only answers its own host names, which blocks DNS rebinding.
- Every POST must come from the page itself (`Origin`), be JSON, and be under 20 KB.
- Pages carry a nonce-based Content-Security-Policy.
- All text from postings is escaped, and only `http(s)` links are rendered.
