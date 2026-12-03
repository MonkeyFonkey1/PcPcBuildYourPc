# Accepted project decisions

These decisions record the owner's direction as of 2026-11-26. They describe the target product, not features already implemented.

| ID | Decision | Reason and consequence |
| --- | --- | --- |
| D01 | Complete the application before the university project | Genetic algorithms, MAPE-K and academic experiments remain deferred. |
| D02 | Romania and RON first | Prices need explicit currency, display formatting and retailer provenance; use integer bani in the new money model. |
| D03 | Local use with optional public hosting | Configuration must support both modes. Public endpoints need access control and ownership protections before exposure. |
| D04 | Keep React/TypeScript/Vite and Express/TypeScript/Mongoose | Improve the existing application incrementally. Preserve the backend's layered folders. |
| D05 | Core building must work without paid AI or data APIs | A missing AI connection must not disable manual or deterministic automatic building. Do not require paid scraping/proxy services. |
| D06 | Separate component facts from retailer offers | Specifications change differently from price/availability; one product can have multiple offers. |
| D07 | Start with free Icecat, reviewed manufacturer data and one retailer importer | The tested route is promising. Source access, coverage and reuse conditions remain conditional; CSV/manual import provides a fallback. |
| D08 | Treat external content as untrusted input | Stage and validate imports; review uncertain matches, preserve sources and do not execute source instructions. |
| D09 | One compatibility engine and server-authoritative totals | Manual selection, saving, automatic generation and replacements must obey the same rules. |
| D10 | AI assists preferences and explanations | AI must not invent trusted specifications, prices or benchmark measurements. ChatGPT sign-in remains an optional investigation with deployment-specific eligibility verification. |
| D11 | Make automatic selection replaceable | A small optimizer interface accepts normalized data/requirements and returns candidate builds. The backend validates candidates. No genetic algorithm or Python bridge is required now. |
| D12 | Frontend visual redesign comes near the end | Earlier chapters can change API wiring and essential functional/error states while preserving the general appearance. |
| D13 | Expand from a small maintainable catalogue | Prove complete workflows before pursuing all retailers or all hardware. Unresolved critical specifications exclude products from automatic selection. |
| D14 | Unknown critical specs block automatic selection but only warn in manual builds | Owner-approved during Chapter 6: when the compatibility engine cannot confirm a critical rule (missing socket, wattage, slots, connectors, and so on), the result is `unknown` with `blocking: true`. Automatic build acceptance refuses such builds; manual validation surfaces them as warnings and never fails the save on unknowns. Incompatible results fail both paths. Missing prices are not a compatibility concern. |
| D15 | Per-build expiry; only unsaved drafts are auto-deleted | Autosaves create or update an explicit draft. Save Build marks it saved. Cleanup removes only expired builds marked draft, preserves older builds with no status, and gives empty sessions at least 24 hours from creation. Price snapshots record revisions independently of build status. |
| D16 | Hybrid automatic building: catalogue selector first, AI translates free text once | Owner-approved 2026-12-03, refining D10/D11 ahead of Chapters 8-9. Automatic building is always the deterministic catalogue selector (trusted components with usable offers, compatibility engine, budget enforced in code, documented value ranking). AI's only selection-related role: when user input is free text that cannot be parsed into validated structured requirements, it is sent to the AI provider for a single translation attempt into requirements, validated before use — never a propose-and-retry loop, and AI never picks the components. An unavailable AI provider leaves structured input fully functional; free-text input degrades to a clear request for structured requirements. |

## Open implementation decisions

Choose and document these in the relevant chapter rather than inventing permanent answers in Chapter 1:

- Supported Node LTS version and safe dependency upgrade sequence: Chapter 2.
- Exact category-specific schema, identifier aliases and legacy migration rules: Chapter 4.
- Retailer publication permissions, import schedules and freshness thresholds: Chapters 5 and 10. The prototype's 24-hour limit is an experiment setting, not a finalized product rule.
- Workload scoring inputs and evidence: Chapter 8. Do not equate clock speed, model numbers or VRAM size directly with measured performance.
- Whether an official ChatGPT sign-in integration is available and suitable for local/public modes: Chapter 9. Do not reuse personal account credentials as shared public inference.
- Deployment provider, administrator login approach and anonymous-session mechanism: Chapter 10, with protections implemented alongside earlier affected endpoints.
- Visual design system: Chapter 11.
- University topic adaptation and eventual optimizer runtime: after the application milestone.
