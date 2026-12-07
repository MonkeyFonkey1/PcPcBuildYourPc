# Chapter 5 — Catalogue import, matching, review and refresh

Status: implemented and verified on disposable MongoDB. Owner Icecat account verification is pending.

New publication writes a source candidate ID for each imported specification
it actually supplies. Existing values retain their source links, and approved
manual corrections continue to identify overrides. Historical values without a
source link remain unclassified at field level.

A published import candidate preserves the source and facts referenced by the
component. Restaging a changed payload or source for the same product creates
a distinct reviewable revision. CSV evidence notes are stored with candidates.

## Migration and import rehearsal (2026-12-04)

- Backed up all five configured MongoDB collections as BSON Extended JSON and
  restored them to a disposable database. Compared document hashes, counts,
  and index counts. A dry run and write migrated one added legacy fixture
  without changing its price. A second dry run found zero remaining changes.
  The saved-build documents matched the backup after migration.
- Verified staging with one live Icecat demo product and three live evoMAG
  products on the copy. Conflicting identities stayed in review. The Icecat
  category check now accepts the source's capitalization of `Memory Modules`.
  The owner account still needs verification with configured credentials.
- Fixed publication of the first sourced spec onto a component with empty
  specs. Verified manufacturer staging, explicit approval, publication, and
  per-field provenance on the copy before applying the catalogue enrichment.


## Review corrections (2026-11-27)

An independent review reproduced failures the first version's tests missed. All
nine findings and four additional gaps were fixed with regression coverage:

1. **Wrong-product merges** — publication only merges a candidate whose match
   is exact or was set by an explicit operator `--link-to` decision;
   suggested/ambiguous/conflict states refuse to publish. A shared GTIN with
   contradicting brand evidence is a conflict, not a match.
2. **Stale approvals** — each candidate carries a payload-revision hash. An
   approval applies to the exact reviewed content: re-staging changed data
   revokes it (verified live on the disposable database), and publication
   re-checks validity.
3. **Batch isolation** — `--publish` processes only the candidates its own
   staging produced (the staging summary carries the batch IDs); an empty
   batch publishes nothing even when the queue holds pending candidates.
4. **Idempotent publication, truthful failures** — `publishedRefs` anchor the
   publication: a candidate that already created a component never creates a
   second one; partial progress (component created, offer write failed) is
   persisted before the failing step so a retry merges instead of
   duplicating. Failures always report `outcome: "failed"` alongside the
   error, never a success outcome.
5. **Currency and identity guards** — only RON prices enter the offer model,
   in both import and refresh; a page selling in another currency is recorded
   as an invalid attempt. Refresh also compares the page MPN against the
   stored component and refuses to record another product's price.
6. **Atomic stale-write protection** — offer updates are conditional on
   `collectionState.lastAttemptAt` not having advanced past the run's start
   time. A concurrent update wins the write; the older response is skipped,
   across processes.
7. **Disposable-database guard** — the persistence test refuses to run
   against any database whose name is not `pcpc_test*`/`pcpc_import_test*`.
8. **Correction history and conflict workflow** — `mergeSpecs` never mutates a
   correction's recorded `originalValue`. Conflicting specifications persist
   on the candidate as unresolved review items; the candidate stays approved
   (not published) until the operator resolves each conflict with
   `import:review -- resolve <id> <field> keep|import`. `keep` accepts the
   existing value; `import` applies the imported value and records a reviewed
   correction so a later import cannot silently revert it.
9. **Mapping/validation agreement** — case and motherboard form factors are
   normalized to schema-valid values (multi-value case lists are preserved as
   `supportedFormFactors`), and candidate staging runs the Chapter 4 category
   validators, so a negative capacity or unknown form factor fails at staging
   instead of at publication.

Additional gaps fixed: the evoMAG client follows redirects **manually** and
checks every hop against the host allowlist before requesting it; the Icecat
client classifies JSON-null/malformed payloads as `malformed` outcomes; and
preview commands run with automatic collection/index creation disabled, so
"nothing was written" holds at the database level.

## What this chapter delivers

The Chapter 4 catalogue can now be populated and maintained through an
operator workflow instead of manual database edits:

- **Open Icecat** free-content specifications, fetched by brand + exact MPN.
- **evoMAG** prices and availability, parsed from explicit operator-provided
  product URLs (never a catalogue-wide crawl).
- **CSV / manufacturer fallback** for products the online sources cannot serve,
  reusing the same staging, matching and merge logic.
- A **staging → review → publication** pipeline that never publishes fetched
  data automatically, preserves approved corrections, and keeps legacy AI facts
  identifiable.
- **Offer refresh** with a conservative freshness policy, disabled-by-default
  scheduling, and failure behaviour that never destroys the last known offer.

## Modules and data flow

