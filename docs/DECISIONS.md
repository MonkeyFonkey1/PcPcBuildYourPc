# Accepted project decisions

These decisions record the owner's direction for the target product. See the [checkpoint](README.md#current-checkpoint) for implementation status.

| ID | Decision | Reason and consequence |
| --- | --- | --- |
| D01 | Complete the application before the university research extension | Chapter 10 delivers the production genetic solver under D17. MAPE-K and the formal academic experiments remain separate work after the application milestone. |
| D02 | Romania and RON first | Prices need explicit currency, display formatting and retailer provenance; use integer bani in the new money model. |
| D03 | Local use with optional public hosting | Configuration must support both modes. Public endpoints need access control and ownership protections before exposure. |
| D04 | Keep React/TypeScript/Vite and Express/TypeScript/Mongoose | Improve the existing application incrementally. Preserve the backend's layered folders. |
| D05 | Core building must work without paid AI or data APIs | A missing AI connection must not disable manual or deterministic automatic building. Do not require paid scraping/proxy services. |
| D06 | Separate component facts from retailer offers | Specifications change differently from price/availability; one product can have multiple offers. |
| D07 | Start with free Icecat, reviewed manufacturer data and one retailer importer | The tested route is promising. Source access, coverage and reuse conditions remain conditional; CSV/manual import provides a fallback. |
| D08 | Treat external content as untrusted input | Stage and validate imports; review uncertain matches, preserve sources and do not execute source instructions. |
| D09 | One compatibility engine and server-authoritative totals | Manual selection, saving, automatic generation and replacements must obey the same rules. |
| D10 | Ship AI build intake in Chapter 9 with a permanent structured-form fallback | AI interprets free-text requests, asks for clarification when needed, and explains results using optimizer-provided facts. Treat its output as untrusted and validate it against the supported requirements schema (D08). AI must never author component specifications, prices or benchmark measurements, or choose parts. The local demo starts with official Sign in with ChatGPT and user consent to use their plan. Ollama local is a later provider behind the same intake interface. Core building remains independent of AI (D05). See [the provider decision](chapters/09-ai-build-intake.md#provider-decision). |
| D11 | Make automatic selection replaceable | A small pure-domain optimizer interface accepts normalized data and requirements and returns candidates. The backend revalidates them before acceptance. The deterministic selector in Chapter 8 and upgrade solver in Chapter 10 share this contract. |
| D12 | Frontend visual redesign comes near the end | Earlier chapters can change API wiring and essential functional/error states while preserving the general appearance. |
| D13 | Expand from a small maintainable catalogue | Prove complete workflows before pursuing all retailers or all hardware. Unresolved critical specifications exclude products from automatic selection. |
| D14 | Unknown critical specs block automatic selection but only warn in manual builds | Owner-approved during Chapter 6: when the compatibility engine cannot confirm a critical rule (missing socket, wattage, slots, connectors, and so on), the result is `unknown` with `blocking: true`. Automatic build acceptance refuses such builds; manual validation surfaces them as warnings and never fails the save on unknowns. Incompatible results fail both paths. Missing prices are not a compatibility concern. |
| D15 | Per-build expiry; only unsaved drafts are auto-deleted | Autosaves create or update an explicit draft. Save Build marks it saved. Cleanup removes only expired builds marked draft, preserves older builds with no status, and gives empty sessions at least 24 hours from creation. Price snapshots record revisions independently of build status. |
| D16 | Automatic building uses the deterministic catalogue selector | Chapter 8 uses structured requirements and removes the legacy AI build workflow. The selector ranks builds from trusted catalogue data and usable offers, and the backend enforces compatibility and budget. Chapter 9 can gather requirements across clarifying turns under D10. After validation, those requirements go through the same deterministic selection flow as the structured form. |
| D17 | "Plan my upgrade" uses a genetic solver | Chapter 10 uses the genetic solver behind D11 to search combinations of changes to a saved build. Inputs include budget, locked parts and priorities. The backend checks each complete plan against the compatibility engine and money model. Upgrade budget is the sum, in integer RON bani, of fresh in-stock offers for parts to buy. Retained parts add no purchase cost. Saved prices are historical context, and the budget assumes no resale proceeds. Priorities such as quietness use measured evidence. Keep a reproducible baseline comparison for the school project using the same inputs and recorded seeds. |
| D18 | Defer BIOS and cooler-to-RAM height compatibility | Applies across manual builds, automatic selection, filtering and upgrades. Preserve catalogue metadata for later use. CPU sockets, RAM type and module fit, GPU clearance, cooler mounting and cooler-to-case height still use the common engine and D14. |

## Open implementation decisions

Choose and document these in the relevant chapter rather than inventing permanent answers in Chapter 1:

- Supported Node LTS version and safe dependency upgrade sequence: Chapter 2.
- Exact category-specific schema, identifier aliases and legacy migration rules: Chapter 4.
- Retailer publication permissions, import schedules and freshness thresholds: Chapters 5 and 11. The prototype's 24-hour limit is an experiment setting.
- Workload scoring inputs and evidence: Chapter 8. Do not equate clock speed, model numbers or VRAM size directly with measured performance.
- Verify live access for the local ChatGPT integration in Chapter 9. Public-hosting eligibility and rollout remain open. Keep plan usage scoped to the account that granted consent. MCP has no roadmap requirement.
- Deployment provider, administrator login approach and anonymous-session mechanism: Chapter 11, with protections implemented alongside earlier affected endpoints.
- Visual design system: Chapter 12.
- University topic adaptation and eventual optimizer runtime: after the application milestone.
