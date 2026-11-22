# Clearlist working instructions

Read `docs/HANDOFF.md` when present at the start of substantive work. It contains
the project snapshot, personal context, current design direction, and next steps.
That file is intentionally local and excluded through `.git/info/exclude`. If it
is absent in a new clone, use the tracked docs and authorized local profile data;
do not invent the missing personal context. Check the checkout and live state
before treating a dated snapshot as current.

## Models and working style

- Use GPT-6.2 Sol for routine implementation, searches, documentation, mechanical
  edits, and running checks. Prefer at least High reasoning.
- Use GPT-6.2 Astra for harder design, architecture, scoring, complex debugging,
  security-sensitive work, and data migrations. Prefer Ultra reasoning; use Max
  or Extra High if Ultra is unavailable.
- Prefer Ultrafast service for both models. This is independent of reasoning effort.
  The project config saves `service_tier = "ultrafast"`; do not claim the current
  turn changed model or speed unless the runtime confirms it.
- Delegate independent work when useful. The project agents are `sol_worker`
  and `astra_expert`. If a client exposes only explicit model/effort arguments,
  select the corresponding model and effort directly.
- Route difficult work to Astra before implementation decisions. Use Sol for
  execution once the approach is clear. Do not silently replace an unavailable
  requested model; report the limitation.
- Continue authorized, reversible work without repeated confirmation. Ask about
  consequential unresolved product choices when needed. Keep updates concise.

## Project boundaries

- Main repo: `C:\Users\tyler\clearlist`, private GitHub repo
  `tylerbishop991/clearlist`. Reuse this checkout unless isolation is needed.
- Old repo: `C:\Users\tyler\resume-copilot`. Never push this repo or copy its
  history: it contains an exposed password. Read only the minimum needed for
  an explicitly requested integration or import. Keep imported applications local.
- `C:\Users\tyler\megabonk` is an unrelated game. Do not modify it for Clearlist.
- Keep `.env`, API keys, private profile/application data, local databases, and
  backups out of Git. Never print secret values. Keep backups capped and local,
  outside OneDrive. Preserve robots.txt compliance and crawler rate limits.

## Design and release boundaries

- The approved daily app is at `http://127.0.0.1:4318`.
- The user-supplied Jobs draft preview is at `http://127.0.0.1:4331/jobs`, on a
  data copy. Verify its process and database before changing or restarting it.
- The user approved the fictional walkthrough at port 4340. The corresponding
  real-data Jobs implementation is under review at port 4331. Keep the clean
  list, shared rich detail, compact filters and evidence-first hierarchy.
  Prioritize matched jobs and follow the current full-product roadmap.
- The walkthrough approval confirmed functionality, not the final visual
  direction. The user requested two Astra-led clickable design concepts at
  port 4342. Pause broader screen development until that comparison is reviewed.
- Do not revive the dark desk, chart/sorting rack, or prominent filtered-out
  panel unless the user changes direction.
- Carry the approved Jobs style to the other tabs after approval. Preserve the
  release boundary: a design draft is not authorization to promote it to 4318.

## Profile accuracy

Use the accurate background, search constraints, and excluded skills recorded in
the local handoff and authorized local profile data. Development dependencies
do not establish the user's professional experience. Never invent resume claims
or copy personal profile details into tracked documentation.

## Verification

### Independent design gate

For substantial UI/design work, rigorously apply `frontend-design` and
`make-interfaces-feel-better`, including actual high-quality product references.
The owner chose the [Awwwards UI design gallery](https://www.awwwards.com/websites/ui-design/)
as the visual quality bar for Clearlist. Use individual entries to inform the
composition and interactions that serve the job seeker's decision.
Before presenting a design as passing review, require a fresh independent agent
who did not author it to inspect the rendered desktop and phone experience.
Use Astra Ultra for this review. The reviewer must be empowered to deny the
design or require concrete revisions for visual hierarchy, typography, spacing,
interaction, responsiveness, and cross-page consistency. Re-review actual fixes.
Do not substitute automated tests, code inspection, a checklist, or the author's
opinion for this visual gate. Passing technical checks does not imply good
design. The independent reviewer passing it does not replace the user's final
design approval. Never automatically mark the user's design review as approved.

Use Node 24 or newer. Check `package.json` for current commands:

- `npm test` for relevant behavior changes.
- `npm run scan:secrets` before preparing code for Git; inspect findings safely.
- `npm run test:visual` for UI changes, following `docs/VISUAL-GATE.md`.

Run checks appropriate to the actual change. Read fresh results before claiming
success. Do not update visual baselines to conceal a regression. Maintain the
handoff when decisions, deployment status, or the next task changes.
