# Local CI/CD

Clearlist is a private repo, and GitHub bills every Actions minute on private repos. So the gates run on this PC instead, and GitHub only stores the code. Turn Actions off in the repo settings (Settings → Actions → General → Disable actions). The workflow files stay in `.github/` so the gates are documented and can be turned back on.

## The gates

| When | Command | What runs |
|---|---|---|
| Every `git push` (pre-push hook) | `node scripts/ci/local.mjs` | Syntax, no runtime dependencies, no forbidden automation techniques (`scripts/ci/forbidden.mjs`: stealth, CAPTCHA-solving or patched-browser packages, headless mode, a remote debugging port, evasion flags), secrets scan (files and history), tests with the coverage floor (lines 90, branches 70), sandboxed updater and cutover tests |
| Before a merge or a release | `node scripts/ci/local.mjs --full` | The above, plus the visual gate (every page × light/dark × desktop/phone, strict checks and a screenshot comparison) and the planted-defect check |
| PR title | `node scripts/ci/local.mjs --title "feat: …"` | Adds the Conventional Commit check |

Turn the hook on once per clone with `git config core.hooksPath .githooks`. To skip it for one push, use `git push --no-verify`.

A full pass on a clean tree is recorded for that commit in `.ci/passed`, which git ignores.

Locally the quick gates take about 40 seconds and the visual gate about 30. On GitHub the visual gate took about 25 minutes.

## Screenshots

This PC compares against `test/visual/baselines/win32/`. The Linux baselines were made for the old GitHub runner and are no longer updated. After a deliberate change to how a page looks:

1. Run `node scripts/ci/local.mjs --approve-screenshots`.
2. Look at the changed images in `git diff --stat` and open them.
3. Commit them with the change.

## Releasing

1. Bump `"version"` in `package.json` and `package-lock.json` in the feature PR.
2. Merge the PR into `main`, pull, and run `node scripts/ci/local.mjs --full` on `main`.
3. Run `node scripts/ci/release.mjs --install`.

The release script refuses to run unless `main` is clean, matches `origin/main`, and passed a full local run at that exact commit. It also refuses a version that already exists.

When it runs, it creates the tag and a GitHub Release through the API, which costs no Actions minutes. With `--install`, it then runs `scripts/update.ps1`. That script smoke-tests the release against a copy of your data, switches to it, and restarts the page on :4318.
