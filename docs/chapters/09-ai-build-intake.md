# Chapter 9 — AI build intake

Status — Prompts 1–4 complete for the local workflow. Prompt 4 was verified in Chromium with a simulated provider on 2026-12-11. The owner reports that the local flow works. Agent-run OAuth and inference checks used a simulated provider.

Read [the repository instructions](../../AGENTS.md), [engineering conventions](../ENGINEERING.md), [architecture](../ARCHITECTURE.md), [decisions](../DECISIONS.md), and [the Chapter 8 brief](08-automatic-selection.md). Work in PcPcBuild on the active development branch. Verify the branch and worktree before editing. The backend is `PCPC_BuildYourPC_Backend-main` and the frontend is `PCPC_BuildYourPc_Frontend-main`.

## Chapter 8 handoff

The [Stage 4 review corrections](08-automatic-selection.md#independent-review-corrections) cover ranking with mixed expansion evidence, correct price comparisons, priority order and reachability of the first recommendation. Keep the Chapter 8 acceptance gates for complete builds, integer-bani budgets, current offers, compatibility, signed quotes and saved snapshots.

## Product scope

The app ships a free-text build request and clarifying questions as a user-facing feature under D10. The structured form remains available at every step and continues to work without provider configuration. AI proposes editable requirements and can explain verified optimizer results. Chapter 8 owns every part choice, compatibility decision, budget check, quote and save.

The supported vocabulary comes from Chapter 8. At writing time it includes `gaming`, `workstation`, `office` and `home-theater`, and the ordered priorities `price`, `performance`, `quietness` and `upgradability`. Preserve the existing meaning of these values. Explain benchmark and measured noise gaps using the selector's evidence. Lock IDs come from parts the user explicitly selects through the existing catalogue flow.

Keep the manual build, structured automatic build and saved build flows available. Chapter 10 genetic upgrade planning, Chapter 11 tester access and public-readiness work, and Chapter 12 visual redesign are separate assignments. Apply the request controls needed by any endpoint added here.

### Planned specialist recommendations

This owner-approved follow-up extends Automatic Build. Its implementation and acceptance checks are separate from the completed Chapter 9 intake flow and the Chapter 10 upgrade solver.

1. **Clarify the workload.** Ask only questions that can change the recommendation. For a local AI host, ask which models and sizes need to run, the expected context length and concurrent users, whether the machine serves requests or also trains or fine-tunes models, and any software or runtime requirements. Separate hard requirements from preferences. Show an editable summary for the user to confirm before selection. Extend the structured form and validated requirements so the same constraints work with AI disabled.
2. **Compare viable options within the ceiling.** Show a lower-cost build that meets the confirmed needs and premium alternatives when the catalogue supports them. State what the extra cost buys, which trade-offs matter for that workload, and where the builds differ without affecting the user's goal. Include exact purchase totals and differences from the quote. Compare measured results only when the workloads and test conditions are comparable. If evidence is limited, identify the gap and say what the comparison can establish.
3. **Review the selected build online.** After the user reviews a candidate, let them request a sourced report for that exact quote and workload. Use manufacturer documentation for physical and electrical specifications, independent measurements for performance and noise, and clearly labeled community reports for recurring practical issues. Match the exact part variant, link each material claim to its source, record dates and relevant test conditions, and surface conflicts and missing evidence. Provide a verdict with supported findings, caveats or an inconclusive result. A swap or repriced quote requires checking which conclusions still apply.

The optimizer continues to choose parts. The server validates compatibility and the budget using the existing catalogue and offer rules. The research report cannot change catalogue records, purchase totals or the selected build. Treat web content and model output as untrusted under D08. A user who wants a different part chooses a server-verified alternative and the app revalidates the resulting build. Verified benchmark or specification data can feed the selector through the reviewed catalogue workflow.

Verify the extension with a specialist request, a cheaper option that meets the user's needs, a justified premium alternative, and research examples with conflicting or missing evidence. Keep structured selection and saving available when research is unavailable.

### Provider decision

Start with **Sign in with ChatGPT and explicit ChatGPT plan consent**, for the local demo. The connection enables AI intake for the consenting user. App sessions and saved builds retain their existing identity and lifecycle. The documented local OAuth flow and the public-hosting enrollment process have different requirements. Verify local eligibility and live inference separately from public deployment. [Local integration guide](https://developers.openai.com/siwc/token-sharing-open-source) · [Plan consent and usage](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) · [Hosted integration registration](https://developers.openai.com/siwc/request-client-id)

- [ ] **Later — add Ollama local** as a second provider using the same intake service and validator. Keep this as a backlog item. Provider registration and UI choices should reflect providers that are actually available.

## Prompt 1 — Intake contract and validation

> Implement Chapter 9, Prompt 1 only. Read the brief and verify the Chapter 8 handoff. Define the shared request and response contract for turning free text and clarifying replies into an editable Chapter 8 requirements proposal.
>
> Include distinct outcomes for a ready proposal and a clarification. Allow a positive safe integer budget in RON bani, a supported optional profile and an ordered, duplicate-free list of supported priorities. Reuse the Chapter 8 validation and vocabulary. When budget, currency or an incompatible interpretation requires a choice, return a concise question and preserve confirmed fields on the next turn. Treat a workload outside the supported vocabulary or a request for a particular component as a user preference to clarify or handle through the structured form. Require explicit budget confirmation in the UI when a proposal is applied. Never infer a foreign-currency conversion. Keep session IDs, component IDs, lock ownership, solver controls, prices and quotes out of model-produced requirements.
>
> Bound the amount and length of user text, clarification turns and questions. Define safe outcomes for unavailable intake and invalid provider output. Add focused tests for valid RON and bani inputs, missing or ambiguous budgets, unsupported values, duplicate priorities, oversized inputs and unexpected fields. Keep provider calls, routes and UI work for later prompts. Run the backend suite and typecheck, and record actual results in this brief.

### Prompt 1 evidence

Implemented and verified on 2026-12-08.

- **Contract module.** `src/domain/ai/intakeContract.ts` (pure domain, no
  I/O) defines the shared shapes and validators:
  - `AiIntakeRequest` — bounded free text (`message`, at most 1 000
    characters), the confirmed fields echoed from earlier turns
    (`AiConfirmedIntake`: budget in positive integer RON bani, an explicit
    `budgetConfirmed` flag, supported profile and ordered duplicate-free
    priorities), and at most 3 clarification answers of at most 500
    characters each. Follow-up requests carry a server-issued
    `continuationId`. The service holds the turn count.
  - `AiRequirementsProposal` — exactly what the Chapter 8 screen can edit:
    `budgetBani`, optional `profile`, optional ordered `priorities`. Any
    other field is rejected: session ids, component ids, locks, prices,
    quotes, solver controls and currency fields are unexpected fields, never
    ignored.
  - `AiIntakeOutcome` — `ready` (valid proposal, always with
    `requiresBudgetConfirmation: true`, so the UI must confirm the budget
    explicitly before it reaches the selector), `clarification` (1–3
    questions of at most 300 characters, the preserved confirmed fields
    and the next continuation ID), `unavailable` (disabled configuration)
    and `failed` (typed
    reasons: timeout, rate limiting, provider error, invalid provider
    output, clarification exhausted). No foreign-currency conversion exists
    anywhere in the contract.
  - `validateAiIntakeRequest`, `validateConfirmedIntake`,
    `validateRequirementsProposal` and `validateProviderIntakeOutcome` —
    the last one is the boundary the Prompt 2 provider adapter must push
    model output through; provider output cannot claim `failed` or
    `unavailable` statuses itself.
- **Vocabulary reuse.** The supported profiles and their default priorities
  moved from the selection service to
  `src/domain/builds/usageProfiles.ts` so intake validates the same labels
  without a service-layer dependency; `autoSelectService` re-exports them,
  so the Chapter 8 schema and screen are unchanged.
- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **430 tests across 83 suites** with zero failures or skips (up from 415:
  15 contract tests covering valid RON and bani inputs, missing and
  non-integer budgets, unsupported profiles and priorities, duplicate
  priorities, oversized messages, answers and questions, too many turns,
  and unexpected fields including session ids, locks, prices, quotes and
  solver controls on requests, proposals and provider outcomes).
- **Not in this prompt.** No provider integration, no HTTP route, no UI:
  the intake service, provider adapter and app flow are Prompts 2 and 3.

## Prompt 2 — Server-side AI integration

> Implement Chapter 9, Prompt 2 only. Use the official Sign in with ChatGPT flow for the local demo and obtain separate consent to use the signed-in user's plan. Build the OAuth and inference integration under `src/integrations/` and the intake workflow under `src/services/`. Check the linked official guides for local eligibility, supported models and the Responses API preview constraints. Use the public Responses API with the authorized OAuth credential. Validate the callback and granted permissions and handle expiry, revocation and reconnection. Keep access and refresh tokens server-side, tied to the connection that granted consent. Leave AI off until configured and authorized. Keep the ChatGPT connection separate from app sign-in, and scope the initial implementation to supported local use.
>
> Keep OAuth, model selection and provider transport inside the ChatGPT integration. The intake service depends on a small interface that accepts the normalized intake request and returns untrusted output. The same service validates output and maps failures for any provider. A future Ollama adapter must be able to use that interface without inheriting OAuth or changing the intake contract, optimizer or app flow. Leave Ollama on the backlog with no placeholder provider to select or call.
>
> Send the minimum user text and confirmed fields needed for intake. Require structured output and parse it with the Prompt 1 validator before returning data. Treat interaction history and model responses as untrusted. Keep the provider isolated from catalogue access, writes and selection tools. Use a bounded timeout and provide a safe typed outcome for disabled configuration, timeout, provider failure, rate limiting or unusable output. Avoid logging prompt text, conversation content or credentials. Document the provider data flow and retention assumptions without claiming unverified guarantees.
>
> Test the adapter and service with simulated OAuth and provider responses. Cover missing or declined plan consent, expired and revoked connections, multi-turn clarification, invalid output, disabled configuration, timeout and usage limits. Run the backend suite and typecheck without live credentials. If the owner can authorize a local connection, document a minimal smoke check that confirms a completed inference with plan consent. Record simulated and live evidence separately. If official access is unavailable, state the blocker and keep the structured fallback available. Keep browser routes and frontend wiring for Prompt 3.

### Prompt 2 evidence

Implemented and verified on 2026-12-10, entirely against simulated OAuth and
provider responses — no live credentials were used or stored.

- **Official docs verified before implementation.** The six pages of the
  local integration guide were read via their markdown versions:
  [overview](https://developers.openai.com/siwc/token-sharing-open-source),
  [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in),
  [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference),
  [token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference),
  [errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
  and [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations),
  plus the plan-consent help article. Key facts used: dynamic client
  registration (`client_id=dynamic_agent_client` first time, issued client id
  reused afterwards), a stable `ext_agent_host_id` (`urn:uuid:` form),
  loopback redirect on `127.0.0.1` with state + nonce + PKCE (S256),
  form-encoded token exchange with no client secret, ID-token validation
  against OpenAI's published JWKS, granted scope `chatgpt.tokens.use.direct`
  as the plan-usage permission, `POST https://api.openai.com/v1/responses`
  with `store: false` and `stream: true` read through `response.completed`, one-hour access tokens with rotating 30-day refresh tokens, and the
  documented terminal refresh error codes. The hosted commercial path
  (`/siwc/request-client-id`) is a different registration and is **not** used
  here.
- **Integration layer** (`src/integrations/chatgpt/`, no Express or Mongoose
  types):
  - `oauthClient.ts` — authorize URL construction (scope set `openid
    profile email offline_access resource.invoke chatgpt.tokens.use.direct`),
    PKCE/state/nonce/host-id generation, callback validation (state match,
    `error=access_denied` surfaced without exchange), code exchange and
    refresh, RS256 ID-token signature verification against the JWKS
    (resolved through OpenAI's discovery document) with issuer, audience,
    expiry and nonce checks, and classification of terminal refresh errors.
  - `responsesClient.ts` — public Responses API transport: `store: false`,
    `stream: true`, SSE parsing through `response.completed`, bounded
    timeout, `subscription_sharing_usage_limit_exceeded` mapped to a typed
    rate-limit failure, pre-stream admission failures (401/403/429/503 with
    `detail` bodies) mapped to typed failures, and the account model catalog
    (`GET /v1/models`).
  - `connectionStore.ts` — server-side credential records (one per issued
    client id and verified subject) persisted atomically with owner-only
    `0600` permissions; tokens never leave the server.
  - `connection.ts` — connection lifecycle: stable `ext_agent_host_id`
    persisted next to the credential file, sign-in start/complete with
    issued-client-id handling, access-token refresh with rotating refresh
    token, removal of revoked credentials on terminal refresh errors, status
    and disconnect. The ChatGPT connection is a separate entity from app
    sessions and saved builds.
  - `chatgptIntakeAdapter.ts` — implements the provider seam: availability
    probe (model configured, connected, plan consent granted), minimum
    intake payload (user free text, confirmed fields, clarification answers;
    no conversation history, no catalogue data), structured-output
    instructions that define the JSON envelope and forbid currency
    conversion, and mapping of transport failures to typed results.
- **Service layer**:
  - `src/services/aiIntakeProvider.ts` — the provider seam: a small
    interface taking the normalized `AiIntakeRequest` and returning either
    untrusted raw output or a safe typed outcome. A future Ollama adapter
    can implement it without inheriting OAuth. Ollama stays a backlog item;
    no placeholder provider exists.
  - `src/services/aiIntakeService.ts` — intake workflow: validates the
    caller request first, returns a typed `unavailable` outcome when
    disabled or when the provider is not connected or lacks plan consent,
    enforces a limit of three rounds of questions per continuation and
    accepts the final reply before deciding whether it can produce a
    proposal. It parses output through `validateProviderIntakeOutcome`,
    preserves confirmed fields in the proposal and maps transport failures
    to safe typed outcomes. Prompt text, model output and credentials are
    kept out of logs.
- **Configuration** (`src/config/env.ts`): `AI_INTAKE_ENABLED` (default
  **off**), `CHATGPT_CREDENTIALS_PATH` (default `.runtime/
chatgpt-credentials.json`), `CHATGPT_MODEL` (unset; intake reports
  unavailable until the owner sets a model available to their account),
  `CHATGPT_INFERENCE_TIMEOUT_MS` (default 60 000). AI stays off until
  enabled and the owner completes sign-in with plan consent.
- **Retention and data-flow assumptions.** Credentials and the host id live
  only in the configured local credential file, written atomically with
  owner-only permissions. Model input is limited to the current turn's free
  text, the server-tracked confirmed fields and clarification answers;
  Responses requests are sent with `store: false`, so no conversation
  storage is claimed or relied upon. Nothing in this implementation claims
  unverified guarantees about OpenAI-side retention.
- **Simulated test evidence.** New suites: `tests/chatgptOauth.test.ts`
  (21 tests: PKCE, authorize URL, callback validation, form-encoded exchange
  without a client secret, refresh, JWKS-backed ID-token signature/issuer/
  audience/expiry/nonce checks), `tests/chatgptResponses.test.ts` (8 tests:
  request shape with `store:false`/`stream:true`, missing `response.completed`,
  usage-limit and structured stream errors, pre-stream 429/401/403, timeout,
  model catalog), `tests/chatgptConnection.test.ts` (10 tests: host-id
  persistence, full simulated sign-in storing the issued client id and a
  0600 credential file, declined plan consent kept as a sign-in-only
  connection, state mismatch, missing issued client id, `access_denied`,
  refresh with rotation, revocation clearing credentials, not-connected,
  disconnect), `tests/chatgptIntakeAdapter.test.ts` (7 tests: unavailable
  for missing model/connection/declined consent, minimum payload with
  structured-output instructions, rate-limit and admission-failure mapping,
  reconnection after revocation) and `tests/aiIntakeService.test.ts` (8
  tests: disabled off-switch, request validation first, unavailable without
  sending user text, typed failure mapping, ready proposal with forced
  budget confirmation, deceptive output rejection, multi-turn clarification
  with server-tracked confirmed fields and turn counting, clarification
  exhausted). Config coverage extended in `tests/config.test.ts` (4 tests).
- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **487 tests across 97 suites** with zero failures or skips (up from 430).
- **Live smoke check (owner-run).** To confirm a completed inference with
  plan consent on this machine: set `AI_INTAKE_ENABLED=true` and
  `CHATGPT_MODEL=<slug from your account's catalog>` in the backend `.env`,
  start the backend and complete the sign-in flow in Automatic Build
  (the flow opens `https://auth.openai.com/api/accounts/
authorize` in the browser and returns to the loopback callback), then run
  one intake request and confirm a `ready` or `clarification` outcome. This
  was verified with simulated traffic by the agent. The owner later
  reported that the local flow works. The structured form is available
  throughout.
- **Not in this prompt.** No HTTP routes, no frontend wiring, no UI: the
  connection controls and the intake API are Prompt 3. No Ollama adapter and
  no placeholder provider.

### Independent review corrections

- Continuations are short-lived and rotated after each successful turn. The
  service rejects replay and client-supplied turn counters, attaches the
  pending questions to their answers and preserves confirmed fields.
- The connection manager checks plan consent after token refresh, serializes
  credential operations for the local app and blocks an in-flight refresh
  from authorizing intake after disconnect. Disconnect clears local tokens,
  attempts remote revocation and preserves the registration for reconnect.
  An explicit reconnect can request plan consent again.
- The default backend `.runtime/` directory is ignored by Git. Keep any
  custom credential path outside versioned directories. Provider diagnostics
  stay out of user-facing intake errors.
- Verification after these corrections passed backend TypeScript and all
  489 tests across 97 suites with zero skips. OAuth, consent and revocation
  were tested with simulated responses. Live authorization remains pending.

## Prompt 3 — App flow and evidence-based explanations

> Implement Chapter 9, Prompt 3 only. Add the intake API through the existing automatic-build route boundary with request size limits, provider call rate limits, validation and the project's standard errors. Keep intake requests read-only. Add a free-text option to the current automatic-build screen with a structured form available throughout. Let users answer clarifying questions and review, correct and explicitly apply the proposed budget, profile and priority order before starting the existing `/api/automatic-builds/select` flow. Preserve confirmed edits, user-managed locks and session handling. Ignore results from superseded requests. The existing preview-swap and save routes still take the selector's signed quotes.
>
> Reuse one intake service and one connection manager for the local app process. Pass the latest continuation ID with each clarification reply and discard it when the user restarts intake. Keep the connect, status, disconnect and intake routes restricted to the local owner flow. Wire explicit plan re-consent through `startAuthorization({ requestPlanConsent: true })`. When disconnect returns `remoteRevocationConfirmed: false`, show that local access ended and link to ChatGPT settings to finish disconnecting. App sessions and saved builds remain accessible throughout.
>
> Add an explanation grounded in the selector's ranking reasons and reported evidence gaps. Use deterministic text for factual statements. If AI rephrases verified reasons, derive its facts on the server from the actual selection and limit its response to those facts. Provide the deterministic explanation if the provider is unavailable or the output cannot be verified. Preserve the difference between no feasible build and the best builds found within a search limit. Keep the existing layout and accessible loading, error and empty states.
>
> Test the intake API with a fake provider and cover disabled and failing providers alongside the normal structured flow. Verify that only user-confirmed requirements reach the selector, that review changes take effect, and that incompatible or overpriced builds still receive the existing server outcomes. Run backend checks, frontend tests, build and lint. Record the results.

### Prompt 3 evidence

Implemented and verified on 2026-12-10. All provider-dependent behaviour is
tested against fakes; no live credentials were used.

- **Intake API.** `POST /api/ai-intake` (`src/routes/aiIntakeRoute.ts`,
  `src/controllers/aiIntakeController.ts`, `src/schemas/aiIntakeSchema.ts`):
  the request mirrors the Prompt 1 contract (bounded free text, confirmed
  fields, clarification answers, the server-issued continuation ID) and is
  re-validated by the Prompt 1 validators in the service. Provider-bound
  calls share a local-plan limit of 10 per minute at the route boundary
  (`src/services/providerRateLimiter.ts`), returning 429 with a
  use-the-structured-form message. The endpoint is read-only: it never
  touches sessions, saved builds, the catalogue or the selector, and the
  response is always one of the Prompt 1 safe typed outcomes. Runtime wiring
  (`src/services/aiIntakeRuntime.ts`) constructs the ChatGPT connection, the
  intake provider and the intake service lazily
  from configuration; AI stays off unless `AI_INTAKE_ENABLED` is true.
- **ChatGPT connection routes.** `GET /api/chatgpt/status`,
  `POST /api/chatgpt/connect`, `GET /auth/callback`,
  `POST /api/chatgpt/disconnect`
  (`src/routes/chatGptConnectionRoute.ts`,
  `src/controllers/chatGptConnectionController.ts`). Status reports
  `aiIntakeEnabled`, `connected`, `planUsageEnabled`, `modelConfigured`,
  `ready` and a plain-language message; no token value is ever sent or
  accepted. Connect returns the loopback authorization URL. The OAuth
  callback uses the same `http://127.0.0.1:<port>/auth/callback` in the
  authorization request and on the server. It completes sign-in server-side
  and redirects the browser to
  `/auto-build?chatgpt=connected|plan-consent-declined|disabled|error` — a
  short status flag. These routes require a loopback connection and host,
  and browser calls use an allowed local frontend origin. Explicit re-consent
  reuses the saved registration and requests consent again. Disconnect
  reports whether remote revocation was confirmed. App sessions and saved
  builds remain accessible. The credential file lives under `.runtime/`
  (git-ignored), written atomically with `0600` permissions.
- **Explanation.** `POST /api/automatic-builds/explain`
  (`src/controllers/aiExplanationController.ts`,
  `src/services/aiExplanationService.ts`) explains a quoted candidate from
  server-owned facts only: the signed quote's parts and prices plus the
  catalogue records they refer to, reusing the Chapter 8 evidence functions
  (upgradability facts, documented performance/quietness gaps). Explanation
  text is deterministic and works with AI intake disabled.
  No-feasible-build and limit-reached selections keep their distinct
  Chapter 8 outcomes and messaging; the explanation endpoint only exists
  for a quoted build.
- **Automatic-build screen.** (`src/screens/AutoBuild/AutoBuildScreen.tsx`)
  — the structured form stays available at every step and remains the
  always-working fallback:
  - An AI intake section shows the connection state (ready, consent
    required, model missing, disabled) with Connect/Disconnect controls,
    plus a free-text box that submits the intake request.
  - A clarification turn shows the questions with answer inputs and sends
    them with the continuation ID; proposals are never applied directly —
    they appear in a review box and only the explicit Apply click fills the
    budget, profile and priority fields (budget confirmation, D10). Nothing
    is searched until Find Builds.
  - Requests are superseded safely: a newer search or intake request bumps a
    sequence counter and late responses are dropped.
  - Explain shows facts for the candidate's current quote. A swap closes
    the old explanation. Applying an AI proposal keeps its priority order
    visible in the form and sends that order to the selector.
  - Loading, error and empty states keep the existing styles and roles.
- **Checks.** Backend `npx tsc --noEmit` passed. Backend `npm test` passed
  **507 tests across 100 suites** with zero failures or skips. The 18 API
  tests in `tests/aiIntakeApi.test.ts` cover intake outcomes, local access
  checks, validation and rate limiting, the real runtime's callback URL,
  re-consent and disconnect, and deterministic explanations. Frontend
  `npm test` passed **6/6** (no component-test infrastructure; the journey
  is verified at the HTTP boundary, browser verification is Prompt 4),
  `npm run build` passed and `npm run lint` reported **0 errors** with the
  2 pre-existing warnings only.
- **Independent review corrections.** Chromium with a controlled catalogue
  and simulated OpenAI responses verified the actual loopback OAuth route,
  declined consent followed by explicit re-consent, clarification and budget
  confirmation, priority order, a fresh explanation after a swap, and
  saving the swapped build after disconnect. The browser displayed the
  warning when simulated remote revocation failed. Live ChatGPT
  authorization remains pending. Prompt 4 owns the wider release journey.

### Prompt 4 evidence

Verified on 2026-12-11 against the built frontend and real Express routes
with a controlled in-memory catalogue and a simulated OpenAI provider.
The journey creates a temporary credential directory, binds its servers to
loopback and cleans up the servers and credentials on exit. The application
uses its normal validators, quote services and compatibility engine.
The HTTP suite covers the intake rate limit separately.

- **AI disabled, 6/6 checks.** The structured form is available, the AI
  input is hidden, the budget-only selector returns candidates, an
  automatic build can be saved, a complete manual build can be saved with
  the correct snapshot total, and the previous saved build stays accessible.
- **AI enabled, 27/27 checks.** Simulated sign-in and plan consent, free
  text and clarification, review and application of the proposal, a
  priority edit, deterministic ranking and evidence, swap, lock, quote
  repricing and the exact saved snapshot total. The browser distinguishes
  no solution from a search limit, and the HTTP route rejects a quote when
  its offer sells out. The journey also verifies immediate reconnect
  after revocation, provider timeout and malformed-output recovery,
  structured selection while AI is pending, disconnect with an
  unconfirmed remote revocation, declined consent and continued access
  to saved builds.
- **Other checks.** Backend typecheck passed. Backend `npm test` reported
  494 passed and 13 skipped, with zero failures. The skipped persistence
  and cleanup checks require MongoDB, which refused the local connection.
  All six frontend configuration tests and the production build passed.
  Frontend lint reported zero errors and two existing warnings.

The Prompt 3 follow-up refreshes the connection status after an unavailable
intake result. A structured search cancels the pending browser intake request
and discards its result. Both behaviors are covered by the browser journey.

#### Reproduce the browser journey

Install a local Chrome or Chromium and use the repository's supported Node
version. Build the frontend for the harness API address:

```bash
cd PCPC_BuildYourPc_Frontend-main
VITE_API_BASE_URL=http://127.0.0.1:3100 npm run build
```

From `PCPC_BuildYourPC_Backend-main`, install the pinned optional browser
driver and run both phases:

```bash
npm install --no-save --package-lock=false puppeteer-core@26.1.0
PHASE=disabled npx --no-install ts-node journey-ch9.ts
PHASE=enabled npx --no-install ts-node journey-ch9.ts
```

Set `CHROME_EXECUTABLE` to your Chrome or Chromium binary if it differs
from `/usr/bin/google-chrome`. The harness uses local ports 3100, 3300 and
3400. Screenshots are written to the backend's ignored
`.runtime/chapter9-journey/` directory.

**Owner handoff.** The owner reports that the local flow works. The recorded
automated evidence uses simulated OAuth and Responses API traffic. Ollama
remains on the backlog. See [Chapter 10 for genetic upgrade planning](10-upgrade-planning.md).

## Prompt 4 — End-to-end verification and handoff

> Implement Chapter 9, Prompt 4 only. Run an end-to-end browser journey with a controlled catalogue and a simulated provider. Verify connecting with plan consent, free text, a clarifying reply, a user edit, deterministic selection, evidence explanation, optional swap and saving the correct snapshot. Check that decline, revocation and disconnect leave the structured form usable. Also verify provider timeout and bad response recovery, no-solution versus search-limit messaging, and quote repricing or invalidation. Exercise the normal app with AI disabled and confirm manual and saved builds still work. If a browser or configured provider cannot run, record the exact limitation and what you verified through HTTP. Report simulated and live evidence separately and leave any unverified live connection marked pending.
>
> Update this brief, the documentation checkpoint, setup instructions and architecture as needed. Record the chosen provider access path, outcome of any sign-in investigation, test commands, actual counts, gaps and what Chapter 10 will cover. Leave the chapter pending owner review. Preserve unrelated work and keep later chapters out of the change.
