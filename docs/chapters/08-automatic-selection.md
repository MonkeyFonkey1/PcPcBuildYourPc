# Chapter 8 — Automatic selection

Status: Stages 1–3 complete (Stage 3 verified 2026-12-08). Stage 4 — refine requirements and ranking — complete and verified 2026-12-08: structured requirements and locks, deterministic ranking with documented evidence gaps, per-part swap previews, and the automatic-build UI over the full journey. Chapter 9 (AI intake) is next.

Deliver automatic PC builds from structured requirements and a sourced
catalogue. The selector ranks complete builds under an integer-bani RON
budget. The backend verifies compatibility, availability and totals before
accepting a build. See [D05, D09, D11, D13, D14, D16 and D18](../DECISIONS.md).

## Stage 1 — Prove the catalogue can support one complete build

- Start with one motherboard and CPU with a verified socket match. D18 defers
  installed BIOS compatibility and cooler-to-RAM height clearance across all
  workflows. Preserve BIOS research as historical evidence.
- Choose matching parts and review the critical specs using Open Icecat,
  manufacturer documentation and the Chapter 5 CSV or manual review workflow.
  Record per-field provenance. Extend `categorySpecs.ts` where reviewed evidence
  needs a normalized field. Leave unverified facts unknown.
- Record one complete build that passes the compatibility engine with zero
  incompatible results or blocking unknowns. Verify fresh in-stock RON offers
  for its parts and record the component and offer references, check times and
  total in bani. Keep a reproducible verification fixture for later tests.
