# Chapter 7 — Manual builds and saved builds

Goal (roadmap): independent sessions/drafts, filtering against actual
selections, server totals, edits, price snapshots and expiration, so a fresh
visitor can create, edit and save a build without AI.

Note: the full chapter brief is pending owner review. This file currently
records only implemented stage outcomes and their behavioral changes; it does
not yet contain the agreed scope for stages 2–4 beyond the roadmap line
above.

## Status: Chapter 7 complete (4 of 4) — owner review pending

### Follow-up audit corrections

Autosaves explicitly mark new builds as drafts and renew their expiry. Save
Build marks the draft saved. Cleanup retains saved and unclassified legacy
builds regardless of snapshots. Sessions created less than 24 hours ago and
older sessions without a recorded creation date are preserved. Cleanup
increments the session version when it removes drafts so a concurrent stale
edit cannot overwrite the result. The manual wizard can retry a save after a
404 by starting a new session and carrying over the in-progress selection.

On 2026-12-04, all three cleanup tests passed against disposable MongoDB.
Cleanup removed expired drafts and preserved saved builds, including older
builds without snapshots or an explicit status. The configured database had
23 valid snapshot revisions across seven builds. Five sessions with builds
accepted reversible edits on the restored copy with all build contents
preserved. The snapshot audit required no data repairs.

### Stage 4 (expiration, cleanup, edge cases, 2026-12-03)

- Expiry model (decision D15): expiry is PER BUILD — each build carries its
  own server-set `expiresAt` (24 h at save). Only UNSAVED drafts expire: a
  build holding at least one `SavedBuildSnapshot` is a saved build the user
  deliberately persisted (with its save-time prices), so the hourly cleanup
  never deletes it. Rationale: no retention policy exists yet for the saved
  build library, so cleanup must not destroy data beyond drafts. A session is
  only a container of builds: once cleanup removes the last build, the empty
  session document is deleted too (a fresh visitor can always create a new
  one for free, and the upsert path recreates a session on the next save if a
  race removes one in use).
- `deleteExpiredSessions` (the documented Chapter 3 defect: it queried a
  session-level `expiresAt` the schema never defined, so it never matched
  anything) now pulls expired snapshot-less builds with `$pull` and deletes
  sessions left with zero builds, returning
  `{ sessionsDeleted, sessionsWithExpiredBuilds }`; `cleanupService` logs
  both numbers.
- Empty sessions/drafts: reads on a session with zero builds return clear
  non-error responses (`GET .../builds` → `[]`; the validation overview →
  `{ builds: [] }`). Empty and partial drafts get explicit guidance instead
  of generic errors: draft validation, the session overview, step validation,
  save and replacement responses now carry `missingCategories` (canonical
  categories with no component yet) and saving an empty draft returns a
  `Draft has no components yet. Start by selecting from: ...` warning.
- End-to-end regression test added (create session → step-validate a draft →
  validate → save with snapshot → replace with new totals and an appended
  snapshot → saved-vs-current prices), plus live cleanup tests in
  `tests/sessionCleanup.test.ts` against a disposable database (they skip
  with an explanation when no MongoDB is reachable, like the Chapter 5
  persistence tests).
- Verification (stage 4): `npm test` in `PCPC_BuildYourPC_Backend-main`:
  **312 tests, 312 passed, 0 failures, 0 skipped** — rerun with a disposable
  Docker MongoDB on 127.0.0.1:27017 so all 7 Chapter 5 importPersistence and
  3 session-cleanup live checks executed (an earlier run without MongoDB
  reported 302 passed / 10 skipped). Backend `tsc --noEmit` and
  `npm run build` clean. Frontend builds (0 lint errors; 2 non-blocking
  `react-hooks/set-state-in-effect` warnings — one pre-existing in
  `ManualBuildScreen`, one from the stage 3 price fetch in
  `SessionBuildDetailsScreen` — left for Chapter 12).

### Stage 3 review corrections

- A changed build appends a price revision even when it has no priced parts.
  The empty revision has a null total. Version-checked writes return a
  conflict if a concurrent edit wins, preserving its history.
- Pricing and the comparison use fresh, in-stock offers. A seller-supplied
  price attached to an unavailable offer cannot win the comparison.
  Rejected offer identifiers are absent from legacy price entries.
- Snapshot validation checks ObjectId format, RON offer provenance and the
  sum of saved line items. The details view shows the saved subtotal and
  currency independently of the current in-stock price, retailer and check time.
- Existing malformed history was left as stored. Strict validation may reject
  updates to those histories until their data is repaired.

### Stage 1–2 review corrections

- The manual builder browses the first category before a draft exists. After
  the first selection creates a draft, all categories use its draft-scoped
  search, including motherboards.
- Public saves require an existing session. Draft edits check the target in
  the repository mutation and preserve creation time, expiry and metadata.
  The validation endpoint reads the session ID from the route. Public saves
  reject client totals and timestamps.
- Missing catalogue entries remain unpriced references and produce warnings.
  Replacement resolves the remaining parts, so a removed missing part is
  absent from the returned unavailable list.
