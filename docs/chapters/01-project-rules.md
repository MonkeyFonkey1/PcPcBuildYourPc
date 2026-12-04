# Chapter 1 handoff

## Objective

Finish and independently verify the documentation foundation for PCPC. The owner will delegate this chapter to an AI that has no chat history. A starter package already exists; inspect and improve it rather than assuming you must recreate it.

The application comes first. The roadmap now includes a production genetic solver in Chapter 10. University research follows the application milestone. The owner wants to preserve the layered backend and schedule the frontend redesign near the end.

## Required reading

Read [AGENTS.md](../../AGENTS.md), [the documentation index](../README.md), [context](../PROJECT_CONTEXT.md), [decisions](../DECISIONS.md), [architecture](../ARCHITECTURE.md), [engineering conventions](../ENGINEERING.md), [roadmap](../ROADMAP.md) and [the current setup README](../../README.md).

Inspect the actual package manifests, backend folders and representative manual/automatic build workflows. Read [the experiment instructions](../../experiments/data-feasibility/README.txt) and the saved snapshot if needed to verify factual statements. You do not need to rerun live scraping or read a university assignment to complete this chapter.

## Step-by-step work

1. Inspect Git status and applicable instructions. Identify pre-existing work, especially experiments/ and any untracked logs. Do not delete, overwrite or commit unrelated work.
2. Verify the repository map and current-stack descriptions against the actual files. Separate implemented features from known defects and intended changes.
3. Confirm that the product decisions cover Romania and RON, local and occasional public use, free core operation, a sourced catalogue, AI intake with a structured fallback, application-first delivery and a later visual redesign.
4. Review the architecture contract. Check that each layer has one clear responsibility, dependency direction is understandable, domain rules have no external I/O and the existing folder style is preserved.
5. Review conventions for naming/types, units/money, product identity, provenance, import failures, compatibility unknowns, safe errors, configuration, tests and handoff reporting.
6. Review the roadmap order. Runtime upgrades and CI are Chapter 2, structural refactoring is Chapter 3, and the genetic upgrade solver is Chapter 10. Security accompanies the features that need it.
7. Correct contradictions, broken links, unsupported claims or missing context in the documentation. Preserve the current setup guide; add clarification instead of rewriting it as if the future app existed.
8. Verify documentation paths and review the final diff. Run no live source collection, migrations, paid requests or automatic dependency updates for this chapter. Existing application tests are not required for a documentation-only diff.
9. Update the documentation checkpoint with the chapter outcome. Report files changed, what was verified, any unresolved factual gaps and the next chapter. Stop after Chapter 1.

## Deliverables

| File | Purpose |
| --- | --- |
| AGENTS.md | Short operational instructions that future AIs discover automatically |
| docs/README.md | Entry point, reading order and chapter checkpoint |
| docs/PROJECT_CONTEXT.md | Current application, evidence, known gaps and prototype limits |
| docs/DECISIONS.md | Accepted choices and implementation questions still open |
| docs/ARCHITECTURE.md | Folder responsibilities, dependency boundaries and transition rules |
| docs/ENGINEERING.md | Coding, validation, error, testing and delivery conventions |
| docs/ROADMAP.md | Full app-first chapter sequence and completion conditions |
| docs/chapters/01-project-rules.md | Self-contained scope and acceptance checklist for this chapter |
| Root README.md | A short discoverable link to the documentation package |

These files are already seeded. The assignment is to verify and finalize Chapter 1, not to add duplicate documents for the same subjects.

## Out of scope

- Source-code changes, physical folder restructuring or empty future folders.
- Dependency, lockfile, runtime, formatter or CI implementation changes.
- New endpoints, migrations, catalogue jobs, authentication or optimizer implementation.
- Frontend redesign or a new UI framework.
- Genetic algorithms, MAPE-K, academic experiments or Python service integration.
- External account setup, purchasing, deployment or committing/pushing without an explicit request.

If a review reveals a code issue, record it with its evidence and correct chapter; do not fix it as part of Chapter 1.

## Acceptance checklist

- [ ] Another AI can understand the product and task without the original chat.
- [ ] All accepted decisions are recorded and future choices are labelled as open.
- [ ] Existing behaviour, known defects, prototype evidence and target architecture are clearly distinguished.
- [ ] Folder responsibilities and dependency rules are precise without requiring speculative scaffolding.
- [ ] Data trust, provenance, money/units, unknown compatibility and legacy preservation rules are documented.
- [ ] The optimizer boundary supports later extension without implementing the university project.
- [ ] The chapter order preserves app-first work and late frontend redesign.
- [ ] Relative documentation links resolve and current command descriptions match package scripts.
- [ ] The final diff contains only agreed documentation changes; pre-existing work is preserved.
- [ ] The checkpoint and handoff accurately state what was verified and what comes next.

## Copyable assignment

> Work on Chapter 1 only. Start with AGENTS.md and docs/chapters/01-project-rules.md. You have no prior chat context; the docs package is the project context. Review the existing starter documentation against the repository, correct gaps and contradictions, validate links and scope, and finalize the Chapter 1 checklist/checkpoint. This is documentation-only: do not change source code, dependencies, the database, UI or experiment code. Preserve existing work. Report your findings, documentation changes, verification and remaining gaps, then stop before Chapter 2.
