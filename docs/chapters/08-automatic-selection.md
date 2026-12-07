# Chapter 8 — Automatic selection

Status: Stage 1 verified on 2026-12-07 under the current compatibility policy. Stage 2 is next.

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

- Define the normalized contract: catalogue snapshot, eligible offers,
  budget, requirements and constraints in. Ranked build candidates and their
  evidence out. Keep MongoDB, HTTP and provider calls outside the domain.
- Implement deterministic, budget-bounded search with backtracking and stable
  tie-breaking. Compare results with exhaustive enumeration on small test
  catalogues. Distinguish an exhausted search that found no feasible build
  from a search that stopped at a limit.
- Use evidence for scores. Unsupported performance or comfort claims stay
  unknown. Test feasible and impossible budgets, missing evidence, blocking
  compatibility results, search limits and equal-score ordering.

## Stage 3 — Switch the service and API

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

- Finish usage profiles, priorities and locked-part behavior. Show
  compatible per-category alternatives with their price difference in RON
  and the evidence behind the ranking.
- Document scoring, trade-offs and coverage limits. Verify complete builds,
  no-solution handling, stale offers and backend validation through the API.

Chapter 9 adds AI intake, clarifying questions and evidence-based
explanations under D10. Chapter 10 uses the same optimizer boundary for
genetic upgrade planning under D17. MCP, a Python bridge and MAPE-K are
outside Chapter 8.