- If no offer was selected, pricing uses the cheapest fresh in-stock offer
  when available. RON values are summed in bani. When a draft has RON prices
  and legacy prices, the total is the RON subtotal and the save reports which
  legacy amounts were excluded. All-legacy totals retain unknown currency.

### Original Stage 3 implementation

Implemented on 2026-12-03. The Chapter 4 snapshot storage contract
(`src/domain/catalog/buildSnapshot.ts`) is now written and used:

- Snapshot on save: every manual save or component replacement appends a
  `SavedBuildSnapshot` to the draft's `snapshots` (validated by the model
  against `savedBuildSnapshotsSchema`, so malformed shapes are rejected, not
  persisted). Per component it stores `componentId`, `type`, `brand`,
  `modelName`, `mpn` and the price actually used for the total: a
  `SnapshotPrice` (integer bani RON) plus `offerId` when the client
  referenced a retailer offer that the server verified (offer exists, belongs
  to that exact component, has a price, and is fresh per the Chapter 5
  `evaluateOfferFreshness` rules with the configured `offerFreshnessHours`);
  an honest `LegacyPrice` (`currency: 'unknown'`) otherwise. Legacy amounts
  are never relabelled as RON. Unavailable components and unparseable prices
  are excluded from snapshots (they have no verifiable identity/price);
  `partsTotal` is a `SnapshotPrice` only when every snapshot component is
  RON-sourced, otherwise a `LegacyPrice` of the display total, and `null` for
  an empty snapshot. Shipping/assembly/OS stay outside.
- Append, never overwrite: re-saving the exact same priced draft (same
  component ids, offers, names and prices) appends nothing; any change
  appends a new snapshot with a new `savedAt`. Historical snapshots and
  totals are never recalculated or overwritten.
- Read path: `GET /api/session-builds/:sessionId/builds/:buildId/prices`
  returns `{ buildId, snapshot }` where `snapshot` is `null` for builds saved
  before this stage (an honest empty answer, not a 404) and otherwise holds
  `partsTotal`, `savedAt` and per component the `savedPrice` alongside
  `current`: the cheapest FRESH offer (`status: 'current'` with price,
  retailer, availability, `checkedAt`), or `status: 'stale'` with the last
  known check time when offers exist but none is fresh, or
  `status: 'unavailable'` when no offers exist. Current prices are never
  substituted into saved totals.
- Client input: the save schema now accepts an optional `offerId` per
  component; the server verifies it before use (an unverified, stale or
  foreign offer silently degrades that component to a `LegacyPrice`).
- Frontend wiring (functional only, no visual redesign):
  `SessionBuildDetailsScreen` fetches the price comparison and renders saved
  vs current price, retailer and check time, with graceful handling of
  `snapshot: null`, stale and unavailable states.
- Known gap: the AI build path (`autoBuildService`) saves builds directly
  through the repository and does not write snapshots yet; snapshots cover
  the manual save and replacement flows assigned to this stage.

Verification (stage 3): `npm test` in `PCPC_BuildYourPC_Backend-main` passed
292 tests with 0 failures (299 total, 7 MongoDB-dependent skips with no
database). Backend `tsc --noEmit` and `npm run build` are clean; the
frontend builds and lints (0 errors, 1 pre-existing warning).

## Stage 2 (draft-scoped validation & server totals, 2026-12-03)

API shape (owner decision delegated to this
stage, documented here): every draft-scoped operation addresses the draft
explicitly by `buildId` from the client —

- `POST /:sessionId/builds` body `buildId?` (edit reference); the response
  now carries the draft's `buildId`, `warnings` and `unavailableComponents`.
- `POST /:sessionId/builds/step/validate` body now requires `buildId`.
- `POST /:sessionId/builds/validate`: with a `buildId` it validates that one
  draft (`{ issues, warnings, unavailableComponents }`, 400 on issues);
  without one it is an honest per-draft overview — 200
  `{ builds: [{ buildId, issues, warnings, unavailableComponents }] }` — and
  never merges verdicts.
- `GET /api/components/search` and
  `GET /api/components/compatible-motherboards` require `buildId` as a query
  parameter; results are filtered against the requested draft's actual
  selections.

Defects fixed:

- Step-by-step validation, the compatibility search and the motherboard
  endpoint no longer operate on `session.builds.at(-1)`; they require and use
  the requested draft.
- `validateSessionBuild` validates ONE draft; the session-level overview
  (`summarizeSessionBuilds`) returns per-draft verdicts instead of the old
  merged `aggregateCheckResults` across all drafts that could make two
  independent drafts fail each other.
- `resolveComponents` no longer fabricates catalogue entries. Model names
  missing from the catalogue are reported as `unavailableComponents` and as
  warnings; the reference is stored as submitted (specs stay empty, so
  compatibility keeps reporting unknowns per the blocking policy), but its
  price never contributes to the total.
