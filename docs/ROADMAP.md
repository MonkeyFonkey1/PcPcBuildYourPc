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
| 8. Automatic selection | Deterministic catalogue optimizer, requirements, budget enforcement, ranking and alternatives | Complete feasible candidates respect budget; no-solution is explicit; scoring is explainable |
| 9. Optional AI | Preference interpretation/explanations, validated output, provider failures, official sign-in investigation | AI enhances the app without becoming a requirement or source of unverified hardware facts |
| 10. Public readiness | Verify admin/build access controls, request limits, safe errors, configuration, health/logs, backups, source publication conditions and deployment | Local and occasional public configurations are documented and verified |
| 11. Frontend redesign | Design direction, reusable UI, Romanian/RON presentation, filters, reasons, saved builds, responsive/accessibility/error states | All major flows are usable and visually consistent on mobile and desktop |
| 12. Verification and release | Full journeys, failed-source cases, migration rehearsal, production builds, setup/maintenance documentation | A usable first app release with clear limits and a reproducible deployment process |

## Cross-cutting expectations

Architecture, documentation, tests, access control and input validation are part of each affected chapter. Chapter 10 is not permission to expose unsafe earlier endpoints. Avoid a single enormous refactor; keep intermediate states runnable and document temporary adapters.

Optional AI eligibility or source-access limitations must not indefinitely block the core product. Record the limitation and use the agreed non-AI/manual-import fallback where feasible. Public publication still requires the relevant conditions to be resolved.

## After the app

Only after the application milestone and a separate assignment: investigate the accepted university topic, implement a genetic optimizer against the existing optimizer contract, add MAPE-K adaptation, fixed data snapshots, controlled disturbances, comparison methods, seeded repeated experiments and academic deliverables. No academic runtime or optimization library is a prerequisite for Chapters 1–12.
