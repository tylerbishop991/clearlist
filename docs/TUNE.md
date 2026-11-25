# Tune résumé

A job's page shows it in its **Résumé for this job** panel: the base that fits best (the résumé agent's track matcher, `matchJob`), a switch to another base, and that base tuned for the posting, with download and Mark as used. Today puts a résumé picker beside Apply on each card (the best fit chosen, or the nearest when none fits) with **Download tuned**, which tunes that base for the saved posting; pressing **I applied** on that card afterwards marks exactly that copy as used (the page names it; the server checks it was made for that job), filling Résumé sent. Undo still undoes the application: recording the résumé alone does not count as later work on it. The top of the job page also names the résumé to send. On wide screens Today's right column has a **Résumé for this job** hub for the job on screen: the résumé it will use, the verdict and why (the matcher's cautions plus its numbers: title, required tools held, tools you have that the résumé does not show, the next closest), and that résumé tuned for the posting (`/api/tune/brief`: changes, safety check, approvals waiting, gaps). It follows the picker. **I have this** (on a Not evidenced line on Today, or on a gap in the hub, the job page or /tune) records that you have it (kept in `tune/approvals.json` as `claimed`); the tuner then adds any gap it covers to the end of the résumé's first Skills line, for every job, listed as "Added: you said you have it" and allowed by the safety check. Undo / "I don't have it" takes it back. A sent copy records added skills as `resume: null` swaps (Résumé sent shows "X (added)") and rebuilds with exactly those. Applications shows, on each open application, the résumé to use (or, when none fits closely, the nearest) linked to it tuned for that job, next to the one you marked sent. `/tune` (**Tune** in the main nav, for now) is for pasting a fuller description. It is a port of the ats-lab wording tuner (`lab/tailor.py`, `lab/jd.py`), with the same rules.

## What it does

It takes one of your base résumés and a job description, then makes a copy. In the copy, skills you already show are written the way the job writes them, for example "Jenkins" becomes "CI/CD (Jenkins)".

- **Bases.** The résumé agent's final pages: every line approved and the page approved as a whole (`server/resume/tracks.js`). Each is laid out as a `.docx` (`server/tune/build.js`). The same page always builds the same bytes, and its sha256 names that version.
- **Where the bank is.** The first of these that has `resume/bank.json`:
  1. `settings.resumeDir`;
  2. `CLEARLIST_RESUME_DIR`;
  3. the data folder;
  4. a `clearlist-resume` folder beside the data folder.

## Rules, enforced in `server/tune/tuner.js`

- **Rename or expand only.** A skill the résumé doesn't support is never added; it is listed under Gaps.
- **Visible text only.** One `w:t` run is edited at a time, so it keeps its formatting. Hidden, white or tiny runs are skipped.
- **Where edits go.** Skills lines first, then Summary, then Experience bullets.
  - Plain lowercase job words ("ticketing") only go in Skills or Summary.
  - Tool names may go in bullets.
- **Never touched:** the name and contact block (before the first heading), and Education.
- **Approvals.** A pairing (job wording and your wording) is used only after you press **Approve** once. **Never use** keeps it out. Pairings are stored in `<data>/tune/approvals.json`, which starts empty.
- **Safety check.** The copy is checked against its base before download:
  - only the words of visible runs may change;
  - every other part must be byte-identical;
  - no word may appear that an applied pairing doesn't account for.

## Files (all in `<data>/tune`, apart from the job store; the daily run never touches them)

| File | What |
| --- | --- |
| `tmp/<id>.docx`, `.base.docx`, `.json` | A downloaded copy. Deleted when marked used, or after 7 days. |
| `used.jsonl` | One small record per **Mark as used**: job, base name and sha256, the copy's sha256, the swaps used and the job text. Never the file. |
| `bases/<name>.<sha>.docx` | Each base version a record points at, kept once, so **Rebuild copy** can make the exact file again. |

**Mark as used** fills the job's open application's **Résumé sent** with one line, for example `Junior SRE [79f1f9] + 2 wording: Amazon Web Services (AWS), CI/CD (Jenkins)` (at most 120 characters). With no open application for the job, it keeps the record only.

**Rebuild copy** re-tunes the kept base with the recorded job text and swaps. It refuses unless the swaps and the file's sha256 match what was sent.

## Résumés tab

`/resumes` (in the nav) shows every track as it reads (final pages with a `.docx` download from `/resumes/base/<id>`, drafts with why they are not final), the skills you said you have with Undo, every copy you sent (rebuilt exactly on download), and Resume Copilot's older copies. Editing lines from there is the next step; until then the résumé agent CLI edits tracks.

## Build and edit (Résumés → Build a résumé, or Edit on a résumé)

`/resumes/build` runs the résumé agent's steps on a screen (server/resume/workshop.js, same rules and the same bank lock as `scripts/resume-agent.mjs`): paste notes (saved under `resume/notes/` and added to the sources facts are quoted from), read them into facts (AI, $2.50 cap), confirm or reject facts, set the roles you aim for, draft résumés (AI, $2.50 cap), approve / reject / reword lines (a rewording is a new line that replaces the old one on every track and waits for approval), and approve a page as a whole. AI steps run in the background; the page polls `/api/resume/run` and shows the result and cost. `?track=<id>` (Edit) shows only that résumé's lines and page.