- Totals are computed through the money model on every mutation (save,
  draft edit, replacement): prices are converted with `roundToBani` (the
  single sanctioned rounding rule), summed with `sumBani` (safe-integer
  guarded, no float accumulation — 0.1 + 0.2 totals 0.3 exactly), and stored
  as the legacy display amount via `formatBani`. Unavailable components and
  unparseable prices are excluded with an explicit warning. Prices that are
  legacy amounts stay honest: they are summed as stored, never relabelled
  as RON. Historical stored totals of other drafts are never recalculated.
- Cache correctness: `buildCompatibilityCacheKey` already covers the full
  draft component state (`engineVersion: 2`, added by the Chapter 6 review),
  so draft-scoped searches cannot return another draft's cached results —
  now that the draft is selected by `buildId` instead of `builds.at(-1)`.
  Verified by a test asserting two drafts with different motherboards
  produce different cache keys. Catalogue mutations keep invalidating both
  cache types; draft changes need no invalidation because results depend
  only on the draft's components and the catalogue.

Frontend wiring (functional only, no visual redesign):

- `ManualBuildScreen` creates/edits a server-side draft on every selection
  (`persistDraft`) and keeps its `buildId`; compatibility searches pass
  `buildId`; CPU/RAM steps now use the engine-filtered draft-scoped search
  instead of the unfiltered endpoint; the save sends the draft `buildId` and
  surfaces save warnings (including unavailable components) to the user.
- `AutoBuildScreen` passes the generated build's `buildId` to its search and
  motherboard endpoints.

Verification (stage 2): `npm test` in `PCPC_BuildYourPC_Backend-main` passed
285 tests with 0 failures (292 total, 7 MongoDB-dependent skips with no
database). Backend `tsc --noEmit` and `npm run build` are clean; the
frontend builds and lints (0 errors, 1 pre-existing warning).

## Stage 1 (session & draft identity, 2026-12-03)

Implemented on 2026-12-03:

- Server-side session creation: `POST /api/session-builds` (no body needed)
  creates an empty session through the existing repository upsert path
  (`sessionBuildRepository.upsertAndSaveBuilds` with an empty mutation) and
  returns the server-generated `sessionId`. New service function
  `sessionBuildsService.createSession()`. A fresh visitor can start a manual
  build without supplying anything.
- Server-owned draft identity: `createOrUpdateBuild` always generates the
  `buildId` (uuid) for new drafts. A client-supplied `buildId` is only an
  edit reference: if the session does not exist → `Session not found`, if the
  buildId is not in that session → `Build not found` (checked before any
  write, so no session is created as a side effect). Silently inventing draft
  ids is no longer possible.
- No client authority over totals/timestamps: `SaveBuildInput` no longer
  accepts `totalPrice`, `createdAt` or `expiresAt`; the Joi schema
  (`sesionBuildSchema.ts`, historical filename kept) validates only
  `buildId?`, `components`, `aiGenerated`. The server sets `createdAt` and
  `expiresAt` (24-hour TTL, previously 24h default but client-overridable) and
  computes `totalPrice` from the resolved components
  (`resolveComponents`: catalogue records via `findByExactModelNames`,
  falling back to the submitted reference with empty specs for
  catalogue misses — the Chapter 6 review behavior, so unknown specs become
  compatibility warnings rather than rejections).
- Save-time validation preserved per the Chapter 6 review corrections:
  `createOrUpdateBuild` runs `acceptManualBuild` on the resolved components
  before persisting — incompatible results fail with
  `CompatibilityIssuesError` (400, structured report payload), unknowns are
  returned as `warnings` on the session record and never fail the save. The
  AI path (`autoBuildService`) is untouched: it already generated ids, totals
  and timestamps server-side and calls the repository directly, so it keeps
  working unchanged with its own compatibility gate.
- Frontend (`ManualBuildScreen.tsx`): the screen no longer invents a
  `sessionId` locally — it requests a server session and stores the returned
  id; the save call sends only `components` + `aiGenerated: false`. No visual
  changes (Chapter 12 owns design).

Behavioral changes for callers:

- Saving without a buildId now returns the draft's server-generated `buildId`
  inside the session record (the manual screen currently ignores it).
- Legacy client fields (`totalPrice`, `createdAt`, `expiresAt`) are ignored,
  not honored.
- Editing an unknown buildId now returns 404 instead of creating a new draft.
- Existing draft ids (e.g. `manual_…`, `build_…` from before this change)
  remain valid edit references; the schema accepts any non-empty string.

Verification (stage 1): `npm test` in `PCPC_BuildYourPC_Backend-main` passed
279 tests with 0 failures; the 7 MongoDB-dependent importPersistence tests
skip when no MongoDB is running. `npm run build` (tsc) is clean in both
packages; the frontend build and lint pass (0 errors, 1 pre-existing
`react-hooks/set-state-in-effect` warning).

Known preserved defects / later-stage work:

- `deleteExpiredSessions` still queries a session-level `expiresAt` that the
  schema does not define (the repository comment marks the fix as Chapter 7
  work) — not addressed in stage 1.
- Session ids remain bearer tokens in localStorage without ownership
  protections (Chapter 11 scope).
