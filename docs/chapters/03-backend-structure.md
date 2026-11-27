# Chapter 3 — Backend structure

Status: implemented and verified after independent-review corrections, 2026-11-27; owner review pending. Chapters 1–2 (including review corrections) preceded this; Chapter 4 was not started.

## Scope completed

The backend was refactored into the layered structure defined in [the architecture contract](../ARCHITECTURE.md): app construction separated from startup, scheduled jobs extracted, repositories owning all Mongoose access, orchestration moved out of controllers, compatibility rules moved into a pure domain module and the OpenAI integration isolated — all while preserving endpoints, payloads, status codes, messages, the hourly cleanup schedule and the existing technology stack.

## Resulting structure

```text
PCPC_BuildYourPC_Backend-main/src/
  config/        env.ts (validated settings), db.ts (connect/disconnect)
  routes/        endpoint wiring (unchanged paths)
  controllers/   componentsController, sessionBuildsController, autoBuildController
  schemas/       Joi validation
  models/        Mongoose schemas (unchanged)
  repositories/  componentRepository, sessionBuildRepository, cachedQueryRepository
  services/      componentsService, sessionBuildsService, autoBuildService, cleanupService
  domain/
    compatibility/  CompatibilityChecker, AICompatibilityChecker, componentAccessors,
                    componentRecord (plain types, no infrastructure imports)
  integrations/
    openai/        openaiClient (client factory), openaiService (prompts/parsing)
  jobs/          cleanupJobs (explicit register/stop, hourly schedule)
  errors/        applicationErrors (BadRequest/Validation/NotFound/ServiceUnavailable/
                 Application), httpMapping (error → HTTP response)
  app.ts         createApp(): Express construction only
  server.ts      startup, shutdown, signal handlers (executable entry point)
```

Dependency flow: route → controller → service → repository/integration/domain. Controllers import services only; services import repositories, the OpenAI integration and domain modules; repositories are the only layer importing Mongoose models; domain imports only sibling domain files (verified by source inspection).

## What moved where

| Before | After |
| --- | --- |
| `app.ts` connected MongoDB, started the listener, registered cron and signal handlers | `app.ts` exports `createApp()` with no side effects; `server.ts` owns connection order (config → `connectDB` → app → jobs → listen), shutdown (stop jobs → close HTTP → disconnect DB) and the SIGTERM/SIGINT handlers, installed only when run directly |
| Cron setup in `app.ts`, cleanup logic in `services/cleanupService.ts` mixed with model queries | `jobs/cleanupJobs.ts` registers/stops the `0 * * * *` task, catches handler failures (no unhandled rejections), exposes `areCleanupJobsRegistered()`; `cleanupService` orchestrates through repositories |
| Controllers querying `Component`, `SessionBuild`, `CachedQuery` directly | `repositories/componentRepository.ts` (structured-filter → Mongo-query mapping, `toObject()`/lean records), `sessionBuildRepository.ts` (keeps the read-modify-`save()` flow for mutations), `cachedQueryRepository.ts` (fresh-read/create/invalidate) |
| Controller orchestration (compatibility dispatch, cache use, session workflows) | `componentsService`, `sessionBuildsService`, `autoBuildService` — no Express `Request`/`Response`, no model imports |
| `utils/CompatibiltyChecker.ts` (typo), `utils/componentCompatibility.ts`, `utils/AICompatibilityChecker.ts` | `domain/compatibility/` with plain `ComponentRecord` types; disabled storage rules kept as comments with a Chapter 6 note; no re-export wrappers — all callers were updated in the same change, so none remain |
| `services/chatgptService.ts` (OpenAI client + prompts + parsing) | `integrations/openai/openaiClient.ts` (client factory, `OpenAIConfigurationError`) and `openaiService.ts` (unchanged models, prompts and parsing); `autoBuildService` coordinates it |
| Ad-hoc `res.status(...).json({ message, error })` per handler | `errors/applicationErrors.ts` + `errors/httpMapping.ts` `respondToServiceError()` |

