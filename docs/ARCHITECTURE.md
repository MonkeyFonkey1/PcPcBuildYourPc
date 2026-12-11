# Architecture contract

## Direction and transition

Retain the current frontend and backend as a modular monolith. The target extends the existing layered backend rather than reorganizing the repository into a new framework. This document is a target contract, not a claim that today's source already follows it.

Create directories only when real implementation needs them. Refactor one workflow at a time, retaining existing behaviour unless the assigned chapter explicitly fixes it. A file does not need a repository, interface, factory and abstract class merely to satisfy a pattern.

## Backend responsibilities

```text
src/
  config/                    Validated configuration and database setup
  routes/                    Endpoint and middleware wiring
  controllers/               HTTP translation
  middleware/                Input validation and request/access policies
  schemas/                   Joi boundary validation
  models/                    Mongoose persistence schemas
  repositories/              MongoDB queries and persistence mapping
  services/                  Application workflows
  domain/
    compatibility/           Pure hardware rules and explanations
    builds/                  Selection, budget and optimizer contract
  integrations/
    icecat/                  Provider client and provider-to-domain mapping
    retailers/
      evomag/                Retailer fetching and parsing
  jobs/                      Scheduling and background task entry points
  errors/                    Application errors and HTTP mapping
  types/                     Application-level shared types where necessary
  app.ts                     Express setup, exported without starting a server
  server.ts                  Startup, job registration and shutdown
```

| Layer | May do | Must delegate |
| --- | --- | --- |
| Routes | Register handlers and middleware | Business decisions, database access, fetching |
| Controllers | Read validated input, invoke services, return responses | Selection, compatibility, imports and direct model queries |
| Services | Coordinate repositories, integrations and domain functions; manage workflow-level transactions | HTTP-specific output, HTML selectors, low-level database queries |
| Repositories | Query/update models; map persistence records to application types | HTTP handling, scraping, hardware policy |
| Domain | Evaluate normalized values; return decisions and reason codes | Database queries, network, Express/Mongoose types, process.env and scheduling |
| Integrations | Fetch/parse provider data and report source errors | Direct catalogue writes, session manipulation and compatibility acceptance |
| Jobs | Trigger services with configured schedules | Duplicate import or compatibility implementations |

Typical request: route → controller → service → repository/integration/domain.

Typical import: job or protected endpoint → import service → source integration → validated staging/review → repository.

Repository implementations can use Mongoose; domain and application contracts must not expose Mongoose Documents. Integrations return source DTOs or normalized import candidates; the import service decides whether candidates can be published. Avoid circular imports and service-to-controller dependencies.

Chapter 3 review corrections make startup await HTTP readiness with rollback, and shutdown attempt each cleanup step with aggregated failure reporting. Session repositories expose detached plain mutation records and retain Mongoose save/version semantics internally, preserving atomic appends and field-level edits.

The app/server split is implemented: `app.ts` exports `createApp()` without side effects and `server.ts` owns startup, job registration and shutdown (Chapter 3). The `middleware/`, `types/`, `domain/builds/` and `integrations/icecat|retailers/` directories are created only when their chapters add real implementation.

## Domain and data boundaries

- Component: identity, category-specific specifications, trust/review status and field provenance.
- Retailer offer: retailer product identity, associated component, price/currency, availability, successful-check time and import status.
- Build: selected component/offer references, requirements, owner/session, saved price snapshot and validation result.
- Import candidate: untrusted external data plus matching/review information; not automatically a verified component.

The Chapter 4 data model implements these boundaries: exact components (`components`, with MPN/GTN identity, category-specific unit-explicit specs, provenance and lifecycle) are separate from retailer offers (`retailer_offers`, integer bani + explicit currency, availability and collection-state bookkeeping). Legacy fields and records are preserved through optional additive fields; see [the Chapter 4 outcome](chapters/04-data-model.md) for field definitions, uniqueness rules and migration guidance.

