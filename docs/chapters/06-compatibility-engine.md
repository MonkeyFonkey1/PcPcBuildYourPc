# Chapter 6 — Compatibility engine

Goal (roadmap): consolidate the compatibility rules and produce structured
compatible/incompatible/unknown results, so that the manual, automatic and
replacement build paths share covered hardware rules and the same handling of
critical unknowns.

Owner-approved product decision: an unknown outcome on a critical rule blocks
automatic selection (blocking: true) but only warns in manual builds (manual
validation does not fail on it). Missing prices are not a compatibility
concern and are out of scope for the engine.

## Status: complete (4 of 4 stages) — owner review pending

## Hardware coverage follow-up

The engine checks RAM module format, GPU width and length, PSU form factor,
length and connectors, case clearances and bay sizes, and per-slot M.2
protocols and lengths. It allocates slots and drive bays across the full
selection. Missing critical values for active checks block automatic selection.

D18 defers installed BIOS support and cooler-to-RAM height checks across all
workflows. Historical firmware and RAM-clearance fields remain valid catalogue
metadata. CPU socket matching, cooler mounting and cooler-to-case height still
apply.

On 2026-12-07, eight demo-build components (the 9800X3D, its X870E Tomahawk
MAX motherboard, three GPUs, two PSUs and one case) gained manufacturer- or
offer-sourced specification values through the review workflow; see the
[step-2 enrichment report](../reports/stage1-step2-spec-enrichment.md) for
fields, provenance and the still-unknown components. The
[Stage 1 verification](08-automatic-selection.md#stage-1-evidence) records the
subsequent catalogue corrections and evidence repair.

On 2026-12-04, the catalogue gained 60 manufacturer-sourced values across
31 existing components. The batch filled missing memory formats and heights,
M.2 slot specifications, GPU dimensions and power connectors, PSU dimensions
and connectors, case PSU fit, and cooler mounting and height. Each new value
has a source-candidate reference. Some GPU clearances and
configuration-dependent storage fit inputs are still unknown.

## Review corrections

- Manual save, session validation, step-by-step validation and replacement now
  return non-failing warnings through the HTTP API. The save endpoint rejects
  confirmed incompatibilities before writing. Session validation checks each
  saved build independently and preserves quantities. Step-by-step validation
  substitutes singleton parts and adds RAM and storage candidates.
- Search and the motherboard endpoint evaluate candidates against the latest
  saved build through the engine. A versioned cache key includes the input
  records and quantities. Existing cache expiration and invalidation still apply.
- `capacityGb` is total RAM kit capacity. `moduleCount` is checked separately.
  M.2 SATA drives require slot protocol data and report a blocking unknown on
  the current catalogue. Known PSU connector inventories count each plug.
- Firmware and memory-height checks in the historical notes below reflect earlier checkpoints. See D18 for the active policy.

Review verification: 94 focused tests passed and the backend TypeScript build
passed. The full backend run passed 23 of 25 test files. The app and server
test files failed because the review sandbox denied TCP listeners
(`listen EPERM`). Frontend lint returned 0 errors and the existing
`react-hooks/set-state-in-effect` warning.

The stage notes below record the implementation and verification at each
original checkpoint.

### Stage 4 (switchover and legacy removal, 2026-12-03)

All build workflows now use the unified engine; the legacy checkers are
deleted.

- `src/services/sessionBuildsService.ts`: `validateSessionBuild` and
  `validateComponentStepByStep` run `checkBuild` and return `{ issues,
  warnings }` — incompatible explanations fail through the existing
  controller path (400 on non-empty issues), unknown explanations are
  returned as non-failing warnings per decision D14.
  `replaceComponentInBuild` now validates the projected build through the
  engine before persisting (`findByExactModelNames` refreshes reference-only
  components) and rejects incompatible replacements with
  `CompatibilityIssuesError`; unknowns come back as warnings.
- `src/services/autoBuildService.ts`: replaced `AICompatibilityChecker` with
  `checkBuild`; automatic builds are refused when any result is incompatible
  or a blocking unknown exists. `CompatibilityIssuesError` moved to
  `src/errors/applicationErrors.ts` and its payload now carries the plain
  `issues: string[]` array (explanations of failing results, keeping the
  frontend contract) plus the structured `report` (rule, status, blocking,
  explanation, involved).
- `src/services/componentsService.ts`: `searchCompatibleComponents` uses
  `listCompatible` instead of the per-type switch on `CompatibilityChecker`
  filter helpers. The `compatibility_search` cache and its invalidation are
  unchanged. Storage filtering is now active in this endpoint (previously
  disabled); CPU, RAM, Case, Storage, PSU and CPU Cooler filter through the
  engine, other categories return the unfiltered catalogue as before
  (`supportsCompatibleFiltering`).
- `src/domain/compatibility/engine.ts`: `listCompatible` excludes a candidate
  only when an incompatible result is attributable to that candidate;
  blocking unknowns do not narrow candidate lists — they are enforced at
  build acceptance by `checkBuild`, so incomplete reference data does not
  empty the compatibility search while automatic builds still refuse them.
- Deleted: `src/domain/compatibility/CompatibilityChecker.ts`,
  `src/domain/compatibility/AICompatibilityChecker.ts`,
  `tests/compatibilityChecker.test.ts`. Still-valid cases were ported into
  `tests/compatibilityEngine.test.ts` (CPU/RAM candidate filtering, including
  the case-insensitive match and the CPU socket rejection). A repository-wide
  search confirms no remaining references outside historical comments.
- Behaviour changes to record: case filtering now uses form-factor ranking
  instead of exact equality (an ATX case fits mATX/mITX boards); storage
  filtering is active in the manual compatibility search; replacements are
  now compatibility-validated (they previously were not).

Stage 4 verification: `npm test` in `PCPC_BuildYourPC_Backend-main` passed
262 tests (61 suites) with 0 failures and the same 7 pre-existing skips,
isolated from MongoDB and OpenAI; `npm run build` (tsc) is clean. The
frontend was not modified; `npm run lint` in `PCPC_BuildYourPc_Frontend-main`
reports 0 errors and the one pre-existing `react-hooks/set-state-in-effect`
warning.

### Stage 1 (foundation, 2026-12-03)

Implemented in stage 1 (no callers switched yet):

- `src/domain/compatibility/results.ts`: `CheckStatus`
  (`'compatible' | 'incompatible' | 'unknown'`), `CheckResult` (rule id,
  status, blocking flag, human-readable explanation, involved model names) and
  `BuildCompatibilityReport` aggregation where the overall status is the worst
  of the results (`incompatible` > blocking `unknown` > `unknown` >
  `compatible`). Rules that do not apply contribute no result, so a report
  with no evaluated rules is compatible because nothing was contradicted.
- `src/domain/compatibility/blockingRules.ts`: single policy table
  (`BLOCKING_RULES`) mapping each rule id to whether an unknown outcome blocks
  automatic selection, plus `ruleBlocksOnUnknown()`. Only `'cpu-socket'` is
  registered so far.
- `src/domain/compatibility/rules/cpuMotherboard.ts`: the first migrated rule
  (`'cpu-socket'`). CPU/motherboard socket match is compatible, mismatch is
  incompatible, and a missing socket on either side is an explicit blocking
  unknown — never a silent compatible. Explanations are built from real model
  names and normalized socket values. Categories are resolved through the
  Chapter 4 canonical category model (`canonicalCategory`), and socket values
  are read with the existing `componentAccessors` normalizers, not parsed.
- `src/domain/compatibility/engine.ts`: the `checkBuild(components)` facade
  that runs registered build rules and aggregates their results, and
  `listCompatible(category, buildComponents, candidates)`, which is reserved
  for later stages and currently throws a clear "not implemented" error for
  every category instead of faking a filtering decision.
- `tests/compatibilityEngine.test.ts`: matching sockets, socket mismatch,
  missing sockets, absent parts and report aggregation.

Stage 1 verification: `npm test` in `PCPC_BuildYourPC_Backend-main` passed
220 tests (54 suites) with 0 failures and 7 pre-existing skips, isolated from
MongoDB and OpenAI; `tsc --noEmit` is clean.

### Stage 2 (rule families, 2026-12-03)

Implemented in stage 2 (still no callers switched):

- `src/domain/compatibility/rules/memory.ts` (`checkMemory`): DDR generation
  match, total capacity (capacityGb x moduleCount per component) against the
  motherboard `maxMemoryGb`, and module count against `memorySlots`. A missing
  module count keeps the capacity check unknown instead of underestimating
  the total. Rule ids: `ram-memory-type`, `ram-capacity`, `ram-module-count`.
- `src/domain/compatibility/rules/caseFit.ts` (`checkCaseFit`): motherboard
  form factor vs case form factor using a size ranking (an ATX case fits
  mATX/mITX boards; exact-equality matching — a known defect of the legacy
  `getCompatibleCases` — is corrected here), and GPU `lengthMm` against the
  case `maxGpuLengthMm`. Rule ids: `case-form-factor`, `gpu-case-length`.
- `src/domain/compatibility/rules/storage.ts` (`checkStorage`): drive
  interfaces (normalized Chapter 4 `interface` field, never loose-string
  parsing) mapped to SATA drives, NVMe/M.2 drives, or an explicit unknown for
  unrecognized interfaces; all drives are counted against `sataPorts` and
  `nvmeSlots`. This coverage previously existed only in
  `AICompatibilityChecker` (the manual path had storage rules disabled); the
  engine now applies it consistently. Rule ids: `storage-interface`,
  `storage-ports`.
- `src/domain/compatibility/engine.ts`: all four rule families registered in
  `checkBuild` (rules now return result lists; `checkCpuMotherboard` was
  adapted to the same shape), and `listCompatible` implemented for RAM, Case
  (canonical and `PC Case` alias) and Storage. A candidate is listable only
  when combining it with the build produces no incompatible result and no
  blocking unknown; categories without migrated rules still throw.
- `src/domain/compatibility/blockingRules.ts`: the new rule ids are registered
  as blocking unknowns per the owner decision.
- `src/domain/compatibility/componentAccessors.ts`: added `getSpecNumber` so
  numeric specs are read without `parseInt` on loose strings.
- `tests/compatibilityEngine.test.ts`: extended with wrong DDR generation,
  capacity/slot overruns, ATX-case-fits-mATX-board ranking, GPU longer than
  the clearance, unknown slot counts/GPU length/interface, multi-drive SATA
  and NVMe port counting, and `listCompatible` filtering for RAM, Storage and
  Case (including the `PC Case` alias) plus the not-yet-migrated throw.

Spec-model gaps found while implementing (recorded, not guessed around):

- No DIMM/SO-DIMM module-format field exists in the Chapter 4 RAM spec
  (`ramSpecs`), so the requested module-format check is not implemented. When
  a `formFactor`-style field is added to the RAM schema, a rule can consume
  it; unknown extra keys are already preserved on records.
- No GPU-height field (GPU specs) and no case GPU-height clearance field
  (case specs) exist, so only GPU length vs `maxGpuLengthMm` is checked. CPU
  cooler height (`maxCpuCoolerHeightMm` on cases) has a matching field missing
  on cooler specs and is likewise deferred.

Stage 2 verification: `npm test` in `PCPC_BuildYourPC_Backend-main` passed
245 tests (58 suites) with 0 failures and the same 7 pre-existing skips,
isolated from MongoDB and OpenAI; `tsc --noEmit` is clean. The legacy
`CompatibilityChecker` tests still pass because that class is untouched.

Intentionally untouched until later stages: `CompatibilityChecker.ts`,
`AICompatibilityChecker.ts`, all services and the frontend. The old checkers
remain the live implementations; the new engine has no production callers yet.

### Stage 3 (PSU, cooler and full coverage, 2026-12-03)

Implemented in stage 3 (still no callers switched):

- `src/domain/compatibility/rules/psu.ts` (`checkPsu`): wattage headroom where
  the required wattage is the CPU+GPU draw times a documented 30% overhead
  margin (covering motherboard, RAM, storage, fans and transient spikes), and
  connector matching (PCIe/12VHPWR style) where both the PSU `connectors` and
  GPU `powerConnectors` data exist. Missing wattage or an unknown component
  draw is a blocking unknown; the connector check is skipped entirely when
  either side lacks connector data because the Chapter 4 model defines no
  connector fields yet (documented gap, not a fabricated result). Rule ids:
  `psu-wattage`, `psu-connectors`. This migrates the AI-build PSU wattage
  rule onto the engine.
- `src/domain/compatibility/rules/cooler.ts` (`checkCooler`): CPU cooler
  socket mounting support and cooler height vs the case
  `maxCpuCoolerHeightMm` clearance. This coverage exists nowhere in the
  legacy checkers and was written fresh. Missing socket support or heights
  are blocking unknowns. Rule ids: `cooler-socket`, `cooler-height`.
- `src/domain/compatibility/componentAccessors.ts`: added `getWattage`,
  `getPowerDrawWatts` (prefers Chapter 4 `tdpWatts`, falls back to legacy
  `powerDraw`/`tdp`; loose-string parsing is confined here, replacing the
  inconsistent raw `parseInt` in the legacy checkers), `getSocketSupport` and
  `getConnectors`. Heights/clearances continue to use `getSpecNumber`.
- `src/domain/compatibility/engine.ts`: both rules registered in `checkBuild`
  and in `listCompatible` for `PSU` and `CPU Cooler` candidate filtering.
- `src/domain/compatibility/blockingRules.ts`: the four new rule ids are
  registered as blocking unknowns per the owner decision.
- `tests/compatibilityEngine.test.ts`: extended with insufficient PSU
  wattage (including the exact headroom calculation), unknown PSU wattage,
  unknown component draw, legacy loose-string draw parsing, connector
  mismatch, cooler too tall for the case, unsupported cooler socket, cooler
  height/socket-support unknowns, a realistic fully compatible build that
  asserts results from all seven rule families, and PSU/cooler candidate
  filtering.

Spec-model gaps found while implementing (recorded, not guessed around):

- No PSU connector field (`psuSpecs`) and no GPU power-connector field
  (`gpuSpecs`) exist, so connector compatibility can only be evaluated for
  records that carry these as preserved extra keys; for everything else the
  check is skipped until the schema gains normalized fields.
- No normalized RAM-clearance field exists on cooler or case specs, so the
  requested cooler RAM-clearance check is not implemented yet.
- PSU length vs case PSU clearance: neither the case model nor `psuSpecs`
  provides a case PSU-clearance field, so no length check exists either.

Stage 3 verification: `npm test` in `PCPC_BuildYourPC_Backend-main` passed
262 tests (62 suites) with 0 failures and the same 7 pre-existing skips,
isolated from MongoDB and OpenAI; `tsc --noEmit` is clean. The legacy
checker tests still pass because those classes are untouched.

Intentionally untouched until stage 4: `CompatibilityChecker.ts`,
`AICompatibilityChecker.ts`, all services and the frontend. The old checkers
remain the live implementations; the new engine has no production callers yet.