`package.json` now targets the new entry point: `"main": "dist/server.js"`, `"start": "node dist/server.js"`, `"dev": "nodemon src/server.ts"`. The backend test script selects all `tests/*.test.ts` files via glob instead of a hardcoded list. A duplicate `"main": "index.js"` key left in the manifest from Chapter 2 was removed.

## Intentional behaviour change

500 responses no longer include the raw `error` object. Previously handlers sent `res.status(500).json({ message, error })`, which leaked stack/database internals to clients. `respondToServiceError` logs unexpected errors server-side and returns `{ message }` only. All validation/not-found/unavailable contracts (messages, status codes, payloads such as `{ missingComponents }` and `{ issues }`) are preserved and covered by tests.

## Preserved behaviours

- Route paths, methods, success status codes (including `201` on component creation), response shapes and the `503` AI-unavailable response when no key is configured.
- The compatibility-search cache key: `componentRepository.buildSearchQuery()` reproduces the pre-refactor Mongo query byte-identically, because `query_params` doubles as the stored cache key.
- Session mutations use detached plain drafts and replay changes onto the same loaded document before `save()`: appends remain `$push`, existing edits change only modified paths, full replacements stay at their array index, and deletion/reordering retains whole-array semantics. Existing Mongoose version/save behaviour is retained; this is not a new transaction or universal concurrency guarantee.
- The known expiration-model mismatch: `deleteExpiredSessions` still queries a session-level `expiresAt` the schema does not define, with a comment marking the fix as Chapter 7 work. Not fixed here.
- The differing coverage of `CompatibilityChecker` vs `AICompatibilityChecker`; consolidation remains Chapter 6 work.

## Temporary wrappers and remaining debt

- No temporary re-export wrappers were needed: every caller of the moved utilities was updated within this chapter.
- `ts-node` still runs tests and `npm run dev` (deprecated upstream but working); replacement remains deferred.
- The frontend `react-hooks/set-state-in-effect` warning is pre-existing and assigned to the manual-build chapter.
- Deferred manual-build session defects, confirmed by testing on 2026-11-27 and to be repaired in a later chapter on the owner's instruction: (1) the manual-build screen showed an empty list because nothing created a `sessionId` (fixed with a minimal client-side id creation during testing); (2) steps past RAM still fail because the compatibility endpoints read the in-progress build from the database while the manual flow only persists it on final save, and the screen keeps showing the previous step's stale list after a failed fetch. The real repair is saving the in-progress build after each selection.
- A single commented `as ComponentRecord` cast remains in `componentsService.getFullComponent` for build references that already carry full specs.

## Commands

| Command | Where | Description |
| --- | --- | --- |
| `npm test` | backend | 76 tests across 11 files (node:test, ts-node; no MongoDB, retailer or OpenAI access) |
| `npm run build` | backend | TypeScript compilation |
| `npm run verify` | backend | Tests and build |
| `npm run verify` | root | Backend verify, then frontend tests/build/lint |
| `npm start` | backend | Runs `dist/server.js` |

## Initial implementation verification (2026-11-27, before review corrections)

- `npm test` (backend): 59 tests, 23 suites, 0 failures. Includes new coverage: `createApp()` side-effect-free construction (double instantiation, `readyState === 0`, unchanged signal-listener counts) plus a live health-endpoint check on an ephemeral port; `startServer`/`shutdownServer` ordering and failure propagation with injected fakes; job registration idempotency, stop and caught-failure behaviour with an injected scheduler; component/session/auto-build service workflows with patched repository and integration modules; cache-hit (no re-query) and cache-store/invalidation behaviour; validation/not-found/unavailable responses with exact messages; the missing-OpenAI-key path exercising the real integration boundary without any external request; preserved compatibility results after domain extraction.
- `npm run build` (backend): clean compile.
- Root `npm run verify`: exit 0. One pre-existing lint warning (`react-hooks/set-state-in-effect`, 0 errors), unchanged from Chapter 2.
- Architecture checks by source inspection: controllers import no Mongoose models or OpenAI; services import no Express types and call no model methods; domain files import only sibling domain modules.
- Not performed: a full browser user-flow test and a real MongoDB round-trip; the refactor's behavioural preservation is covered by the mocked tests plus the unchanged models/routes, not by an end-to-end run. No database, live retailer or paid API was accessed.