Compatibility returns compatible, incompatible or unknown with machine-readable reasons and readable explanations. The same engine evaluates every build workflow. Unknown critical values block automatic acceptance; manual workflows expose unresolved checks instead of claiming full compatibility.

The active scope defers installed BIOS support and cooler-to-RAM height under D18. CPU sockets and the other physical fit checks still use the shared engine.

Chapter 6 implements this as one engine boundary: `src/domain/compatibility/engine.ts` exposes `checkBuild(components)` (structured `CheckResult` list aggregated into a `BuildCompatibilityReport`, worst status wins) and `listCompatible(category, buildComponents, candidates)` for candidate narrowing. The rule families live under `domain/compatibility/rules/` and stay pure domain code. Per decision D14, a rule whose critical input is missing reports `unknown` with `blocking: true`: automatic build acceptance refuses blocking unknowns and incompatible results via `CompatibilityIssuesError`, whose payload carries both a plain `issues: string[]` array for the existing frontend contract and the structured report; manual validation, saving and replacement reject incompatible results and surface unknowns as non-failing warnings. The legacy per-workflow checkers were removed after the switchover.

Chapter 7 implements the session/build workflow boundary: `sessionBuildRepository` owns all Mongoose access for sessions and drafts (detached plain records, preserved mutation semantics); `sessionBuildsService` owns identity (server-generated session and build ids), draft-scoped validation, server-computed integer-bani totals through the money model, and the snapshot workflow — every manual save or component replacement appends a `SavedBuildSnapshot` (append-only, never recalculated) whose line items carry the exact price used for the total with its provenance (RON bani for verified fresh in-stock offers with `offerId`, honest `unknown`-currency legacy amounts otherwise). `GET .../builds/:buildId/prices` compares saved prices with current fresh offers without substituting them. Per decision D15, expiry is per build and only builds explicitly marked draft are auto-deleted; price history has no effect on expiry. Empty sessions are eligible for cleanup after the creation grace period. The Chapter 8 automatic-save path revalidates the signed quote and writes its own saved price snapshot.

Store explicit units and normalize once at the integration boundary. In particular, distinguish mm/cm, W, GB and MT/s/MHz. Money in the new model is integer bani plus currency. Source corrections must preserve old values/provenance and an explicit review trail.

## Optimizer boundary

The automatic-build service calls an optimizer with a normalized catalogue snapshot, usable offers, requirements, budget and constraint context. The optimizer returns candidate component/offer references and selection metadata. It does not read MongoDB, fetch prices or create sessions. The service recomputes totals and runs authoritative validation before saving or returning accepted builds.

Chapter 8 delivers deterministic selection from structured requirements (D16). Chapter 9 adds optional AI intake behind a provider interface (D10). Loopback routes manage the ChatGPT connection and plan consent for local use. The intake service validates editable requirements and uses server-owned clarification state. The user applies the proposal before invoking the same deterministic selector. Quote explanations use server-owned catalogue and price facts. Chapter 10 uses a genetic solver behind the same pure-domain optimizer contract for saved-build upgrades (D17). The upgrade service verifies the complete build and prices only the parts being purchased using fresh in-stock offers. Saved prices remain available for historical comparison.

## Frontend responsibilities

Preserve the existing screens, navigation, components and CSS Modules approach. Introduce a configured API client, shared domain-facing response types and focused hooks as the corresponding workflows are repaired. Keep request construction and error interpretation out of repeated screen code. Client validation helps users; the server remains authoritative.

Visual design work is Chapter 12. Do not move business rules into React to support a visual change. Do not import backend Mongoose models into the frontend or introduce a monorepo tool/shared-package system without a concrete need and an explicit architecture decision.

## Migration and public exposure

Maintain a documented mapping and rollback/recovery plan for schema/API changes. Preserve old builds and quarantine unverifiable legacy AI data. Implement ownership, administrator authorization and abuse controls alongside the features that need them. Chapter 11 verifies the combined public configuration.
