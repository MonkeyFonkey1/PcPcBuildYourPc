# Resume PcPcBuild

Use this page to pick up the project in a new chat. The [documentation index](README.md) records completed chapters and evidence. The [roadmap](ROADMAP.md) records upcoming work. The [accepted decisions](DECISIONS.md) govern product behavior.

## Where to resume

| Item | Current state |
| --- | --- |
| Development branch | `aftermarket` is the implementation branch. `design/pastel-neumorphism` is separate design work. Check the actual branch and worktree before editing. |
| Last completed local workflow | [Chapter 9](chapters/09-ai-build-intake.md), optional Sign in with ChatGPT, editable AI intake, and a structured fallback. The owner reported the local workflow working. Agent-run OAuth and inference checks used a simulated provider. |
| Next implementation | [Chapter 10, Prompt 1](chapters/10-upgrade-planning.md#prompt-1--upgrade-contract-and-feasibility), the pure upgrade contract and feasibility rules. Prompt 2 implements the genetic solver, Prompt 3 wires the API and saved-build UI, and Prompt 4 verifies the workflow and compares the solver with a deterministic baseline. |
| Approved follow-up with scheduling open | [Specialist workloads, price-tier comparisons and web review of a selected build](chapters/09-ai-build-intake.md#planned-specialist-recommendations). It has a product brief and no implementation checkpoint. |
| Deferred work | Ollama remains an optional later provider. Public access controls, readiness and deployment are Chapter 11. Visual redesign is Chapter 12. Release verification is Chapter 13. MAPE-K, a Python bridge and formal research experiments belong to the separate university phase. |

## How the app works today

- **Manual builds** use independent sessions and drafts. The common engine validates compatible choices, the server computes totals and saved builds retain price snapshots. Save history and current prices have separate meanings. Draft cleanup preserves saved builds and historical records. [Chapter 7](chapters/07-manual-and-saved-builds.md)
- **Automatic Build** selects complete new PCs deterministically from the reviewed catalogue and eligible offers. It returns ranked options with signed quotes. Swap previews and saving recheck constraints. An inconclusive search and a proven lack of feasible builds have separate outcomes. [Chapter 8](chapters/08-automatic-selection.md)
- **ChatGPT intake** interprets free text into budget, profile and ordered priorities. The user applies the proposal and then starts the same deterministic selector. ChatGPT plan consent is separate from build sessions. Quote explanations use server facts. The current intake supports the structured vocabulary in Chapter 9. [Local setup](../README.md#optional-chatgpt-intake) · [Chapter 9 contract](chapters/09-ai-build-intake.md#prompt-1--intake-contract-and-validation)
- **Plan my upgrade** will use the genetic solver for actual upgrade planning from a saved PC. It must keep locked parts, check the complete resulting PC and charge only for parts to buy using fresh in-stock RON offers. The preview preserves the original and its snapshots. The reproducible deterministic baseline is part of the school comparison. [Chapter 10](chapters/10-upgrade-planning.md)
- **Future Automatic Build extension** will interpret niche workloads, including local AI hosting, and turn needs like context length and simultaneous users into confirmed requirements. It will compare lower-cost and premium candidates, explaining the trade-offs supported by data. After the user reviews a build, an optional web report will cite official specs, independent tests and community reports with their limits. The optimizer and backend retain responsibility for selection, compatibility and prices. [Planned flow and acceptance checks](chapters/09-ai-build-intake.md#planned-specialist-recommendations)

## Where to work and verify

- Backend lives in [PCPC_BuildYourPC_Backend-main](../PCPC_BuildYourPC_Backend-main/package.json). The [compatibility engine](../PCPC_BuildYourPC_Backend-main/src/domain/compatibility/engine.ts), [optimizer contract](../PCPC_BuildYourPC_Backend-main/src/domain/builds/optimizerContract.ts), [automatic selection service](../PCPC_BuildYourPC_Backend-main/src/services/autoSelectService.ts) and [saved-build service](../PCPC_BuildYourPC_Backend-main/src/services/sessionBuildsService.ts) are the main starting points for Chapter 10.
- Frontend lives in [PCPC_BuildYourPc_Frontend-main](../PCPC_BuildYourPc_Frontend-main/package.json). The [setup guide](../README.md) covers local startup and environment variables. Keep real credentials out of Git and use disposable data for tests.
- MongoDB holds the live catalogue. Git holds the code, manifest and recorded examples. [Catalogue workflow](chapters/05-import-and-review.md) explains staging, review and refresh. [The dated demo fixture](../PCPC_BuildYourPC_Backend-main/tests/fixtures/stage1DemoBuild.json) gives repeatable test data. Current availability, prices and catalogue coverage depend on the database actually in use.
- The latest recorded Chapter 9 browser run passed 6/6 checks with AI off and 27/27 with simulated OAuth and inference. Backend typecheck passed and the suite recorded 494 passes and 13 MongoDB-dependent skips. Frontend configuration tests and build passed, with two existing lint warnings. The two optional browser harness files, `journey-ch9.ts` and `journey-ch9-env.ts`, were present locally and untracked when this handoff was written. Preserve them in a future commit if a clean checkout should reproduce the browser run. [Evidence and commands](chapters/09-ai-build-intake.md#prompt-4-evidence)
- Keep the shared constraints in view. Use sourced specs, explicit RON bani and the common compatibility engine. Blocking unknowns prevent automatic selection. BIOS support and cooler-to-RAM height remain deferred under D18. Performance and quietness claims require appropriate measured evidence. [Accepted decisions](DECISIONS.md)

## Prompt to paste into a new chat

> Continue PcPcBuild from the repository documentation. Read AGENTS.md, docs/HANDOFF.md, docs/DECISIONS.md and docs/chapters/10-upgrade-planning.md. Verify the branch and existing work. Start Chapter 10 Prompt 1 only if the worktree and checkpoint still show it as the next unfinished prompt. Preserve unrelated work and report actual checks and remaining gaps. Update the chapter evidence and handoff before ending the task.

## Keep the handoff current

At the end of each work unit, record the implementation and test evidence in its chapter brief. Update the index and this handoff when the next prompt or project checkpoint changes. Record new approved product choices in the decisions file or the relevant linked brief. Keep plans separate from delivered behavior. Put setup changes in the root README and test-specific reproduction steps in the relevant chapter. Record commits, the branch used and any untracked files needed to reproduce work when that information affects the handoff.