## Not started

Chapters 4–12, including schema redesign, compatibility-engine consolidation (6), expiration fix (7), AI behaviour changes (9) and frontend work.


## Independent-review corrections (2026-11-27)

The owner authorized fixing all five review findings. They are implemented and verified with mocks/offline Mongoose fixtures; owner acceptance and live MongoDB end-to-end verification remain distinct.

1. **Startup readiness and rollback.** `startServer` now resolves only after the HTTP `listening` event, rejects bind errors such as `EADDRINUSE`, refuses duplicate startup, and attempts job/HTTP/database cleanup after failure (including partial scheduler registration and connection attempts). Startup and rollback errors remain available to application callers without hiding either failure. The executable logs a bounded generic startup message rather than raw driver errors that may expose connection details.
2. **Best-effort shutdown.** Stopping jobs, closing HTTP and disconnecting the database each get an attempt even when an earlier step fails. Cleanup errors are aggregated, repeated shutdowns share one operation, shutdown during startup waits for acquisition/rollback, and signal-triggered cleanup failure exits with code 1 instead of 0. Dependencies acquired during startup are retained for cleanup rather than silently using different defaults.
3. **Exact step-by-step lookup restored.** The step-by-step service uses `findByExactModelNames` with literal case-sensitive `$in` strings, including punctuation such as parentheses, plus signs, dots and brackets. The whole-session validator keeps its separate pre-existing case-insensitive regex behaviour; no new compatibility rules or Chapter 6 consolidation was introduced.
4. **Actual plain-record mutation boundary.** Both session mutation repositories pass detached `toObject()` records to services, never Mongoose arrays/subdocuments disguised by a type assertion. They apply the resulting changes back inside the repository and save the same versioned document. Regressions verify no document/array leakage, detachment, dates, identifiers, JSON shape, atomic append updates, field-level edits, indexed replacement and deletion. Existing whole-array deletion/reordering concurrency limitations are not claimed solved. Unnecessary service-side double assertions were removed from automatic-build append and component replacement.
5. **Replacement disappearance handled honestly.** The target build is checked again inside the mutation callback, before any save. If it vanished after the first lookup, a `NotFoundError('Build not found')` produces the established 404 contract. The service also checks its returned record instead of asserting a possibly absent build and returning false success.

### Final verification

- Focused lifecycle/repository/service suite: **31 passed, 0 failed**.
- Root `npm run verify`: **exit 0**; backend **76 tests / 26 suites / 0 failures**, backend production build PASS, frontend **6 tests / 0 failures**, frontend production build PASS, lint **0 errors / 1 pre-existing warning** (`react-hooks/set-state-in-effect` in ManualBuildScreen.tsx).
- New regressions use injected database/scheduler fakes, ephemeral local HTTP listeners and actual offline hydrated Mongoose documents with query/save mocks. No real MongoDB data, credentials, paid AI or retailer services were accessed.
- An initial new repository test had a TypeScript error because the model interface omits the implicit nested `_id`; the fixture now reads the id through the document accessor and retains the identifier-preservation assertion. The final complete verification above passed without weakened assertions.
- Source review: models, collection schemas, routes, package manifests/locks, frontend visuals and experiments were not changed by these corrections. Existing Chapter 2/uncommitted work and staged deletions were preserved; no staging, commit, push, install or deployment.

### Correction files and handoff

Production: `src/server.ts`, `src/repositories/componentRepository.ts`, `src/repositories/sessionBuildRepository.ts`, `src/services/sessionBuildsService.ts`, `src/services/autoBuildService.ts`. Tests: `tests/server.test.ts`, `tests/sessionBuildsService.test.ts`, new `tests/repositories.test.ts`. Documentation: this outcome, docs index/checkpoint, architecture, project context and root README structure.

Reviewed unchanged: AGENTS, engineering conventions, accepted decisions, roadmap and the Chapter 2 record. Known expiration mismatch, replacement compatibility revalidation, manual-session issues, legacy whole-session regex behaviour and optional-AI redesign remain in their assigned later chapters. No Chapter 4 work was started. The owner requested returning to AI Development Studio after this bounded correction; stop here for review rather than advancing PCPC chapters.