- Document any remaining data gaps. The [catalogue enrichment audit](06-compatibility-engine.md#hardware-coverage-follow-up)
  records work already done and the outstanding BIOS evidence. Stage 1 has
  no optimizer implementation or caller changes.

## Stage 1 evidence

Verified on 2026-12-07 using the local `pcpc` test catalogue. Earlier
investigations are recorded in the [BIOS report](../reports/stage1-step1-bios-evidence.md)
and [initial enrichment report](../reports/stage1-step2-spec-enrichment.md).

### Compatibility and catalogue corrections

- MSI’s download catalogue and CPU support table describe published firmware.
  The firmware installed on the exact retailer offer remains unknown. The
  previously inferred `biosSupportedCpuModels` value was retracted from the
  motherboard record. The original candidate remains as audit history.
- The eight motherboard fields from the first CSV now point to the recovered
  published candidate `6b16afbb5fab822a1154547c`, with the original retailer
  evidence. Restaging changed evidence now creates a new revision and preserves
  the published candidate referenced by existing fields.
- The [MSI motherboard specification](https://www.msi.com/Motherboard/MAG-X870E-TOMAHAWK-MAX-WIFI/Specification)
  establishes M.2_1, M.2_3 and M.2_4 support. The demo uses a
  [Kingston NV3 M.2 2280 NVMe SSD](https://www.kingston.com/en/ssd/nv3-nvme-pcie-ssd?partnum=snv3s%2F1000g).
  The catalogue lists three always-available slots. M.2_2 is conditional.
- The original case lacked a documented GPU height limit. The replacement
  [North XL Mesh](https://www.fractal-design.com/products/cases/north-series/north-xl/north-xl-charcoal-black-mesh/)
  is configured without its optional side bracket or a front radiator. Fractal
  documents up to 192 mm of [GPU width including cabling](https://support.fractal-design.com/support/solutions/articles/4000203864-north-xl-gpu-compatibility)
  even with the bracket in the high position. The
  [Sapphire GPU](https://www.sapphiretech.com/en/consumer/nitro-radeon-rx-9070-16g-gddr6)
  projects 128.5 mm toward the panel, recorded as 129 mm after rounding up.
  The 120 mm Arctic fans can mount at the top.
- The reviewed spec inputs are in
  [stage1-demo-build-specs.csv](../../PCPC_BuildYourPC_Backend-main/examples/stage1-demo-build-specs.csv).
  Specs and offers were staged, approved and published per candidate. Existing
  component-level trust labels remain separate from per-field evidence.

### Recorded build and offers

All nine offers are evoMAG RON and were refreshed successfully on
2026-12-07 at 13:08 UTC. The fixture records the retailer URL, offer identity
and freshness evidence for each selected part.

| Category | Catalogue MPN | Component ID | Offer ID | Price (bani) | Checked (UTC) |
| --- | --- | --- | --- | ---: | --- |
| Motherboard | `7E59-018R` | `6b1171167c8b3f607c9cd6e4` | `6b1171167c8b3f607c9cd6ea` | 224199 | 13:08:11 |
| CPU | `100-100001084WOF` | `6b1171167c8b3f607c9cd66c` | `6b1171167c8b3f607c9cd672` | 220999 | 13:08:13 |
| RAM | `F5-6000J3038F8GH2-FX5` | `6b1171167c8b3f607c9cd774` | `6b1171167c8b3f607c9cd77a` | 187999 | 13:08:15 |
| GPU | `11349-01-20G` | `6b1171167c8b3f607c9cd6d8` | `6b1171167c8b3f607c9cd6de` | 689999 | 13:08:17 |
| Storage | `SNV3S/1000G` | `6b16afbbd413edad0f20c6d1` | `6b16afbbd413edad0f20c6e4` | 77999 | 13:08:18 |
| PSU | `CP-9020270-EU` | `6b1171167c8b3f607c9cd7a4` | `6b1171167c8b3f607c9cd7aa` | 78499 | 13:08:20 |
| Case | `CAFDNOR1X01` | `6b16afbbd413edad0f20c6ef` | `6b16afbbd413edad0f20c702` | 98699 | 13:08:22 |
| CPU Cooler | `CPBQBK040` | `6b1171177c8b3f607c9cd8e8` | `6b1171177c8b3f607c9cd8ee` | 20899 | 13:08:24 |
| Case Fan | `ACFAN00333A` | `6b1171177c8b3f607c9cd948` | `6b1171177c8b3f607c9cd94e` | 15699 | 13:08:26 |

**Total: 1 614 991 bani (16 149.91 RON).** The live engine returned
**15 compatible checks, zero incompatible results and zero blocking unknowns**
under D14 and D18.

[The verification fixture](../../PCPC_BuildYourPC_Backend-main/tests/fixtures/stage1DemoBuild.json)
and its tests replay the recorded build without MongoDB or network access.
They verify all nine categories, the internal drive and GPU fit checks,
one distinct fresh in-stock RON offer for each part, and the total in bani.
Freshness is replayed at the recorded verification time. Refresh live prices
again before using the demo after the configured 48-hour window.

### Remaining catalogue coverage

The proof covers this build. Alternative parts may still lack reviewed
specifications, eligible offers or measured ranking evidence. The conditional
M.2_2 slot is excluded from automatic assignment until slot availability
can reflect the selected CPU. BIOS and cooler-to-RAM height checks are
deferred under D18. GPU fit and the other active rules still apply.

## Stage 2 — Build the pure optimizer

The optimizer consumes a normalized catalogue snapshot, eligible offers,
non-empty structured requirements, and a budget in integer RON bani. It
returns ranked component and offer IDs, exact totals and price-based reasons.
See the [contract](../../PCPC_BuildYourPC_Backend-main/src/domain/builds/optimizerContract.ts)
and [search](../../PCPC_BuildYourPC_Backend-main/src/domain/builds/optimizer.ts).

### Stage 2 evidence

Verified on 2026-12-07. The backend suite passed **354 tests across 73
suites**, with zero failures and zero skips. `npx tsc --noEmit` passed.

The [optimizer fixture test](../../PCPC_BuildYourPC_Backend-main/tests/optimizerStage1Fixture.test.ts)
replays the nine-part Stage 1 catalogue and offer checks at
`2026-12-07T13:08:27.560Z`, the recorded verification time. It uses the shared
freshness policy and the snapshot’s real stock and currency fields.

| Scenario | Verified outcome |
| --- | --- |
| Budget **1 614 991 bani** | One complete build using all nine recorded offers, total **1 614 991 bani** |
| Budget **1 614 990 bani** | `no-feasible-build` after the search completes |
| Empty requirements or two locks in one category | `OptimizerInputError` before search |
| Legacy case category in the catalogue | `PC Case` resolves to the canonical `Case` requirement |
| Alias in requirements or a missing or padded ID | `OptimizerInputError` before search |
| Equal totals with shuffled catalogue and offers | Same ordered results, including distinct IDs that compare equal under locale collation |
| Catalogue larger than the default node allowance | `limit-reached` with at most five ranked feasible builds found so far |

The search selects one part per requested category and uses the cheapest
eligible offer for each part. Offers and equal-price builds use a strict ID
ordering. A cheapest-remaining-parts bound prunes over-budget branches.
The shared engine rejects incompatible branches and rejects blocking unknowns
on complete builds under D14 and D18. The search matches exhaustive
enumeration on the small test catalogue.

The default limit is **25 000 attempted part selections**. The search retains
only the best **five** candidates by default and counts the feasible builds
it found separately for the ranking explanation. Both defaults can be
overridden by a trusted caller. Stage 3 owns the required categories for a
complete PC, freshness checks against current offers, and the limits used by
the API. Detailed workload scoring and per-part swaps remain Stage 4 work.

## Stage 3 — Switch the service and API

Implemented and verified on 2026-12-08. The legacy OpenAI build path is
retired: `getRecommendedParts`, `getComponentDetails` and
`getReplacementComponent`, the `integrations/openai/` module,
`autoBuildService`/`autoBuildController`, the `POST
/api/automatic-builds/automatic-build` route, the `OPENAI_API_KEY` and
`OPENAI_MODEL` configuration (including `.env.example`) and the `openai`
dependency with its lockfile entries were removed after the frontend
switchover. Historical builds and their provenance are untouched: saved
builds keep their records as stored, and legacy `chatgpt` provenance source
values remain valid and preserved.

### Stage 3 evidence

- **API flow.** `POST /api/automatic-builds/select` takes `budgetBani`
  (integer RON bani) and optionally an existing `sessionId`. It returns
  ranked candidates and a server-signed quote for each. The quote binds
  the original budget, the save identity, and each component, offer and
  shown price. It expires after 30 minutes. The local deployment signs
  with a process-local key, so a restart requires a fresh search.
  `POST /api/automatic-builds/save` takes the quote, rechecks eligibility,
  completeness, D14/D18 compatibility, stock, freshness and the original
  budget, and recomputes all totals. A changed line price returns an
  updated quote for confirmation, even when the total happens to stay
  the same. Stale or unavailable offers and totals over the quoted budget
  are 400 rejections. Concurrent retries of a quote append one build.
- **Catalogue eligibility.** Search and save exclude inactive lifecycle
  states and AI-produced records. A component needs an overall review or
  provenance covering every stored spec through source references or
  reviewed corrections. Offer records for absent or excluded catalogue
  entries do not interrupt selection. Malformed quote and component IDs
  fail before reaching MongoDB lookups.
- **Frontend.** The automatic-build screen keeps candidates visible when
  the search reaches its limit. Budget edits clear earlier results, and
  buttons are disabled while search or save is pending. The selected
  build opens in the existing details screen with its saved price
  snapshot through `GET .../prices`.
- **Demo result.** The recorded Stage 1 fixture replays over the real
  Express app (`tests/autoSelectJourney.test.ts`): exact-budget select
  returns the complete nine-part build at 1 614 991 bani, one ban less
  returns `no-feasible-build`, the save/confirm flow appends a snapshot with
  all nine exact RON prices, and a 4⁹-combination catalogue reports
  `limit-reached`. A live read-only check against the local catalogue
  returned the same nine evoMAG offers at the recorded prices, total
  1 614 991 bani (16 149.91 RON), with no OpenAI key configured.
- **Snapshot verification.** The saved build carries the exact offer ids and
  integer-bani RON prices in both the stored components and the appended
  `SavedBuildSnapshot`; the price report shows every part `current` against
  the reloaded offers.
- **Checks.** Backend `npm test` passed **381 tests across 75 suites**
  with zero failures or skips. Backend TypeScript and the frontend build
  passed. The six frontend configuration tests passed. Lint reported zero
  errors and two existing warnings. Chromium verified that a budget edit
  clears stale results, that the updated quote saves the repriced
  snapshot, and that candidates returned at the search limit stay usable.
  The live MongoDB integration test verified one persisted snapshot under
  concurrent retries of the same selection.

- Replace the automatic build workflow with structured requirements and the
  optimizer. Recheck selected components, offer freshness, exact bani totals,
  and `engine.checkBuild` before acceptance. Enforce D14 independently of the
  returned scores. Write saved price snapshots through the existing contract.
- Return ranked alternatives for user selection and connect the frontend
  through functional wiring. Revalidate the chosen build before saving.
- Remove the legacy `getRecommendedParts`, `getComponentDetails` and
  `getReplacementComponent` calls, the `integrations/openai/` module, the
  `openai` dependency, and their obsolete configuration and tests after the
  switchover. Verify manual and automatic building with no AI credentials.
  Preserve historical records and their provenance.

## Stage 4 — Refine requirements and ranking

### Stage 4 progress — prompt 1: structured requirements and locked parts

Implemented and verified on 2026-12-08. `POST /api/automatic-builds/select`
now accepts an optional `requirements` object with three fields, validated
against explicit server-owned vocabulary:

- `profile`: one of `gaming`, `workstation`, `office`, `home-theater`.
- `priorities`: a subset, in order, of `price`, `performance`, `quietness`,
  `upgradability`, without duplicates.
- `lockedComponentIds`: catalogue components that must appear in the build.
  In this new-build flow locked parts count toward the budget — they are
  financed by it, never added on top.

A budget-only request is unchanged. Profiles and priorities are validated
labels bound to the signed quote; using a priority in ranking requires
catalogue evidence and is a later prompt in this stage. Until then the
price-first ranking and its reasons are untouched.

**Lock handling.** Locks that can never be honoured are 400 rejections with
per-lock reasons: unknown catalogue ids, components excluded from automatic
selection (archived, unresolved or AI-produced), and two locks for the same
category (the build takes one part per category). A valid lock that merely
cannot be financed is not an error: the search runs, and the response is
`no-feasible-build` with `reasons` explaining the lock — either that the
locked part has no eligible offer (in stock, fresh, priced in RON) or that
builds exist without it but none fit the budget with it. When the same
budget without locks is also infeasible, the response stays a plain
`no-feasible-build`, so lock reasons are never claimed without evidence.

**Quote binding and save verification.** The validated requirements are
bound into the server-signed quote. The save path re-verifies the locked
parts against the selection being saved — a same-category substitution that
keeps the build complete is still refused. Profile and priorities ride
along in the quote for later stages. The optimizer already enforces locks
(Stage 2 contract), and candidate revalidation independently rechecks that
every returned candidate contains each locked part.

### Stage 4 progress — prompt 2: deterministic ranking from priorities

Implemented and verified on 2026-12-08. The optimizer now orders its
feasible candidates by the requested priorities (`requirements.priorities`,
or the profile default when the client sends none) instead of always by
price. Budget, compatibility, offer eligibility, freshness and locks remain
hard constraints — ranking only changes the order of builds that already
pass every check.

**Combination rule.** Priorities apply lexicographically: the best build on
the first priority wins; ties fall to the next priority, then to the exact
integer-bani parts total, then to the stable component-id tie-breakers from
Stage 2. Identical inputs always produce the identical order.

**Evidence map — exactly what supports each priority:**

- `price` — the exact parts total in integer bani, from the same eligible
  offers every other check uses.
- `upgradability` — expansion facts read from the candidate's own component
  records: free RAM slots (motherboard `memorySlots` minus the installed
  kit's `moduleCount`), free M.2 slots (motherboard `m2Slots` minus the
  installed NVMe/M.2 storage parts) and free GPU slots (motherboard
  `gpuSlots` minus the installed GPUs). If any feasible build found lacks
  one of these facts, the search falls back to price for all candidates
  and explains the missing evidence.
- `performance` — **no evidence yet**: the catalogue has no measured
  workload benchmarks. Clock speeds, model names and VRAM are never treated
  as measured performance. The priority is a documented gap: it explains
  itself in `rankingReasons` and falls back to the next priority.
- `quietness` — **no evidence yet**: the catalogue has no measured noise
  data (dBA); fan size and cooler height are geometry, not noise evidence.
  Same gap-and-fallback behavior.

When measured evidence is added to the catalogue, the new factor slots into
`src/domain/builds/buildRanking.ts` without touching the search.

**Profiles.** A profile without explicit priorities maps to defaults:
gaming and workstation to `performance → price`, office to `price`, and
home-theater to `quietness → price`. Explicit priorities always override.
Because `performance` and `quietness` currently lack evidence, **a profile
choice alone leaves the ranking unchanged** (price-first with an
explanation); the vocabulary and mechanism are in place for measured data.

**Limit-stopped searches.** A `limit-reached` response now carries a
server-owned `message` describing the candidates as the best builds found
so far, ranked by the active priorities — never as proof that no better
build exists. The frontend keeps showing them (no UI change in this
prompt).

### Stage 4 prompt 2 evidence

- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **404 tests across 79 suites** with zero failures or skips (up from 392:
  8 optimizer ranking tests, 3 service ranking tests, 1 journey ranking
  test; one existing limit-reached test gained the message assertion).
- **Scenarios covered by tests.** Explicit `['upgradability', 'price']`
  reorders two feasible builds using verified evidence (a 4-slot board with
  2 free RAM slots wins despite costing 20 000 bani more); missing
  expansion facts fall back to price with the gap explanation;
  `performance`/`quietness` explain themselves and never reorder;
  equal-evidence ties fall through to price; the order is identical after
  shuffling the input arrays; all four profile defaults map to the expected
  priorities and leave the price-first order; explicit priorities override
  the profile; limit-reached responses describe the best-found-so-far state
  over the real app.
- **Not in this prompt.** Per-category alternatives with price differences,
  swap suggestions and UI changes remain later Stage 4 work. No UI files
  were modified.

### Stage 4 progress — prompt 3: compatible per-part swaps

Implemented and verified on 2026-12-08. `POST /api/automatic-builds/preview-swaps`
takes a signed quote plus one `category` and previews alternatives for
exactly that part. It is a pure read: no session or build is written, and
saved builds are untouched.

**Request and response.** The quote identifies the candidate; the service
reloads every quoted part from the repositories and re-checks it (catalogue
eligibility, offer ownership, in-stock, freshness, RON price) before
anything is previewed. The response carries the reference part with its
current price, a list of valid alternatives, and a list of excluded
alternatives with concrete reasons and **no quote** — incompatible
projected builds and over-budget swaps are named, never silently dropped.

- Each valid alternative shows the replacement component, its cheapest
  eligible offer (in stock, fresh, RON — the same eligibility rules the
  search uses), the replacement price, the difference in integer bani
  against the **current eligible offer** of the replaced part (negative =
  cheaper), the new projected build total, and a fresh server-signed quote
  carrying the projected build. The projected total uses the current
  reloaded price of every part. Alternatives are ordered by price
  difference, with the stable component-id tie-breaker.
- Every projected build is re-checked end to end: D14/D18 compatibility
  through `engine.checkBuild`, locks preserved, and the original quoted
  budget still enforced.
- **Reference offer changed** (price moved since the quote): the preview
  proceeds with an explicit `referencePriceChanged` block showing both
  amounts; all differences use the current price.
- **Reference offer no longer eligible** (stale, out of stock, gone):
  explicit 400 telling the user to search for builds again. The same
  explicitness applies to quoted offers of the other parts.
- **Locked parts**: a locked category cannot be previewed for replacement
  (explicit 400); previews of other categories keep the locked parts in
  every projected build.
- The alternative's quote reuses the parent quote's session, build id,
  budget and requirements, so saving a chosen alternative flows through the
  existing strict save path unchanged; the build keeps its identity, and
  concurrent/repeat saves stay idempotent.

### Stage 4 prompt 3 evidence

- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **413 tests across 80 suites** with zero failures or skips (up from 404:
  8 `previewSwaps` service tests and 1 end-to-end journey test).
- **Scenarios covered by tests.** Valid swap (price, difference, new total,
  projected references, zero writes); incompatible swap listed with its
  incompatibility reason and no quote; locked part refused and locks
  preserved in other previews; stale reference offer rejected explicitly;
  changed reference price flagged with differences against the current
  price; over-budget alternative excluded with the budget reason;
  alternative without an eligible offer excluded; categories outside the
  build and malformed quotes rejected; over HTTP, the preview runs before
  any save (session still absent), and the alternative's fresh quote saves
  the projected build at the previewed total.
- **Not in this prompt.** Connecting the preview to the automatic-build UI,
  and ordering swap suggestions by the Stage 4 priorities, remain later
  Stage 4 work. No UI files were modified.

### Stage 4 UI evidence

Implemented and verified on 2026-12-08. The automatic-build screen
(`AutoBuildScreen.tsx`) now exposes the Stage 4 requirements and workflows;
the existing design, price-change confirmation and save flow are preserved.

- **Requirements controls.** A usage-profile dropdown (no profile /
  gaming / workstation / office / home-theater), the four ranking priorities
  as checkboxes (sent in the displayed, fixed order), and lock chips for
  locked parts. Changing the budget, profile or priorities clears the
  results; locking a part from a ranked candidate re-runs the search with
  the lock immediately, and removing a chip re-runs it without. Locks are
  marked with a padlock in the part list and are sent as
  `lockedComponentIds`.
- **Ranking evidence.** Every candidate shows its `rankingReasons` under
  "Why this ranking" — the price fact, the upgradability evidence, and the
  documented gaps (performance needs benchmarks, quietness needs measured
  noise data). A `no-feasible-build` response shows the server's lock
  explanations; a `limit-reached` response shows the server's
  best-found-so-far message.
- **Swap preview.** Each part row has "Show alternatives", which calls
  `POST /api/automatic-builds/preview-swaps` for that category and lists
  the compatible substitutions with their price, the difference against the
  current offer in RON (signed), the new build total, and the excluded
  alternatives with their reasons. A changed reference price is shown as a
  note before the alternatives. "Use this alternative" applies the
  alternative's server-signed quote in place: the part row, total and quote
  update, and the existing save flow (with its price-change confirmation
  modal) runs unchanged. Previewing never writes anything.

#### Verification in Chromium (controlled catalogue)

Run against the real Vite dev server and the real Express app backed by an
in-memory controlled catalogue: the verified Stage 1 fixture plus one more
expensive alternative GPU (a valid swap at the verification budget), an
incompatible AM4 CPU and an out-of-stock GPU (both listed as excluded with
reasons). A dev-only control route adjusted one offer price for the
price-change scenario. The harness was puppeteer-core driving the system
Chrome headless; 21/21 checks passed:

- **Budget-only.** Budget 16 249.91 RON → ranked options with the exact
  16 149.91 RON total and the price-first ranking evidence. Budget 1 RON →
  the explicit "No build fits this budget" result.
- **Profile → lock → ranked builds → swap → save.** Gaming profile →
  candidates whose first evidence line explains the performance gap;
  locking the CPU re-runs the search, shows the lock chip and keeps the
  locked part in the ranked build; the GPU swap preview lists the
  alternative at +100.00 RON with the 16 249.91 RON new total and the
  out-of-stock GPU excluded with its reason; applying the swap updates the
  part row and total; saving navigates to the details screen showing
  "Saved parts total: 16 249.91 RON" with the alternative GPU in the
  snapshot; the preview created no session before the save.
- **Price change before save.** After the recommendation, the GPU offer
  drops by 50 RON; saving shows the confirmation modal (was 6 899.99 RON,
  now 6 849.99 RON, new total 16 099.91 RON); confirming saves and the
  snapshot shows 16 099.91 RON.

#### Stage 4 UI checks

- Backend: `npx tsc --noEmit` clean; `npm test` **413/413 across 80
  suites**, zero failures or skips.
- Frontend: configuration tests **6/6**; `npm run build` clean; `npm run
  lint` 0 errors and the 2 pre-existing warnings (both in unrelated
  screens).
- The verification harness (controlled backend, browser script and its
  dependency) was temporary and removed after the run; nothing was written
  to MongoDB and no catalogue data changed.
- **Not in this stage.** Ordering swap suggestions by the Stage 4
  priorities (the preview lists them by price difference), and any broader
  UI redesign, remain future work. Chapter 9 (AI intake with a permanent
  structured fallback) is next.

#### Stage 4 handoff review

- The automatic-build screen now waits for each preview before allowing
  another search, lock change, preview or save. Applying a swap updates
  the retained parts to the prices in the replacement quote and labels
  the ranking reasons as belonging to the original candidate. A rejected
  preview displays the server's instruction to search again along with
  the specific reason.
- The handoff review reran backend TypeScript, all eight focused preview
  tests, all six frontend configuration tests, the frontend build and lint
  (zero errors, two existing warnings). An in-process Express check with a
  controlled catalogue passed for budget-only and no-solution searches,
  profile and lock handling, repriced swaps, snapshot totals, an
  unavailable reference offer, and save-time repricing confirmation.
- Local TCP listeners were denied by the workspace, preventing three
  socket-dependent backend test files from passing. Chromium could not
  start in this workspace, so the 21 browser checks above are the earlier
  run. The follow-up UI changes still need a browser rerun.

#### Independent review corrections

The automatic-build screen grows with long result lists so the first
candidate stays reachable. It sends selected ranking priorities in the order
shown. When expansion evidence is incomplete, the optimizer applies the same
price fallback across the search. Price explanations compare each candidate
with the cheapest feasible build found, even when that build falls outside
the returned shortlist.

Regression tests cover mixed expansion evidence, fallback with a one-result
limit and the price explanation for an upgradability winner. Chromium with a
controlled catalogue and disposable MongoDB verified multiple results at
1,600 and 375 pixels, reverse checkbox selection, locking, a write-free swap
preview, saving the swapped build snapshot, an explicit no-solution result
and save-time price confirmation.

Backend TypeScript passed and the full backend suite passed 415 tests
across 80 suites with zero skips. All six frontend configuration tests and
the production build passed. Frontend lint reported zero errors and two
existing warnings in other screens.

### Stage 4 prompt 1 evidence

- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **392 tests across 76 suites** with zero failures or skips (up from 381:
  8 service tests for requirements and locks, 2 save-path lock tests and 1
  end-to-end journey test with requirements over HTTP).
- **Scenarios covered by tests.** Budget-only behaviour unchanged; supported
  profile and priorities accepted with the same price-first result;
  unsupported profile/priority and duplicate priority rejected naming the
  supported vocabulary; unknown and non-selectable locks rejected; two locks
  for one category rejected; a valid lock honoured in every candidate and
  financed by the budget (an expensive locked CPU succeeds only at the exact
  budget that covers it); a valid lock that prevents feasibility explained
  with reasons while the same budget without locks succeeds; a lock with no
  eligible offer explained; plain `no-feasible-build` preserved when the
  locks are not the cause; save refuses a swapped-out locked part and saves
  a selection that includes it.
- **Not in this prompt.** Priority-based ranking with catalogue evidence,
  per-category alternatives with price differences, and UI changes are later
  Stage 4 prompts. No UI files were modified.

Remaining Stage 4 follow-ups (not blocking): swap suggestions are ordered by
price difference only — ordering them by the requested priorities would need
the same evidence map the ranking uses. Measured benchmark and noise data in
the catalogue would let `performance` and `quietness` reorder builds; the
mechanism is in place in `buildRanking.ts`.

Chapter 9 adds AI intake, clarifying questions and evidence-based
explanations under D10. Chapter 10 uses the same optimizer boundary for
genetic upgrade planning under D17. MCP, a Python bridge and MAPE-K are
outside Chapter 8.