```
Operator command / scheduled job (disabled by default)
  → Import service (src/services/importService.ts)
      → Source integration (src/integrations/icecat, src/integrations/evomag)
      → Validated candidate (src/domain/catalog/importCandidate.ts, Joi-validated)
      → Identity matching (src/domain/catalog/matching.ts)
      → Staged candidate (import_candidates collection)
      → Operator review (src/scripts/import-review.ts)
      → Publication through repositories (components, retailer_offers)
  → Merge rules (src/domain/catalog/merge.ts): corrections win, conflicts stage
```

Supporting modules:

- `src/domain/catalog/csv.ts` — RFC 4180 parser (quoting, commas, UTF-8, BOM)
  and row-by-row validation for the CSV/manufacturer fallback.
- `src/domain/catalog/icecatMapping.ts` — Icecat feature names → Chapter 4
  category specification fields with explicit units; unknown fields stay
  unknown; no power inference from recommended-PSU capacity.
- `src/domain/catalog/categorySpecs.ts` — Chapter 4 specification validators
  (unchanged; the mapper emits their field names).
- `src/services/offerRefreshService.ts` — one bounded refresh pass with pacing,
  overlap protection and stale-result protection.
- `src/jobs/offerRefreshJobs.ts` — explicit cron registration, **disabled unless
  `IMPORT_JOBS_ENABLED=true`**; importing the module or the app registers
  nothing.
- `src/scripts/` — the CLI commands below.

Integrations only fetch and parse; they never write to MongoDB. Services
coordinate. Repositories own persistence. Domain matching/merge rules are pure.

## CLI commands

All commands accept the standard `MONGO_URI` environment setting. Use a
disposable database to try the pipeline (the demonstration below used
`pcpc_import_test`).

| Command | Purpose |
| --- | --- |
| `npm run import:csv -- <file.csv>` | Preview: validate and match, write nothing |
| `npm run import:csv -- <file.csv> --stage` | Stage pending candidates for review |
| `npm run import:csv -- <file.csv> --publish` | Stage, then auto-approve **exact matches only** and publish; everything else stays pending |
| `npm run import:evomag -- <manifest.json> [--stage\|--publish]` | Fetch the explicit URL list and import offers |
| `npm run import:icecat -- <manifest.json> [--stage\|--publish]` | Fetch free Icecat specifications |
| `npm run import:review -- list` | Candidates needing review |
| `npm run import:review -- show <id>` | Full candidate with matching/conflict evidence |
| `npm run import:review -- approve <id> [--link-to <componentId>] [--note "..."]` | Approve; `--link-to` accepts a suggestion |
| `npm run import:review -- reject <id> <reason>` | Reject with a reason |
| `npm run import:review -- publish [id]` | Publish one approved candidate, or all approved candidates |
| `npm run refresh:offers [--components id1,id2]` | One-off offer refresh (works even when scheduled jobs are disabled) |

Example manifests and CSV: `PCPC_BuildYourPC_Backend-main/examples/`
(`evomag-manifest.json`, `icecat-manifest.json`, `catalogue-example.csv`).
The evoMAG manifest is the experiment's `samples.json` shape:
`{ "category", "brand", "url" }`. The Icecat manifest is
`{ "category", "brand", "mpn" }`.

A staging command never publishes. `--publish` auto-approves only candidates
whose identity matched exactly (brand+MPN, GTIN, or reviewed alias); ambiguous,
conflicting, suggested and unmatched candidates always wait for an operator.

## Configuration

New environment variables (documented in the backend `.env.example`):

- `IMPORT_JOBS_ENABLED` (default `false`) — scheduled offer refreshing.
- `OFFER_FRESHNESS_HOURS` (default `48`), `OFFER_REFRESH_CRON` (default
  `5 * * * *`), `OFFER_REFRESH_DELAY_MS` (default `1500`).
- `ICECAT_BASE_URL` (default `https://live.icecat.biz/api`), optional
  `ICECAT_USERNAME` / `ICECAT_PASSWORD` — the owner's own free Open Icecat
  account. **No demo credential is hardcoded.** Without credentials the
  endpoint serves free/demo content and responses are marked `DemoAccount`,
  which the mapper records in provenance (`Open Icecat (demo access)`), so
  demo-sourced facts are never published as verified.
- `EVOMAG_ALLOWED_HOSTS` (default `www.evomag.ro`) — every import/refresh fetch
  is restricted to these hosts, including redirect re-checks. The fetcher uses
  bounded timeouts, a bounded response size, a descriptive User-Agent and
  conservative pacing; there is no proxy, CAPTCHA bypass or cookie scraping.
  robots.txt compliance was checked in the experiment; republishing rights are
  a separate question the owner must resolve before any public use.

## Matching, merge and trust rules

- Match requires evidence: same brand + exact MPN, shared GTIN, or a reviewed
  alias. Model-name similarity alone is only a **suggestion** for review.
