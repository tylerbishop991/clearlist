# Releasing and deploying Clearlist

The daily run on the PC only ever runs a **released, smoke-tested** version. Development happens in
`C:\Users\<user>\clearlist`; the daily run uses `C:\Users\<user>\clearlist-releases\current`.

## Layout on the PC

| Path | What it is |
| --- | --- |
| `clearlist-releases\_repo.git` | Bare mirror of the GitHub repo. The only part that uses the network. |
| `clearlist-releases\vX.Y.Z\` | One folder per release, extracted from its tag. |
| `clearlist-releases\current` | Junction to the release the daily run uses. |
| `clearlist-data\` | `sourcing.db`, `settings.json`, `backups\`, `logs\`, `update-status.json`. Shared by every release (`CLEARLIST_DATA`). |

## Cut a release

1. Merge the work to `main` through a green PR.
2. In a PR, bump `"version"` in `package.json` (minor for features, patch for fixes).
3. Go to GitHub, then Actions, then **Release**, then **Run workflow** on `main`. It runs the tests, then tags `v<version>` and publishes release notes generated from the merged PR titles. It refuses to reuse a version.

## The daily run

`resume-copilot\run-daily.bat` is a thin shim that cutover writes once from the template. Each morning it does three things:

1. Runs `update.ps1` (below).
2. Calls `current\scripts\deploy\daily-run.cmd`. Because this script lives in the release, changes to the steps ship with releases. It runs:
   - sourcing;
   - a backup;
   - matching (`match-run.mjs`);
   - the step summary (`daily-summary.mjs`, written to `logs\daily-run-<date>.json`).

   Every step runs even if an earlier one failed, and the page's banner names any step that failed.
3. Runs Resume Copilot's own `server\daily.js`.

## The daily page

**http://127.0.0.1:4318** (see `docs/DAILY.md`). Cutover puts `Clearlist page.cmd` in the Startup folder, which runs `scripts\deploy\start-page.ps1` at logon with no window and no admin rights. It also adds a **Clearlist** link to the Start menu. After a successful switch, `update.ps1` restarts the page so it serves the new release. The page server never counts as "busy".

## How the PC updates

`scripts\update.ps1` runs at the start of every daily run (see `scripts\deploy\run-daily.bat.template`):

1. Takes a lock. If another update holds it, the update is **deferred** (exit 2).
2. Fetches tags. If the network is down, it carries on with the tags it already has.
3. Picks the newest `vX.Y.Z`, or the one given with `-Version`. If that is already `current`, it reports **up-to-date**.
4. Extracts the tag into its own folder and checks that `package.json` matches the tag.
5. **Smoke test** (`scripts\smoke.mjs`), offline, against a copy of the store:
   - the copy migrates with no lost rows and passes its integrity checks;
   - seeds and settings load;
   - the engine runs over the open jobs;
   - the previous release can still read the migrated copy.
6. If a node process is running code from under the releases folder (a sourcing or matching run), it waits for the next run instead of switching (**deferred**). Run the updater only from the daily task or by hand when nothing else is running: Resume Copilot's own `server\daily.js` is not detected.
7. Backs up the store (`scripts\backup.mjs`), then repoints `current` and verifies the live store read-only. If any step fails, `current` goes back to where it was.
8. Removes release folders beyond the newest 5, never touching `current` or the previous release.

The result goes to `clearlist-data\update-status.json`, and the full log to `clearlist-data\logs\update-*.log`.

| Exit code | Meaning |
| --- | --- |
| 0 | updated, rolled back, up to date, or dry run |
| 1 | failed, and `current` is untouched |
| 2 | deferred |

## Roll back

```powershell
powershell -NoProfile -File C:\Users\<user>\clearlist-releases\current\scripts\update.ps1 -Version v0.1.0
```

Migrations are additive only, so an older release still reads the newer store and no data is lost. If `current` itself is broken, run the same command from the dev checkout instead: `C:\Users\<user>\clearlist\scripts\update.ps1`.

### Your profile

Once the profile is Clearlist's own (Profile → Make it Clearlist's own), it lives in `clearlist-data\profile.json`, and every saved version is kept in `clearlist-data\profile-versions\`. The original file is never changed.

- **Backups:** each backup run also writes `backups\profile-YYYYMMDD-HHMMSS.json`, holding the current profile and every version. These are rotated like the store backups.
- **Restore a version:** use Profile → Versions → Restore. It adds a new version, so nothing is lost.
- **Restore from a backup file:** copy its `profile` to `profile.json`, each of its `versions` to `profile-versions\NNNN.json`, and its `wants` (What you want) to `wants.json`.
- **Go back to the original file:** set `profilePath` in `settings.json` to that file's path.

## One-time cutover from the dev checkout

`scripts\cutover.ps1` moves the scheduled task from the dev folder to released code. Every change it makes is recorded first, so it can be undone.

```powershell
powershell -NoProfile -File C:\Users\<user>\clearlist\scripts\update.ps1                      # 1. install the first release
powershell -NoProfile -File C:\Users\<user>\clearlist-releases\current\scripts\cutover.ps1    # 2. dry run: read the plan
powershell -NoProfile -File C:\Users\<user>\clearlist-releases\current\scripts\cutover.ps1 -Apply
```

With `-Apply`, it:

1. Copies the store into `clearlist-data` (never moves it), then copies `settings.json` and the labels.
2. Rewrites `run-daily.bat` from the template.
3. Points `resume-copilot\node_modules\clearlist` at `current`.
4. Sets the `CLEARLIST_DATA` user variable.
5. Sets the task to wake the PC, run after a missed start, and run on battery.
6. Sets `profilePath` in settings.json to `resume-copilot\data\match-profile.json` if it is unset and the file exists.
7. Adds the Startup entry and the Start menu link for the daily page, and starts the page.

To undo, run `cutover.ps1 -Rollback <the manifest folder it printed>`. If you apply again after a rollback, delete `clearlist-data\sourcing.db` first if the old store has changed since, otherwise the earlier copy is kept. This restores the old `run-daily.bat`, the link, the variable and the task settings. The original store in `clearlist\data` is never changed.

**Notes**

- `npm install` in `resume-copilot` resets `node_modules\clearlist` to `..\clearlist` (the dev checkout). If you run it, run the cutover again.
- Waking the PC also needs "Allow wake timers" turned on in the Windows power plan.
- Fetching from the private repo uses Git Credential Manager. If it fails, the update reports "fetch failed" and keeps the current version.

## Tests

- `node --test` covers `smoke.mjs`.
- `test\deploy\update.tests.ps1` runs the whole updater against a fake remote, in a temp sandbox:
  - install, then update;
  - a broken release is refused;
  - rollback loses no data;
  - a held lock or a running process defers;
  - an offline run still works;
  - a dry run changes nothing.
- `test\deploy\cutover.tests.ps1` runs the cutover in a sandbox: dry run, apply, then rollback restores files byte-identical.

CI runs both PowerShell tests on Windows.
