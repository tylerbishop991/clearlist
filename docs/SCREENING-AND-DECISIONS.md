# Screening and durable decisions

The Jobs preview connects editable filters, dated source evidence and persistent
decisions. Source presence establishes that a listing was observed; it cannot
establish an employer's intent to hire. This implementation is a local preview,
not a promoted daily release.

## Matching inputs

`settings.search` optionally overrides `eligibleLocations`, ordered
`targetFamilies` and `dealBreakers`. A null or omitted field inherits the private
profile. An empty array is explicit. Existing reject-rule settings and
`matching.showAt` remain supported. The app and command-line matcher use the same
effective-profile resolver and a 90-day source candidate window.

Matching considers all candidate copies in a job group. It chooses the newest
detailed copy passing the personal hard filters, or the newest detailed copy to
explain why the entire group is hidden. The saved source ID and content revision
travel with the result. Readers keep that valid scored copy, or mark replacement
or edited content as needing a re-check. Source sightings and content-read times
are distinct. Re-scoring changes neither.

Each saved result includes a context containing the effective controls and a
digest of the matching profile facts. It contains no raw profile evidence.
Current settings and settings used for saved results remain distinct. Missing or
changed profile proof withholds positive claims until re-checking. A late older
matching run cannot replace newer results for the same day.

## Local HTTP contract

All writes retain the existing localhost Host/Origin, JSON content-type and body
size checks. These routes do not accept profile paths or file-system destinations.

| Route | Request and result |
| --- | --- |
| `POST /api/settings/preview` | Accepts `search`, `rejectRules`, and/or `showAt`. Returns `counts.current`, `counts.preview` (including recent counts), up to eight representative `added` and `removed` jobs, a `baseline` token and candidate time/count. It writes neither settings nor scores. |
| `POST /api/settings` | Accepts the same patch and optional `baseline`. A changed source/settings/profile snapshot returns 409 before writing. A successful save reports matching success separately; a failed re-check retains old results and persists a failure notice. |
| `POST /api/action` | Accepts a job `key`, `action`, optional reason/note, `requestId`, `expectedActionId`, `jobId` and `sourceRevision`. A changed displayed source or decision returns 409. A replay of the same request returns the original receipt and current decision; reusing its ID for a different payload returns 409. |
| `GET /history` | Paginates the latest recorded decision for each known job group, including groups no longer in the current result set. Detail links retain the history return path. |

Decision actions are `saved`, `not_for_me`, `applied`, `cleared` and `undo`.
`cleared` removes the current decision; `undo` restores the previous state using
the expected latest event ID. An explicit Apply records the user's action; opening
an employer URL does not. Application creation and the decision commit together.
Existing progressed applications are protected from destructive decision undo.
Owned closed listings can be managed from history, and recording an earlier
application uses `historical: true`. An unowned excluded or obsolete result cannot
bootstrap access through a fabricated Clear event.

## Source authority and compatibility

Schema versions 5 and 6 add ordered board attempts, content revisions, observed
body times, removal provenance, saved match context and decision receipts. A
validated complete inventory can establish absence. Partial, unknown, failed and
deferred attempts cannot. Stable source IDs retain their existing group identity
after a title change. Missing or materially changed detail cannot borrow an old
positive fit.

Greenhouse has the validated complete-feed contract. Other adapters report
partial or unknown coverage until individually validated. Legacy closure events
have an unknown basis. Older crawler writers are fenced from creating unverified
authoritative lifecycle changes; prior-release read compatibility is tested
separately from writer compatibility. Rollback planning must account for that
write fence.

## Review boundary

The recent view uses an inclusive, elapsed UTC 48-hour window before pagination.
All matches remains the default. A different default and promotion to the daily
release require their own review. Application stage editing, the focused Today
queue, owned profile editing and résumé integration remain later roadmap work.
