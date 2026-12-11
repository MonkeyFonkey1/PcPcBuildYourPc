# Chapter 10 — Genetic upgrade planning

Status — planned. Start with Prompt 1.

Read [the repository instructions](../../AGENTS.md), [engineering conventions](../ENGINEERING.md), [architecture](../ARCHITECTURE.md), [decisions](../DECISIONS.md), and the briefs for [saved builds](07-manual-and-saved-builds.md), [automatic selection](08-automatic-selection.md) and [AI intake](09-ai-build-intake.md). Verify the active branch and preserve unrelated work. Run one prompt at a time and record its actual checks here.

## Product scope

**Plan my upgrade** starts from a saved PC. The user enters an upgrade budget, locks the parts they want to keep and chooses ordered priorities. The genetic solver searches compatible combinations of replacements across the saved build. Each plan shows what to keep, what to buy, the purchase total and what the evidence supports. The first release previews upgrades of existing part positions. Planning leaves the original saved build and its snapshots intact.

Follow D02, D05, D09, D11, D13, D14, D15, D17 and D18. Chapter 8 remains the deterministic selector for new PCs. The genetic solver is the production search for this upgrade feature. The deterministic baseline measures how it performs on the same problem. AI intake, MAPE-K, a Python bridge, new benchmark imports, public-account work and visual redesign fall outside this chapter.

- The upgrade budget is a positive safe integer in RON bani. Sum fresh, in-stock RON offers for the parts to buy. Retained parts add no purchase cost and can remain in the build without a current offer. Keep saved prices as historical context. Leave resale proceeds, shipping and assembly outside the budget.
- Every candidate represents the resulting complete PC. Validate the entire combination with the shared compatibility engine. Incompatible results and blocking unknowns exclude a plan, including when a retained part causes them. Keep D18 deferrals active.
- Use stable identities for saved positions, even when a build contains several drives or fans. Respect locks and preserve quantities. Report missing catalogue references, incomplete saved builds and unverifiable specs clearly. Historical builds without snapshots must remain readable using the Chapter 7 contracts.

## Prompt 1 — Upgrade contract and feasibility

> Implement Chapter 10, Prompt 1 only. Read the brief and inspect the Chapter 8 optimizer contract, Chapter 7 saved build and snapshot types, money helpers, offer freshness rules and compatibility engine. Define a typed upgrade input and output within the shared D11 optimizer boundary. Preserve the existing new-build contract for current callers. Represent retained parts and purchases explicitly, including for repeated part categories. Reuse shared validated catalogue, offer, ranking and money types where their semantics fit.
>
> Define and test pure rules for validating a complete resulting build, retaining locked parts, exact purchase totals and unsupported input. Require at least one actual replacement in a returned plan. Define outcomes for invalid input, no feasible upgrade established by the available evidence, and a search that stopped without proof. Use a small controlled fixture with a compatible two-part upgrade and a cheaper but incompatible combination. Include retained parts without eligible offers, stale or foreign-currency purchase offers, exact budget limits, unavailable saved references, legacy snapshots and blocking compatibility unknowns. Keep service, HTTP, UI and genetic search work for later prompts.

## Prompt 2 — Genetic solver and deterministic baseline

> Implement Chapter 10, Prompt 2 only. Build the production upgrade solver in TypeScript as pure domain code. Use explicit seeded randomness and bounded candidate evaluations. Document how the solver represents retained parts and replacements, initializes the population, selects parents, crosses candidates and mutates them. Filter invalid candidates through Prompt 1's rules before retention. Return a bounded, deduplicated and stably ranked shortlist with the actual number of evaluations and an honest search status.
>
> Rank from evidence such as verified purchase prices and comparable expansion facts. Show fallback reasons for missing benchmarks, noise measurements or incomplete comparisons. Apply a consistent ordering across the whole result set. A genetic search with no winner is inconclusive unless a separate sound check establishes infeasibility.
>
> Add a pure deterministic baseline using the same normalized cases, feasibility rules and ranking objective. Use an exhaustive comparison on a tiny fixture where the answer is known. Add tests for seed repeatability, capped evaluations, locks, linked two-part replacements, invalid offspring, duplicate plans and search exhaustion. Keep provider code, web routes and persistence outside the solver.

## Prompt 3 — Upgrade API and saved-build screen

> Implement Chapter 10, Prompt 3 only. Add an upgrade preview for a specific saved build through the established session and build boundary. Validate the request, confirm access to that saved build and resolve the selected positions against it. Load current eligible offers through the existing catalogue repositories. Accept structured budget, locks and priorities. Keep search limits and seed policy under server control and divide work so a request remains bounded.
>
> After solving, independently revalidate the whole resulting PC, locked positions, exact offer-to-part relationships, freshness, availability and purchase total before returning any recommendation. Report cases where the baseline build or a plan cannot be assessed. Keep the preview read-only. Add **Plan my upgrade** to saved-build details with keep and buy lists, the purchase total, evidence and clear empty, error and search-limit states. Use structured input and the existing design. Verify the browser and API work with AI disabled and confirm saved build history is preserved.

## Prompt 4 — End-to-end verification and reproducible comparison

> Implement Chapter 10, Prompt 4 only. Run the real saved-build-to-upgrade browser journey against a controlled catalogue. Cover a compatible multi-part upgrade, a lock that prevents a combination, an exact budget, an unavailable or stale offer, an incompatible proposal rejected in server revalidation, an inconclusive search and a saved build with legacy or missing price history. Check that the saved record and original snapshot remain intact. Run backend checks, frontend tests, build and lint. Record actual results and environment limits.
>
> Record a reproducible genetic-versus-deterministic comparison using the same normalized inputs, scored objective, eligibility rules and evaluation cap where the methods can share one. Save the fixture identity, seeds, configuration, commands, number of evaluations, feasible rates, best validated scores and runtimes. Report ties, failures and data gaps. Keep the baseline comparison modest and leave formal research for the separate university phase. Update the chapter checkpoint, setup instructions and architecture where affected. Leave owner review pending.
