# Application chapter roadmap

The owner wants the app completed first, followed by the university project. Each chapter is assigned separately and delivered as small reviewable changes. Frontend functional wiring can change earlier; the visual redesign stays near the end.

| Chapter | Work | Completion condition |
| --- | --- | --- |
| 1. Project rules | Document context, decisions, architecture, conventions, roadmap and handoff | A new contributor can explain the boundaries and next task without the chat; documentation matches the repository |
| 2. Technical foundation | Pin supported Node, update dependencies safely, align Express types, remove unused packages, configure URLs/settings, add automated checks | Relevant builds/tests/lint pass; setup and checks are repeatable |
| 3. Backend structure | Extract orchestration, repositories and pure domain boundaries; separate app startup and jobs | Refactored workflows follow the architecture contract and retain intentional behaviour |
| 4. Data model | Components vs offers, identifiers, provenance, category specs, bani, indexes and legacy migration | Schemas represent real variants/offers; migration preserves builds and unverified legacy data safely |
| 5. Import and review | Free Icecat account, evoMAG adapter, staging, exact matching, reviewed manufacturer corrections, CSV fallback, refresh/failure handling | A maintainable sourced catalogue supports complete builds; updates preserve good data and expose gaps |
| 6. Compatibility | Consolidate rules and structured compatible/incompatible/unknown results | Manual, automatic and replacement paths share covered hardware rules and critical unknown handling |
| 7. Manual and saved builds | Independent sessions/drafts, filtering against actual selections, server totals, edits, price snapshots, expiration | A fresh visitor can create, edit and save a build without AI |
| 8. Automatic selection | [Four-stage brief](chapters/08-automatic-selection.md). Reviewed catalogue coverage, deterministic selector, structured requirements, ranking and alternatives. Retire the legacy OpenAI build workflow | Complete feasible candidates respect budget. A proven no-solution result and a search-limit result are explicit. Scoring uses evidence |
| 9. AI build intake | AI turns free-text requests (and clarifying follow-up questions) into optimizer requirements, explains results from optimizer-provided facts only; structured form is the permanent fallback; provider failures and official sign-in investigation | AI intake ships in the finished app but is optional at runtime: the app is fully usable without AI, and AI never authors specifications, prices or build choices (D10 amendment) |
| 10. Upgrade planning | [Four-prompt brief](chapters/10-upgrade-planning.md). "Plan my upgrade" uses a genetic solver behind the Chapter 8 optimizer contract to search combinations of changes to a saved build, given a budget, locked parts and priorities (D17) | The backend validates every plan. The budget covers parts to buy at fresh in-stock RON prices, and saved prices remain historical. The baseline comparison can be reproduced |
| 11. Public readiness | Verify admin/build access controls, request limits, safe errors, configuration, health/logs, backups, source publication conditions and deployment | Local and occasional public configurations are documented and verified |
| 12. Frontend redesign | Design direction, reusable UI, Romanian/RON presentation, filters, reasons, saved builds, responsive/accessibility/error states | All major flows are usable and visually consistent on mobile and desktop |
| 13. Verification and release | Full journeys, failed-source cases, migration rehearsal, production builds, setup/maintenance documentation | A usable first app release with clear limits and a reproducible deployment process |

## Cross-cutting expectations

Architecture, documentation, tests, access control and input validation are part of each affected chapter. Apply protections before exposing endpoints. Chapter 11 verifies readiness for public hosting. Keep intermediate states runnable and document temporary adapters.

Optional AI eligibility or source-access limitations must not indefinitely block the core product. Record the limitation and use the agreed non-AI/manual-import fallback where feasible. Public publication still requires the relevant conditions to be resolved.

## Planned extension to Automatic Build

The owner approved a follow-up for specialist workloads, price-tier comparisons and web research. Its scheduling is open. Chapter 10 retains its genetic upgrade planning scope. See [the planned recommendation and verification flow](chapters/09-ai-build-intake.md#planned-specialist-recommendations).

## After the app

Chapter 10 ships the genetic upgrade solver under D11 and D17 and records a reproducible baseline comparison. Formal university research follows the application milestone and a separate assignment. It covers the approved topic, MAPE-K adaptation, fixed experimental snapshots, controlled disturbances, expanded seeded comparisons and academic deliverables.
