# M0.5 reality spike (throwaway)

Auto-apply plan M0.5 (`docs/AUTO-APPLY-PLAN.md`, section K). This folder is deleted once the one-page result is written; nothing in the product imports it.

**Run it only with Tyler at the PC.** It opens real employer forms in a visible Chrome.

## What it does

For each posting, in a fresh browser context in a visible, unmodified Chrome (Playwright, `headless: false`, no stealth, default pipe):

1. Opens the form and records which challenge widgets load (reCAPTCHA, hCaptcha, Turnstile, DataDome, Arkose, PerimeterX).
2. Fills the obvious fields from your profile file (names, email, phone, LinkedIn, location). Sensitive fields (SSN, date of birth and the like) are never filled. It never clicks anything.
3. Chooses your résumé and watches for 5 seconds. It records whether the file goes up on choosing, and any other background posts. Requests are recorded by host and path only.
4. **`fill` mode:** arms a guard that aborts every request that could send something (anything but GET). You may finish filling by hand to see how far it gets. Submit is blocked anyway.
   **`hand-submit` mode:** no guard. You check every field and press Submit yourself. The script records what the next page shows: confirmation, emailed-code prompt, CAPTCHA, validation error or block.
5. Takes full-page screenshots at each step and writes `result.json` per posting, plus `results.json` and `results.md` (with the decision 5 go/no-go) for the run.

The browser can never reach Clearlist itself (`127.0.0.1:4318` and `localhost:4318` are blocked). LinkedIn and Indeed URLs are refused. Any site other than 127.0.0.1 needs `--watching`.

## Running it

1. Make a profile file **outside the repo**, for example `%USERPROFILE%\spike-profile.json`:
   ```json
   { "firstName": "…", "lastName": "…", "email": "…", "phone": "…", "linkedin": "…", "location": "Dallas, TX", "resumePath": "C:\\…\\resume.pdf" }
   ```
2. Make `postings.json` with about 10 real Greenhouse, Lever and Ashby postings you might apply to, in `fill` mode. Add 2 or 3 you really want in `hand-submit` mode:
   ```json
   [
     { "url": "https://job-boards.greenhouse.io/acme/jobs/123", "mode": "fill" },
     { "url": "https://jobs.lever.co/acme/abc/apply", "mode": "hand-submit" }
   ]
   ```
3. Run it:
   ```powershell
   node scripts/spike/apply-spike.mjs --postings postings.json --profile $env:USERPROFILE\spike-profile.json --watching
   ```
   The terminal tells you when to look and waits for Enter. Results go to `data/spike/<date>/`, which git ignores.
4. When a confirmation email arrives (or 24 hours pass without one), record it. `3` is the posting's number in `results.md`:
   ```powershell
   node scripts/spike/apply-spike.mjs --results data/spike/2026-12-03 --email 3 yes
   ```

## Tests

`node --test test/spike/spike.test.js` runs the unit tests. The end-to-end fixture run opens a visible browser on a local form at 127.0.0.1, so it runs only on request:

```powershell
$env:SPIKE_E2E = '1'; node --test test/spike/spike.test.js
```

## Not covered here

- The five-minute smoke test of the C9 agent command (also part of M0.5). It is a single `claude -p` run, done by hand.
- The network-panel check for background posts beyond what Playwright sees. Playwright records every request the page makes, so this should match.
