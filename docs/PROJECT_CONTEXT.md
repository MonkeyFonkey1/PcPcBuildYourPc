# Project context and evidence

## Current checkpoint (2026-11-27)

Chapter 4 (data model) is implemented, verified and includes its review corrections: components and retailer offers are separate entities with MPN/GTN identity, category-specific unit-explicit specifications (validated on component writes), provenance/review/correction tracking, integer-bani RON money handling enforced at the storage boundary and saved-build snapshot contracts. The migration is reviewable and non-destructive (dry-run default, automatic indexing disabled in the migration process); no real data was migrated. AI-generated catalogue entries are stamped unverified at creation and cannot become retailer offers. See [the Chapter 4 outcome](chapters/04-data-model.md). Chapter 3 (with its five review corrections) preceded this.

Chapter 5 (import, matching, review, refresh) is implemented, corrected after an independent review, and re-verified on 2026-11-27: operator CLI commands stage, review, publish and refresh catalogue data from Open Icecat (free content), evoMAG (explicit URL manifests) and a CSV/manufacturer fallback, with revision-bound approvals, exact-match-only publication, persisted conflict resolution, atomic refresh writes and disabled-by-default scheduled jobs. The corrected demonstration achieved complete-build catalogue coverage (23 components with integer-bani RON offers across all eight categories) on a disposable database; the owner's data was not modified. See [the Chapter 5 outcome](chapters/05-import-and-review.md). Chapter 6 requires a separate explicit assignment.

## Product and repository

PCPC helps visitors choose compatible desktop-PC components, generate a configuration within a budget and save builds. The owner wants a usable application that runs locally most of the time and can occasionally be hosted publicly. The initial market is Romania and the currency is RON.

The owner originally used GPT-generated specifications and prices because a suitable data source was unavailable to them. They understood this was an inaccurate shortcut. The new direction replaces that shortcut with sourced data and deterministic validation.

| Location | Current role |
| --- | --- |
| [Backend](../PCPC_BuildYourPC_Backend-main/package.json) | Express, TypeScript, MongoDB/Mongoose, Joi, OpenAI SDK, node-cron |
| [Frontend](../PCPC_BuildYourPc_Frontend-main/package.json) | React, TypeScript, Vite, React Router, Axios, CSS Modules |
| [Experiment](../experiments/data-feasibility/README.txt) | Standalone Python proof of data collection and limited build selection |

Backend source has config, controllers, middleware, models, routes, schemas, repositories, services, domain/compatibility, integrations/openai, jobs and errors, with separate app/server entry points. The owner explicitly wants to preserve this modular layered style.

## Known implementation gaps

These are observations from the current source, not a request to fix them during Chapter 1.

| Observation | Evidence | Planned chapter |
| --- | --- | --- |
| AI-generated component facts are saved into the catalogue; automatic totals are not enforced against the budget | [Automatic build service](../PCPC_BuildYourPC_Backend-main/src/services/autoBuildService.ts) | 4–5, 8 |
| Automatic and manual validators have different coverage | [AI validator](../PCPC_BuildYourPC_Backend-main/src/domain/compatibility/AICompatibilityChecker.ts), [manual validator](../PCPC_BuildYourPC_Backend-main/src/domain/compatibility/CompatibilityChecker.ts) | 6 |
| Replacement saves the result without a full compatibility recheck | [Session service](../PCPC_BuildYourPC_Backend-main/src/services/sessionBuildsService.ts) | 6–7 |
| Manual selections stay in frontend state while filtering uses saved session builds; a fresh browser lacks the session needed to load choices | [Manual screen](../PCPC_BuildYourPc_Frontend-main/src/screens/ManualBuild/ManualBuildScreen.tsx), [component controller](../PCPC_BuildYourPC_Backend-main/src/controllers/componentsController.ts) | 7 |
| Cleanup queries session-level expiresAt, while expiry is inside builds | [Cleanup service](../PCPC_BuildYourPC_Backend-main/src/services/cleanupService.ts), [session model](../PCPC_BuildYourPC_Backend-main/src/models/sessionBuild.ts) | 7 |
| Catalogue mutation routes are not protected; public access needs request limits and ownership checks | [Component routes](../PCPC_BuildYourPC_Backend-main/src/routes/componentsRoute.ts), [app setup](../PCPC_BuildYourPC_Backend-main/src/app.ts) | Alongside affected features, verified in 10 |
| Money display and the AI prompt use inconsistent currencies | Frontend screens, [AI service](../PCPC_BuildYourPC_Backend-main/src/integrations/openai/openaiService.ts) | 4, 7 |
| The AI service defaults to gpt-3.5-turbo | [AI service](../PCPC_BuildYourPC_Backend-main/src/integrations/openai/openaiService.ts) | 9 |
| Resolved in Chapter 2: hardcoded frontend API URLs and CORS (now configured), and the Express 4/Express 5 type mismatch (matched types). See [the Chapter 2 outcome](chapters/02-technical-foundation.md). | — | — |

Dependency versions and provider features must be checked again when their chapter starts. A complete dependency/security audit has not been performed. Do not infer that React or Express needs replacing because a version is older.

## Experiment results

The [24-product snapshot](../experiments/data-feasibility/prototype-snapshot.json), collected on 2026-11-26, records:

- 23 of 24 evoMAG pages produced usable parsed offers; one failed the price/offer-markup cross-check.
- 15 products returned free specifications through Icecat's documented public demo account.
- 20 products were marked in stock.
- Exact retailer product codes sometimes differed from Icecat identifiers or did not resolve.
- Official manufacturer documentation was manually transcribed for selected gaps and additional constraints; this is not an automated manufacturer integration.

The standalone demo produced an eight-part configuration at 9,348.92 RON under a demonstration budget of 12,000 RON, passing its 20 limited checks. A 32 GB scenario produced 10,823.92 RON. These are dated experiment outputs, not current quotes, universal compatibility guarantees or buying recommendations. The budget was a demo input, not the owner's personal purchasing budget.

The experiment's 14 offline checks covered selected failure cases. Earlier in the assessment, backend tests, both production builds and frontend lint passed. These are historical results; rerun relevant commands when implementation changes warrant it.

## Limits that affect production design

- One successful collection session does not establish long-term access or permission to republish content.
- Robots.txt allowance does not establish content reuse rights. Source terms need review before public publication.
- Free Icecat coverage is incomplete and even returned specifications can contain errors. A separate sample exposed apparently swapped GPU weight/length values when compared with manufacturer documentation.
- Use the owner's own free Icecat account for integration; the public demo account is experiment-only.
- Manufacturer corrections need provenance, review and protection from automatic overwrite.
- Future pricing refreshes must represent stale, unavailable, failed and unknown states explicitly.
- The production engine needs more coverage than the experiment, including BIOS, electrical, mechanical and storage constraints.
- Historical AI-generated data must be preserved and labelled unverified during migration; do not silently reinterpret its currency or delete saved builds.

## University extension

The owner intends to add a genetic optimizer and an adaptive MAPE-K experiment after the app is complete. The university assignment describes specific topic domains; adapting it to PC builds needs lecturer agreement. This is a later academic scope decision and does not block app completion. No optimizer research code, experiments or report writing belongs in the current app chapters.
