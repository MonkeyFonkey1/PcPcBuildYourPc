# Chapter 4 — Data model

Status: complete; review corrections verified 2026-11-27. Chapters 1–3 (including review corrections) preceded this; Chapter 5 was not started. No real-data migration was performed.

## Scope completed

The storage model now separates exact hardware products, technical specifications, source/provenance information and retailer offers, with explicit money handling and a reviewable, non-destructive migration. Existing data, endpoints and saved builds remain usable through the Chapter 3 layering — the legacy component fields are preserved, and the new model extends rather than replaces them.

## Entity relationships

```mermaid
erDiagram
    COMPONENT ||--o{ RETAILER_OFFER : "has"
    COMPONENT {
        string type "category"
        string brand
        string modelName
        string mpn "optional"
        stringArray gtin "optional"
        stringArray aliases "reviewed only"
        object specs "category-specific"
        object provenance "source + review status"
        object lifecycle "active/archived/unresolved_match"
    }
    RETAILER_OFFER {
        objectId componentId
        string retailer
        string retailerProductId
        object price "integer bani + RON"
        string availability
        object collectionState "success/failure bookkeeping"
    }
```

Saved builds keep their existing shape (`session_builds`); an optional additive `snapshots` field on each build reserves storage for the Chapter 4 snapshot contract (below), which Chapter 7's workflow will populate.

## Field definitions and units

Specifications (`specs`) are validated per canonical category in `src/domain/catalog/categorySpecs.ts`:

| Category | Key fields (unit-explicit) |
| --- | --- |
| CPU | `socket`, `cores`, `threads`, `baseClockMhz`/`boostClockMhz` (MHz), `tdpWatts` (W), `integratedGpu`, `memoryTypes` |
| Motherboard | `socket`, `chipset`, `formFactor` (ATX/mATX/mITX/E-ATX), `memoryType`, `memorySlots`, `maxMemoryGb`, `gpuSlots`, `sataPorts`, `nvmeSlots` |
| RAM | `memoryType` (DDR3/4/5), `capacityGb` (GB) and `moduleCount` separate, `transferRateMtS` (MT/s) distinct from `baseClockMhz` (MHz) |
| GPU | `gpuChipset`, `vramGb`, `vramType`, `lengthMm` (mm), `tdpWatts` (W) |
| Storage | `interface` (protocol, e.g. "NVMe PCIe 4.0 x4") separate from `formFactor` (e.g. "M.2 2280"), `capacityGb`, `readSpeedMbS`/`writeSpeedMbS` |
| PSU | `wattage` (W), `efficiencyCertification`, `modular`, `lengthMm` |
| Case | `formFactor`, `maxGpuLengthMm`, `maxCpuCoolerHeightMm` (mm), `driveBays` |
| CPU Cooler | `socketSupport`, `coolerHeightMm` (mm), `tdpCapacityWatts` (W) |
| Case Fan | `fanSizeMm` (mm) |

Category names map at the boundary, never by rewriting historical saved builds: `PC Case` → `Case`, `Power Supply`/`PSU` → `PSU`, `SSD`/`HDD` → `Storage`; the existing live names `Storage`, `Case`, `CPU Cooler`, `Case Fan` are canonical already. Missing values stay undefined (unknown) — validators never demand fabricated values, never treat zero as unknown, and preserve unrecognized extra keys for Chapter 6 to promote into compatibility inputs.

## Identity and uniqueness rules

- One component document is one exact product, independent of any retailer. Distinguishing a product uses `mpn` (manufacturer part number), optional `gtin` values (EAN/UPC variants), and `aliases` — added only through review, never through name similarity.
- `mpn` has a unique partial index (only documents where `mpn` exists as a string); absent identifiers never collide. `gtin` and `aliases` are indexed for lookup, non-unique.
- Unresolved matches are `lifecycle.status: 'unresolved_match'`, not silent merges. Legacy records receive no invented identifiers.
- Offers: `{ retailer, retailerProductId }` is uniquely indexed (partial on `retailerProductId`); `{ componentId, retailer }` indexes component-to-offer lookup. Components also gain `{ type, brand }` and `provenance.reviewStatus` indexes. Indexes are declared in the schemas and, as before this chapter, are created by Mongoose's normal development auto-index behaviour. The unique partial definitions cannot conflict with legacy data (legacy records carry no identifiers), and the migration's duplicate-identifier precheck guards write runs on mixed data; index behaviour on a live instance has not been executed as part of this chapter (see limitations).

## Provenance and reviewed corrections

`provenance` on a component records `sourceType` (`ai_generated`, `legacy`, `icecat`, `manufacturer`, `manual`, `csv_import`), optional `sourceName`/`sourceUrl`/`collectedAt`, and `reviewStatus` (`unverified`/`reviewed`) with reviewer and date. Review status is independent of completeness: a reviewed product may still lack a critical compatibility field.

