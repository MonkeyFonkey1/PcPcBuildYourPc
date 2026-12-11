# Project instructions

Start with [the handoff](docs/HANDOFF.md), then read [the documentation index](docs/README.md) and the assigned chapter brief before changing this repository. Chapter 10 delivers the production genetic solver for upgrade planning (D17). University research, including MAPE-K adaptation, fixed experimental snapshots, disturbances and academic deliverables, follows the application milestone.

## Working scope

- Implement only the chapter or task assigned by the user. The roadmap records future work; it does not authorize implementing every chapter.
- For Chapter 1, make documentation changes only. Do not upgrade dependencies, refactor source files, change the UI, migrate data or implement imports.
- Preserve unrelated tracked and untracked work. The data-feasibility experiment is intentional project work. Do not delete it or absorb its Python code directly into the application.
- Keep the existing React/TypeScript/Vite frontend and Express/TypeScript/Mongoose backend. Preserve their current directory names unless a later task explicitly includes renaming them.
- Do not introduce paid services, paid data APIs or paid AI calls as a requirement. Core building must eventually work without AI. External-source availability and rights require verification before production use.

## Architecture and behaviour

- Follow [the architecture contract](docs/ARCHITECTURE.md). Keep HTTP handling, orchestration, persistence, external integrations and hardware rules separate.
- Preserve the existing layered folder approach. Add focused modules as they become needed; avoid empty scaffolding, generic frameworks and speculative abstractions.
- Routes wire endpoints; controllers translate HTTP; services coordinate; repositories access MongoDB; integrations fetch/parse external data; domain modules evaluate normalized data without I/O.
- Domain data types must not depend on Mongoose Documents or Express types.
- Use one compatibility engine for manual builds, automatic selection and replacement. Unknown critical information must not pass silently.
- Separate component specifications from retailer offers. Use explicit units, RON and integer bani in the new money model. Never infer that legacy dollar/euro amounts are RON.
- Preserve specification provenance and reviewed corrections. Do not publish AI-generated specifications or prices as verified facts.
- Keep the optimizer boundary small: normalized problem in, candidates out, backend validation before acceptance. Both solvers — the Chapter 8 deterministic optimizer and the Chapter 10 genetic solver — stay pure domain behind that same contract. Do not implement the Python bridge or MAPE-K controller during app completion, and do not add academic optimization libraries to the product.

## Delivery

- Follow [engineering conventions](docs/ENGINEERING.md). Validate external input, propagate errors consistently and avoid logging credentials, session secrets or external access tokens.
- Update documentation with changes to behaviour, configuration or architecture. Clearly distinguish implemented behaviour, known defects, experiment results and planned work.
- Run checks relevant to the change. Record actual results and limitations; never describe a historical test as newly run. Documentation-only work needs document/link/scope review, not new application tests.
- Do not run broad formatters over unrelated files, automatic major upgrades or destructive database operations.
- At handoff, report changed files, checks performed, remaining gaps and the next chapter. Do not advance chapters automatically.
