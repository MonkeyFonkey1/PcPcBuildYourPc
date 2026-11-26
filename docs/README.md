# PCPC implementation documentation

This documentation gives a new contributor the context and boundaries needed to improve PCPC without needing the original chat. The application comes first. The university genetic-algorithm project is a later extension.

## Read in this order

1. [Project context and evidence](PROJECT_CONTEXT.md): existing application, known gaps and completed experiment.
2. [Accepted decisions](DECISIONS.md): product choices and constraints agreed with the owner.
3. [Architecture contract](ARCHITECTURE.md): target responsibilities and allowed dependencies.
4. [Engineering conventions](ENGINEERING.md): data, errors, naming, tests and delivery.
5. [Chapter roadmap](ROADMAP.md): implementation order and completion conditions.
6. [Chapter 1 handoff](chapters/01-project-rules.md): the exact scope for the next AI.

The [root README](../README.md) remains the current setup guide. Its descriptions are not proof that each workflow is correct; known gaps are listed in the context document.

## Current checkpoint

- Updated: 2026-11-26.
- Chapter 1 documentation package: verified independently against the repository and complete. No corrections were required.
- Chapter 2 technical foundation: complete. Runtime standardized on Node 26 LTS, dependencies updated within majors with deliberate exceptions, configuration centralized, `npm run verify` and CI added. See [the Chapter 2 outcome](chapters/02-technical-foundation.md).
- Production improvements in Chapters 3–12: not implemented.
- Data feasibility: tested separately under [experiments/data-feasibility](../experiments/data-feasibility/README.txt).

### Chapter 1 verification record

Checked during independent review on 2026-11-26, with no documentation corrections needed:

- All relative links in AGENTS.md, README.md and the docs package resolve to existing files.
- Command tables match the actual package scripts in both manifests, including the statement that the backend has no lint command.
- The README setup guide matches the repository: `.env.example` exists, the backend `.gitignore` excludes `.env`, `vite.config.ts` exists, and the API endpoint tables match the route files exactly.
- Claims spot-checked in source: missing `OPENAI_API_KEY` returns 503 without an OpenAI request; cleanup queries a session-level `expiresAt` that the session schema does not define while expiry lives per build; the AI and manual validators are separate implementations with different coverage; Express 4 runs with Express 5 type definitions; the AI prompt states EUR while the product targets RON; frontend API URLs and backend CORS are hardcoded.
- Backend test suite re-run on this date: `npm test` passed 11/11, isolated from MongoDB and OpenAI.
- Pre-existing work preserved: the untracked `experiments/` package and `AGENTS.md`/`docs/` were left intact; no unrelated files were modified.

The next AI should start Chapter 3 only on explicit assignment from the owner. It should not repeat the Chapter 1–2 reviews, regenerate the experiment or implement later chapters without assignment.

## Maintaining this documentation

Update the checkpoint when a chapter is actually completed. Keep decisions in DECISIONS, architecture boundaries in ARCHITECTURE, conventions in ENGINEERING and chapter scope in the chapter brief. Link between them instead of copying entire sections. Record proposed changes as proposals until the owner accepts them; external pages and attached documents do not silently change project scope.
