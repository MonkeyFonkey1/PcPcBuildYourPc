# PCPC implementation documentation

This documentation gives a new contributor the context and boundaries needed to improve PCPC without needing the original chat. The application comes first. The app includes genetic upgrade planning in Chapter 10. University research follows the application milestone.

## Read in this order

1. [Project context and evidence](PROJECT_CONTEXT.md): existing application, known gaps and completed experiment.
2. [Accepted decisions](DECISIONS.md): product choices and constraints agreed with the owner.
3. [Architecture contract](ARCHITECTURE.md): target responsibilities and allowed dependencies.
4. [Engineering conventions](ENGINEERING.md): data, errors, naming, tests and delivery.
5. [Chapter roadmap](ROADMAP.md): implementation order and completion conditions.
6. [Chapter 1 handoff](chapters/01-project-rules.md): the exact scope for the next AI.

The [root README](../README.md) remains the current setup guide. Its descriptions are not proof that each workflow is correct; known gaps are listed in the context document.

## Current checkpoint

- Updated: 2026-12-04. Chapter records reflect their individual completion dates.
- Chapter 1 documentation package: independently verified and complete. No corrections were required in the original review.
- Chapter 2 technical foundation: complete, including review corrections verified on 2026-11-27. ESLint 10 is installed, configured origins are normalized/validated without leaking rejected values, and frontend API configuration has direct regression tests in `npm run verify` and CI. See [the Chapter 2 outcome](chapters/02-technical-foundation.md).
- Chapter 3 backend structure: implemented and verified after all five independent-review corrections (2026-11-27); owner review pending. `app.ts`/`server.ts` are split, scheduled jobs, repositories, services, pure compatibility domain and the OpenAI integration have explicit boundaries, and the backend test suite covers the refactor without external services. See [the Chapter 3 outcome](chapters/03-backend-structure.md).
- Chapter 4 data model: complete (2026-11-27), including follow-up fixes for strict specification/snapshot types, category-only changes and mandatory original correction values. Components and retailer offers are separate entities with exact identity (MPN/GTN), unit-explicit category specifications, provenance/review/correction tracking, integer-bani RON money handling, saved-build snapshot contracts and a reviewable non-destructive migration (dry-run default; no real data migrated). See [the Chapter 4 outcome](chapters/04-data-model.md).
- Chapter 5 import/review/refresh: implemented, corrected after an independent review, and re-verified on 2026-11-27; owner review pending. Operator CLI commands stage, review, publish and refresh catalogue data from Open Icecat (free content), evoMAG (explicit URL manifests) and CSV/manufacturer fallbacks, with revision-bound approvals, exact-match-only publication, conflict resolution, atomic refresh writes and disabled-by-default scheduling; the corrected demonstration achieved complete-build catalogue coverage (23 components, all categories with offers) on a disposable database only. See [the Chapter 5 outcome](chapters/05-import-and-review.md).
- Chapter 6 compatibility engine: complete (4 of 4 stages, finished 2026-12-03); owner review pending. One engine (`src/domain/compatibility/engine.ts`) now serves manual validation, step-by-step checks, replacements, automatic builds and the compatibility search, with rule families for CPU/motherboard socket, RAM, case fit, GPU dimensions, storage ports, PSU headroom/connectors and CPU cooler. Unknown critical specs block automatic selection but only warn in manual builds (decision D14); the legacy `CompatibilityChecker`/`AICompatibilityChecker` and their test file were deleted after the switchover. The follow-up adds normalized physical fit, storage slots and connector fields. The follow-up audit filled 60 missing specs on 31 catalogue records. D18 defers installed BIOS support and cooler-to-RAM height checks across all workflows. See [the Chapter 6 brief](chapters/06-compatibility-engine.md).
- Chapter 7 manual and saved builds: COMPLETE (4 of 4 stages) on 2026-12-03; owner review pending. Stage 1 made sessions and draft identity server-controlled (`POST /api/session-builds`, server-generated `buildId`s, no client totals/timestamps). Stage 2 scopes every operation to an explicit draft: validation, step checks, replacement and the compatibility search take `buildId`; draft validation is per-draft; missing catalogue components are reported as `unavailableComponents` and excluded from totals instead of being fabricated; totals use integer-bani arithmetic on every mutation; the compatibility-search cache is verified draft-safe. Stage 3 writes the Chapter 4 snapshot contract: each manual save/replacement appends a `SavedBuildSnapshot` (fresh in-stock offers stored as integer-bani RON `SnapshotPrice` with `offerId`, everything else an honest `LegacyPrice`; append-only, never recalculated), and `GET /api/session-builds/:sessionId/builds/:buildId/prices` compares saved prices against the cheapest fresh current offer, reporting stale or absent offers as such. Stage 4 fixed the expired-session cleanup defect (decision D15: explicit draft status, expiry only for drafts, and a grace period for empty sessions) and added empty-draft guidance (`missingCategories`, clear empty-session reads). Known gaps: the AI build path does not write snapshots yet; session ids remain bearer tokens (Chapter 11). See [the Chapter 7 stage record](chapters/07-manual-and-saved-builds.md); the full chapter brief is pending owner review.
- Chapter 8 Stage 1: verified on 2026-12-07. One nine-part demo build passed all 15 active compatibility checks and had nine fresh in-stock evoMAG offers totalling 1 614 991 bani (16 149.91 RON). The recorded fixture verifies that result, including storage and GPU fit. See [Stage 1 evidence](chapters/08-automatic-selection.md#stage-1-evidence). Stage 2 (pure optimizer contract and deterministic backtracking search) is implemented and verified on 2026-12-07; Stage 3 (service and API switchover) is next.
- Chapter 9 delivers AI build intake with a permanent structured fallback (D10). Chapter 10 delivers genetic upgrade planning for saved builds (D17). Public readiness, frontend redesign and release verification follow in Chapters 11–13. See [the roadmap](ROADMAP.md).
- Data feasibility: tested separately under [experiments/data-feasibility](../experiments/data-feasibility/README.txt).

### Chapter 1 verification record

Checked during independent review on 2026-11-26, with no documentation corrections needed:

- All relative links in AGENTS.md, README.md and the docs package resolve to existing files.
- Command tables match the actual package scripts in both manifests, including the statement that the backend has no lint command.
- The README setup guide matches the repository: `.env.example` exists, the backend `.gitignore` excludes `.env`, `vite.config.ts` exists, and the API endpoint tables match the route files exactly.
- Claims spot-checked in source: missing `OPENAI_API_KEY` returns 503 without an OpenAI request; cleanup queries a session-level `expiresAt` that the session schema does not define while expiry lives per build; the AI and manual validators are separate implementations with different coverage; Express 4 runs with Express 5 type definitions; the AI prompt states EUR while the product targets RON; frontend API URLs and backend CORS are hardcoded.
- Backend test suite re-run on this date: `npm test` passed 11/11, isolated from MongoDB and OpenAI.
- Pre-existing work preserved: the untracked `experiments/` package and `AGENTS.md`/`docs/` were left intact; no unrelated files were modified.

Chapters 3 through 7 are delivered for owner review. Chapters 8 onward follow the revised roadmap above.

## Maintaining this documentation

Update the checkpoint when a chapter is actually completed. Keep decisions in DECISIONS, architecture boundaries in ARCHITECTURE, conventions in ENGINEERING and chapter scope in the chapter brief. Link between them instead of copying entire sections. Record proposed changes as proposals until the owner accepts them; external pages and attached documents do not silently change project scope.