`corrections` entries store `field`, `originalValue`, `correctedValue`, `reason`, `correctedBy`, `correctedAt` — imported values and effective corrected values remain distinguishable. Chapter 5's importers must respect this: an import matching on reviewed identity should not overwrite corrected fields (enforcement lands with the importer itself).

Trust model guards implemented now: the automatic-build service stamps GPT-created components `sourceType: 'ai_generated', reviewStatus: 'unverified'`; the manual add path stamps `manual`/`unverified` unless the caller supplies explicit provenance. No code path creates retailer offers from AI output, so AI-generated prices can never appear as verified RON offers.

## Money conversion rules

`src/domain/catalog/money.ts` is the single money implementation:

- New RON amounts are integer bani: `829.99 RON` → `82999`. Parsing is exact decimal-text arithmetic (BigInt), never floating-point multiplication.
- `parseAmountToBani` accepts at most two decimals and rejects negative, empty, malformed, non-finite and safe-integer-overflow values.
- `roundToBani` is the one sanctioned rounding rule (half up) for import sources with extra precision; importers call it deliberately at their boundary.
- `formatBani` divides by exact integer math for display (`82999` → `"829.99"`); `sumBani` guards totals against overflow.
- Legacy amounts: the existing `price` number stays exactly as stored. Its currency is unknown (possibly dollars/euros); the type `LegacyPrice { amount, currency: 'unknown' }` documents this honestly, and nothing relabels legacy amounts as RON.
- Shipping, assembly, OS and peripherals are outside `partsTotal` in the snapshot contract unless a future feature explicitly includes and discloses them.

## Saved-build snapshot behaviour

`src/domain/catalog/buildSnapshot.ts` defines `ComponentSnapshot` (exact `componentId`, optional selected `offerId`, display identity, `mpn`, and a price that is either `{ amountBani, 'RON' }` or an honest legacy `{ amount, 'unknown' }`) and `SavedBuildSnapshot` (components, `partsTotal`, `savedAt`). The session-build schema stores it in an optional additive `snapshots` field. A saved build therefore remains understandable when prices change, offers disappear or components are archived; historical totals are never recalculated silently. Chapter 7 implements the workflow that writes snapshots.

## Migration commands, results and recovery

```bash
# 0. Backup (required before any write run):
mongodump --uri "$MONGO_URI" --archive --gzip --out=pcpc-backup-$(date +%F).archive.gz
#    Restore into a fresh database for rehearsal or recovery:
mongorestore --uri "mongodb://localhost:27017/pcpc_restored" --archive --gzip < pcpc-backup-<date>.archive.gz

# 1. Review (default, writes nothing):
cd PCPC_BuildYourPC_Backend-main && npm run migrate:data-model

# 2. Apply (only after the dry-run result is reviewed and backed up;
#    requires a separate explicit instruction for real user data):
npm run migrate:data-model -- --write
```

Behaviour: idempotent (stamped documents are skipped on re-run), additive only (provenance stamp + documented category normalization), never deletes or merges, never invents identifiers, never creates offers. Malformed records are counted with samples and left untouched. Actual dry-run result on the local development database (2026-11-27, 14 sample records): `scanned: 14, already migrated: 0, to stamp provenance: 14, type normalizations: 1 (Power Supply → PSU), invalid: 0, duplicate identifier check: none`, and a post-run count confirmed **0 documents gained provenance** — the dry run wrote nothing.

## Temporary compatibility adapters

There are no wrappers to remove: legacy component fields (`type`, `brand`, `modelName`, `socket`, `price`, `specs`, `timestamp`) remain first-class schema fields, so `ComponentRecord` and every Chapter 3 service/repository contract continue to work unchanged; the new identity/provenance/lifecycle fields are optional additions to the same type. This is a deliberate transition state — collapsing legacy `price` into offer records happens when Chapter 5 introduces real sourced offers, and the compatibility engines consume the new typed specs in Chapter 6.

## Recorded verification results (2026-11-27, before follow-up corrections)

- Backend `npm test`: **125 tests / 36 suites / 0 failures** (76 before this chapter). New coverage: money parsing/precision/rounding/safe-integer limits and exact display conversion; category validation with unknown fields and category-name mapping; component schema validation including distinct MPN variants, AI-unverified labelling, structurally validated corrections, category-invalid specs on creation/modification and lifecycle states; offer storage validation (fractional/infinite/unsafe bani, currency and availability enums, validators enforced on updates, `$unset` of stale failure details) and offer repository semantics (multiple offers per component, failed attempts preserving price/availability/last-success, successful out-of-stock checks, integer-bani price refresh) plus the freshness decision input including the same-millisecond failure case; migration planning (stamp/idempotency/category normalization/malformed records/duplicate-identifier precheck/never-replace-provenance) and snapshot-contract validation on the session-build model.
- Backend production build: clean. Root `npm run verify`: **exit 0** (backend 125, frontend 6/6, frontend build, lint 0 errors / 1 pre-existing `react-hooks/set-state-in-effect` warning).
- Migration dry-run executed against the local development MongoDB after the corrections: identical index sets before and after, `retailer_offers` never auto-created, and 0 documents gained provenance (result above); write mode was **not** executed against any real data.
- Not verified by execution: physical unique-index conflict rejection and multi-document transactional behaviour — these require a live MongoDB test instance with conflicting fixtures; the offline tests verify schema casting, update shapes and planning logic instead. This is recorded as the limitation below.

