# Chapter 8 — Automatic selection

Status: planned. Stage 1 is next.

Deliver automatic PC builds from structured requirements and a sourced
catalogue. The selector ranks complete builds under an integer-bani RON
budget. The backend verifies compatibility, availability and totals before
accepting a build. See [D05, D09, D11, D13, D14 and D16](../DECISIONS.md).

## Stage 1 — Prove the catalogue can support one complete build

- Start with one motherboard and evidence of the firmware installed on the
  actual board or shipped for the exact offer. Establish CPU support for that
  firmware. A generic CPU support list cannot establish the installed version.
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
