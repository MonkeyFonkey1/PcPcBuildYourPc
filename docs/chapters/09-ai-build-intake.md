# Chapter 9 — AI build intake

Status — planned. The four Chapter 8 review findings are resolved. Start with Prompt 1.

Read [the repository instructions](../../AGENTS.md), [engineering conventions](../ENGINEERING.md), [architecture](../ARCHITECTURE.md), [decisions](../DECISIONS.md), and [the Chapter 8 brief](08-automatic-selection.md). Work in PcPcBuild on the active development branch. Verify the branch and worktree before editing. The backend is `PCPC_BuildYourPC_Backend-main` and the frontend is `PCPC_BuildYourPc_Frontend-main`.

## Chapter 8 handoff

The [Stage 4 review corrections](08-automatic-selection.md#independent-review-corrections) cover ranking with mixed expansion evidence, correct price comparisons, priority order and reachability of the first recommendation. Keep the Chapter 8 acceptance gates for complete builds, integer-bani budgets, current offers, compatibility, signed quotes and saved snapshots.

## Product scope

The app ships a free-text build request and clarifying questions as a user-facing feature under D10. The structured form remains available at every step and continues to work without provider configuration. AI proposes editable requirements and can explain verified optimizer results. Chapter 8 owns every part choice, compatibility decision, budget check, quote and save.

The supported vocabulary comes from Chapter 8. At writing time it includes `gaming`, `workstation`, `office` and `home-theater`, and the ordered priorities `price`, `performance`, `quietness` and `upgradability`. Preserve the existing meaning of these values. Explain benchmark and measured noise gaps using the selector's evidence. Lock IDs come from parts the user explicitly selects through the existing catalogue flow.

Keep the manual build, structured automatic build and saved build flows available. Chapter 10 genetic upgrade planning, Chapter 11 tester access and public-readiness work, and Chapter 12 visual redesign are separate assignments. Apply the request controls needed by any endpoint added here.

## Prompt 1 — Intake contract and validation

> Implement Chapter 9, Prompt 1 only. Read the brief and verify the Chapter 8 handoff. Define the shared request and response contract for turning free text and clarifying replies into an editable Chapter 8 requirements proposal.
>
> Include distinct outcomes for a ready proposal and a clarification. Allow a positive safe integer budget in RON bani, a supported optional profile and an ordered, duplicate-free list of supported priorities. Reuse the Chapter 8 validation and vocabulary. When budget, currency or an incompatible interpretation requires a choice, return a concise question and preserve confirmed fields on the next turn. Treat a workload outside the supported vocabulary or a request for a particular component as a user preference to clarify or handle through the structured form. Require explicit budget confirmation in the UI when a proposal is applied. Never infer a foreign-currency conversion. Keep session IDs, component IDs, lock ownership, solver controls, prices and quotes out of model-produced requirements.
>
> Bound the amount and length of user text, clarification turns and questions. Define safe outcomes for unavailable intake and invalid provider output. Add focused tests for valid RON and bani inputs, missing or ambiguous budgets, unsupported values, duplicate priorities, oversized inputs and unexpected fields. Keep provider calls, routes and UI work for later prompts. Run the backend suite and typecheck, and record actual results in this brief.

## Prompt 2 — Server-side AI integration

> Implement Chapter 9, Prompt 2 only. Add a narrow configurable provider adapter under `src/integrations/` and an intake service under `src/services/`. Choose one supported path that works with optional free-tier or operator-provided access and document its setup. Leave AI disabled by default. Keep provider credentials on the server. Investigate official ChatGPT sign-in through official documentation only if it is relevant to the selected path. Record what you verified and any open questions. MCP integration is outside this chapter's required scope.
>
> Send the minimum user text and confirmed fields needed for intake. Require structured output and parse it with the Prompt 1 validator before returning data. Treat interaction history and model responses as untrusted. Keep the provider isolated from catalogue access, writes and selection tools. Use a bounded timeout and provide a safe typed outcome for disabled configuration, timeout, provider failure, rate limiting or unusable output. Avoid logging prompt text, conversation content or credentials. Document the provider data flow and retention assumptions without claiming unverified guarantees.
>
> Test the adapter and service with a fake provider. Cover multi-turn clarification, invalid or deceptive output, numeric bounds, disabled configuration, timeout and upstream errors. Run the backend suite and typecheck without live credentials. Keep HTTP and frontend integration for Prompt 3.

## Prompt 3 — App flow and evidence-based explanations

> Implement Chapter 9, Prompt 3 only. Add the intake API through the existing automatic-build route boundary with request size limits, provider call rate limits, validation and the project's standard errors. Keep intake requests read-only. Add a free-text option to the current automatic-build screen with a structured form available throughout. Let users answer clarifying questions and review, correct and explicitly apply the proposed budget, profile and priority order before starting the existing `/api/automatic-builds/select` flow. Preserve confirmed edits, user-managed locks and session handling. Ignore results from superseded requests. The existing preview-swap and save routes still take the selector's signed quotes.
>
> Add an explanation grounded in the selector's ranking reasons and reported evidence gaps. Use deterministic text for factual statements. If AI rephrases verified reasons, derive its facts on the server from the actual selection and limit its response to those facts. Provide the deterministic explanation if the provider is unavailable or the output cannot be verified. Preserve the difference between no feasible build and the best builds found within a search limit. Keep the existing layout and accessible loading, error and empty states.
>
> Test the intake API with a fake provider and cover disabled and failing providers alongside the normal structured flow. Verify that only user-confirmed requirements reach the selector, that review changes take effect, and that incompatible or overpriced builds still receive the existing server outcomes. Run backend checks, frontend tests, build and lint. Record the results.

## Prompt 4 — End-to-end verification and handoff

> Implement Chapter 9, Prompt 4 only. Run an end-to-end browser journey with a controlled catalogue and a simulated provider. Verify free text, a clarifying reply, a user edit, deterministic selection, evidence explanation, optional swap and saving the correct snapshot. Also verify the structured form with no provider key, provider timeout and bad response recovery, no-solution versus search-limit messaging, and quote repricing or invalidation. Exercise the normal app with AI disabled and confirm manual and saved builds still work. If a browser or configured provider cannot run, record the exact limitation and what you verified through HTTP. Keep live provider smoke testing optional and report simulated and live evidence separately.
>
> Update this brief, the documentation checkpoint, setup instructions and architecture as needed. Record the chosen provider access path, outcome of any sign-in investigation, test commands, actual counts, gaps and what Chapter 10 will cover. Leave the chapter pending owner review. Preserve unrelated work and keep later chapters out of the change.