## Review corrections (2026-11-27)

All eight findings plus both contract gaps from the owner's review are implemented and verified:

1. **Storage-level bani validation.** `amountBani` rejects fractional values, Infinity and unsafe integers via a schema validator; offer updates now pass `runValidators: true, context: 'query'`, so negative bani, non-RON currencies and invalid availability cannot enter through `recordSuccessfulCheck`/`recordFailedAttempt` either. Regression tests cover the model boundary and the update options.
2. **Category validation wired into writes.** A `specs` path validator checks new documents and modified specs; a `type` path validator also checks existing specs when a document's category changes (legacy read-backs are untouched, legacy category names map first). Query updates that change specs or category are validated explicitly in `componentRepository.updateById` against the effective category/specs combination (resolved from the update and the stored document), raising a 400-class error. Regression: negative RAM capacity and invalid category-only changes are rejected; legacy read-back is unaffected. Known specification fields require their actual types, without Joi coercion.
3. **Dry-run cannot change the database.** The migration process disables Mongoose `autoIndex`/`autoCreate` before connecting. Verified against the local database: identical index sets before and after a dry-run, and `retailer_offers` was never auto-created. Document-count comparisons alone were never sufficient — the index check is now part of the verification.
4. **Provenance is never replaced.** Any existing provenance object plans as `already-migrated` (not only ones carrying `sourceType`), and write filters include `provenance: { $exists: false }` so documents changed after the scan are not overwritten.
5. **Duplicate detection guards writes.** Write runs abort before any change when duplicate MPN values exist (the unique index); duplicate GTINs are reported as informational only, matching the non-unique GTIN index. The dry-run still reports both.
6. **Successful checks clear stale failure details.** `lastOutcomeDetail` is removed with `$unset` (a `$set: undefined` is dropped by the driver); regression asserts the `$unset` document.
7. **Corrections are structurally validated.** A `_id: false` correction subdocument requires `field`, `originalValue`, `correctedValue` and `correctedAt` (with optional `reason`, `correctedBy`); malformed entries and entries missing the original value or date fail validation. Original values of zero, false and an empty string are preserved.
8. **Same-millisecond failures invalidate freshness.** The failed-attempt comparison uses `>=`, with a regression reproducing the equal-timestamp case.

Contract gaps: `buildSnapshot.ts` no longer imports Mongoose (identifiers are plain strings; the persistence boundary maps to ObjectIds), and the session-build `snapshots` field validates stored values against the declared `SavedBuildSnapshot` structure via a Joi schema in the same domain module. Snapshot validation disables coercion: bani must already be numbers and `savedAt` must already be a Date, because validation does not replace the stored input with Joi's converted output. Snapshot-writing workflows remain deferred to Chapter 7.

## Follow-up corrections (2026-11-27)

The remaining review gaps were corrected: coercible strings are rejected in known specification fields and snapshot prices/dates; category-only changes validate existing specs in both document and repository writes; correction history requires the original value. Eight regression tests cover these gaps, valid category changes and preservation of falsy original values. No database was accessed and no migration was run during this follow-up.

Changed files: `src/domain/catalog/categorySpecs.ts`, `src/domain/catalog/buildSnapshot.ts`, `src/models/component.ts`, `src/repositories/componentRepository.ts`, `tests/categorySpecs.test.ts`, `tests/componentModel.test.ts` and `tests/repositories.test.ts` in the backend, plus this chapter and `docs/README.md`.

Verification run for this follow-up:

- Backend `npm run build`: exit 0.
- Root `npm run verify`: exit 1 during backend tests; 15 test files passed, including all three modified test files. `app.test.ts` and `server.test.ts` failed because this execution environment denies listening sockets (`listen EPERM`), confirmed by running both files directly. Frontend verification was not reached by this run; frontend files were not changed.
- Direct component-model run: 13/13 tests passed, including all four new model regressions. The other four new regressions passed in the category-specification and repository test files.
- `git diff --check`: clean. No live index/conflict test or migration was performed; the earlier recorded live-database results above were not rerun.

## Known limitations and deferred work

- Index behaviour is asserted by definition review, not by execution; Chapter 5's importer work (or a disposable-database rehearsal before the real migration) should exercise `createIndexes` against real/conflicting data.
- The freshness thresholds are a decision input (`evaluateOfferFreshness`), not a configured policy; Chapter 5 sets them.
- Correction-protection enforcement in importers, and any UI for review/corrections, belong to Chapter 5 and later chapters.
- The manual-build draft/session defect remains explicitly deferred to Chapter 7 (recorded in the Chapter 3 outcome).
- Legacy `price` values remain currency-unknown; no automatic conversion to RON exists or is planned.
