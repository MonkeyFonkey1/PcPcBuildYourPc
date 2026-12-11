# Engineering conventions

## Names, types and modules

- Use English for code identifiers and technical documentation; the future interface targets Romanian users.
- Use PascalCase for React components, interfaces/types and classes; camelCase for functions/variables; descriptive file names aligned with the existing local convention.
- Correct legacy spelling or file-name inconsistencies only in an assigned refactor, with imports updated. Do not rename backend/frontend roots during routine cleanup.
- Prefer focused modules, explicit inputs/outputs and simple composition. Introduce interfaces at real boundaries such as external providers and optimizers, not around every function.
- Keep strict TypeScript checking. Avoid new any types; accept unknown at untrusted boundaries and validate/narrow it. Do not solve type errors by weakening compiler settings or broadly suppressing diagnostics.
- Keep persistence types in models/repositories, provider payloads in integrations and domain types free of infrastructure dependencies.
- Use the existing formatter/tooling once configured; do not reformat unrelated files as part of a feature.

## Data and validation

- Validate HTTP input and external-source responses with explicit schemas. Category-specific critical fields need appropriate types, units and ranges.
- Use server-computed totals, completeness checks and compatibility checks before accepting builds or replacements.
- Match products by reviewed exact identifiers; name similarity can propose a match but must not silently merge variants. RAM kit size, GPU edition, CPU packaging and regional part numbers matter.
- Keep missing, unknown, unavailable, stale and failed states separate. Never substitute a missing price with zero or preserve an old successful timestamp after a failed fetch.
- Use integer bani and explicit RON in new records. Define rounding at import boundaries. Keep shipping/OS/peripherals outside a parts total unless explicitly included and disclosed.
- Keep field sources, checked/reviewed dates and manual corrections. Failed imports must not overwrite good data with empty records. Protect corrections from later automated imports.
- Use one compatibility result contract. Never present unknown as verified compatibility. Reevaluate cached decisions when their relevant input/version changes.
- Keep performance scores explainable and sourced. A modeled utility score is not measured FPS or a hardware benchmark.

## Errors, configuration and access

- Services/domain raise or return typed application outcomes; the HTTP boundary maps them consistently. Define the final public error envelope when central error handling is implemented, preserving/migrating existing frontend contracts deliberately.
- Expected invalid input, not-found, unauthorized, conflict and upstream-unavailable conditions must not become undifferentiated internal errors.
- Send useful safe messages; keep stack traces, database details, provider credentials and session secrets out of responses and logs.
- Read configuration through config modules. Validate required settings at startup; optional AI configuration must not prevent core startup. Keep example values safe and omit real secrets.
- Set request limits, timeouts and bounded retries where appropriate. Respect rate limiting; do not implement CAPTCHA, authentication or anti-bot bypasses as the data strategy.
- Enforce authorization on mutations and owner checks on builds. CORS is not authentication.
- Keep domain functions independent of ambient time/randomness when they affect decisions: pass a clock/time or seeded RNG where needed. Do not introduce academic experiment machinery yet.

## Testing and verification

| Change | Appropriate evidence |
| --- | --- |
| Documentation only | Correct paths/links, accurate scope, consistency and diff review |
| Domain rule or selection | Focused valid/invalid/unknown cases, budgets and edge cases |
| Provider parser | Recorded sanitized fixtures, exact product/offer extraction, missing/ambiguous/blocked payload handling |
| Persistence or migration | Query/invariant checks, backup/recovery plan and representative legacy records |
| API workflow or ownership | Input validation, authorization and error-contract checks |
| Frontend workflow | Relevant build/lint plus user-flow verification |

Avoid real paid AI calls and retailer network dependencies in the normal test suite. Inject or mock external I/O; live source probes are explicit integration checks. Avoid copying implementation logic into tests, meaningless snapshots and tests for trivial reversible text/style changes.

Current commands, run within the corresponding package directory:

| Package | Command | Purpose |
| --- | --- | --- |
| Backend | npm test | Test suite (no OpenAI or paid-service access; MongoDB-backed persistence checks skip with an explanation when no database is reachable) |
| Backend | npm run build | TypeScript compilation |
| Backend | npm run verify | Tests and compilation together |
| Backend | npm run migrate:data-model | Data-model migration. Dry-run by default; `-- --write` applies after review and backup |
| Backend | npm run import:csv / import:evomag / import:icecat / import:review / refresh:offers | Catalogue import, review and refresh CLI (Chapter 5; see [its outcome](chapters/05-import-and-review.md)) |
| Frontend | npm test | API configuration regression tests using Node's built-in runner |
| Frontend | npm run build | Type checking and Vite production build |
| Frontend | npm run lint | ESLint |
| Frontend | npm run verify | Configuration tests, build and lint together |
| Root | npm run verify | Backend verify, then frontend verify; also run by [.github/workflows/verify.yml](../.github/workflows/verify.yml) on Node 26 without credentials |

The backend has no lint command today. The supported runtime is Node 26 LTS (see `.nvmrc` and the `engines` fields); Chapter 2 recorded the upgrade decisions and remaining deferred majors in [its outcome file](chapters/02-technical-foundation.md).

## Incremental delivery

Before work, inspect Git status, applicable instructions and the assigned chapter. Protect pre-existing changes and local data. After work, inspect the diff and run relevant checks once; repeat when changes or failures justify it.

For migrations, prepare backup and recovery steps before mutating data. For external integrations, use the smallest useful sample and record what was actually tested. Never claim that a successful prototype proves general coverage or ongoing access.

Every handoff states the scope completed, files changed, checks and results, unresolved issues and next permitted work. Record completed work and verification in the assigned chapter brief. Update the index and [project handoff](HANDOFF.md) when the checkpoint or next prompt changes. Do not automatically start the next chapter.