- Same MPN under a different brand is a **conflict** (cross-brand merges are
  forbidden); a different MPN never matches even with a similar name.
- Publication merge: approved corrections keep their effective value; missing
  imported fields never replace known values; both-known-different facts are
  staged as conflicts. Legacy AI provenance is never overwritten or promoted.
- A fetched product is never "reviewed" because a fetch succeeded: new
  components publish with `reviewStatus: unverified`, and merging keeps the
  existing review status. Only operator review changes it.
- Republishing is idempotent: the offer is refreshed instead of duplicated, and
  the component merge re-applies corrections.

## Offer refresh and freshness

- A successful check stores price (integer bani, RON), availability,
  `lastSuccessfulCheckAt`, and the attempt outcome.
- A failed/blocked/rate-limited attempt records **only the attempt**: the last
  known price and availability survive, `lastSuccessfulCheckAt` does not move,
  and an in-stock page without a usable price is an `invalid` outcome — it
  never makes an old quote newly eligible.
- A removed page is `unavailable`; saved build history is never deleted.
- Overlapping runs are serialized by a module lock; a stale result (another run
  attempted the offer after this run started) is skipped instead of overwriting
  newer data.

## Demonstration (2026-11-27, disposable database `pcpc_import_test`, after the review corrections)

Sources: the data-feasibility experiment's 23 parsed evoMAG product URLs and
MPNs, the live Open Icecat API (demo access), and a CSV fallback combining the
experiment's reviewed `manufacturer-specs.json` with snapshot-recorded prices
for the products whose earlier live fetch failed (CPUs included).

| Step | Command | Result |
| --- | --- | --- |
| evoMAG live import | `import:evomag -- manifest.json --publish` | 23/23 URLs fetched (no transport failures on this run); all unmatched against an empty catalogue → correctly published only after explicit operator approval; 23 components with integer-bani RON offers |
| CSV fallback | `import:csv -- fallback.csv --publish` | 12/12 rows staged, all 12 matched exactly by MPN and merged (CPUs, 2 motherboards, 2 RAM kits, cooler, cases) |
| Icecat specs | `import:icecat -- manifest.json --publish` | 15 staged; 7 exact matches merged into existing components; 5 restricted (Full Icecat), 3 missing — reported, not fabricated |
| Conflict detection | — | 5 candidates correctly staged as **conflicts**: Icecat's brand string "Kingston Technology" differs from the catalogue's "Kingston"; brand-alias matching is not implemented, so they wait for operator review instead of merging |

Final state: **23 components, 23 offers, complete-build coverage across all
eight build categories** (CPU 3, Motherboard 4, RAM 4, GPU 2, Storage 3, PSU 2,
Case 3, CPU Cooler 2 — every category has components with offers), 11
components with sourced specifications, all prices exact integer bani RON, 42
candidates published, 8 pending for review (3 unmatched, 5 brand-alias
conflicts), all provenance `unverified` until operator review.

This demonstration wrote only to the disposable database; the owner's data was
not touched.

## Verification

- `npm run verify` (repository root): backend 220 tests pass, backend
  production build succeeds, frontend 6 tests + build pass, frontend lint
  clean.
- Correction-round regression coverage: publication guards (wrong-product
  merge, stale approval, batch isolation, idempotency, truthful failure
  outcomes), conflict persistence and CLI resolution, currency/identity
  refresh guards, conditional atomic writes, the disposable-database drop
  guard, form-factor normalization, candidate-level category validation, and
  live revision-reset checks against the disposable database.
- One narrow Chapter 4 contract correction was required by the live
  demonstration: the component provenance enum gained `evomag`, and candidate
  source type `csv` maps to provenance `csv_import`. Documented here per the
  chapter rules.

## Remaining limitations

- **Brand aliases are not implemented**: Icecat's "Kingston Technology" vs the
  catalogue's "Kingston" correctly produces a conflict for operator review
  rather than a silent merge. A reviewed brand-alias list would automate these;
  until then the operator rejects the candidate or links it explicitly.
- CPU products were consistently in Full Icecat (paid) content. Specification
  coverage for them comes from the CSV/manufacturer fallback; genuine live
  coverage needs the owner's free Open Icecat account in
  `ICECAT_USERNAME`/`ICECAT_PASSWORD`.
- RAM specification coverage in the demonstration is limited because all four
  Kingston candidates hit the brand-alias conflict above.
- `refresh:offers` without `--components` walks every offer URL with pacing;
  with the current 23-offer scale that is fine, but a larger catalogue should
  rely on the scheduled job with `OFFER_REFRESH_CRON` tuning instead.
- Manual enrichment of the remaining catalogue, resolution of the 8 pending
  candidates, and live checks with the owner's Icecat account remain operator
  work.
- The known manual-build defect remains deferred to Chapter 7, untouched.
