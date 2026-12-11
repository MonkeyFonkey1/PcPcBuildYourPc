# Project context and evidence

## Project status

Use [the current handoff](HANDOFF.md) for implementation status and the next prompt.
The experiment and the original implementation observations in this document
explain the roadmap. Dated test results live in the chapter briefs.

## Product and repository

PCPC helps visitors choose compatible desktop-PC components, generate a configuration within a budget and save builds. The owner wants a usable application that runs locally most of the time and can occasionally be hosted publicly. The initial market is Romania and the currency is RON.

The owner originally used GPT-generated specifications and prices because a suitable data source was unavailable to them. They understood this was an inaccurate shortcut. The new direction replaces that shortcut with sourced data and deterministic validation.

| Location | Current role |
| --- | --- |
| [Backend](../PCPC_BuildYourPC_Backend-main/package.json) | Express, TypeScript, MongoDB/Mongoose, Joi, optional ChatGPT intake, node-cron |
| [Frontend](../PCPC_BuildYourPc_Frontend-main/package.json) | React, TypeScript, Vite, React Router, Axios, CSS Modules |
| [Experiment](../experiments/data-feasibility/README.txt) | Standalone Python proof of data collection and limited build selection |

Backend source has config, controllers, middleware, models, routes, schemas, repositories, services, domain compatibility and builds, catalogue and ChatGPT integrations, jobs and errors, with separate app/server entry points. The owner explicitly wants to preserve this modular layered style.

## Current limits and historical context

| Topic | Where it stands |
| --- | --- |
| Catalogue coverage | Current offers and reviewed specs depend on the MongoDB dataset. A dated fixture supports tests. Use the reviewed import, correction and refresh workflow for live data. [Chapter 5](chapters/05-import-and-review.md) |
| Compatibility | One engine serves manual and automatic workflows. Missing critical specs block automatic selection. D18 defers installed BIOS support and cooler-to-RAM height. [Chapter 6](chapters/06-compatibility-engine.md) |
| Recommendation evidence | Prices and available expansion facts support ranking. Measured performance and noise need sourced, comparable evidence. The specialist recommendation and web-review work is planned. [Chapter 8](chapters/08-automatic-selection.md) · [Planned extension](chapters/09-ai-build-intake.md#planned-specialist-recommendations) |
| Local ChatGPT and public hosting | The local flow is implemented. Public provider eligibility, administrator and build ownership, deployment and operational checks are Chapter 11. [Roadmap](ROADMAP.md) |

The original implementation generated AI component data, had separate
compatibility checkers, and had workflow and configuration gaps. Chapters
2–9 document the replacements and checks. Use those chapter records and the
current source when verifying a present-day behavior.

## Experiment results

The [24-product snapshot](../experiments/data-feasibility/prototype-snapshot.json), collected on 2026-11-26, records:

- 23 of 24 evoMAG pages produced usable parsed offers; one failed the price/offer-markup cross-check.
- 15 products returned free specifications through Icecat's documented public demo account.
- 20 products were marked in stock.
- Exact retailer product codes sometimes differed from Icecat identifiers or did not resolve.
- Official manufacturer documentation was manually transcribed for selected gaps and additional constraints; this is not an automated manufacturer integration.

The standalone demo produced an eight-part configuration at 9,348.92 RON under a demonstration budget of 12,000 RON, passing its 20 limited checks. A 32 GB scenario produced 10,823.92 RON. These are dated experiment outputs, not current quotes, universal compatibility guarantees or buying recommendations. The budget was a demo input, not the owner's personal purchasing budget.

The experiment's 14 offline checks covered selected failure cases. Earlier in the assessment, backend tests, both production builds and frontend lint passed. These are historical results; rerun relevant commands when implementation changes warrant it.

## Limits that affect production design

- One successful collection session does not establish long-term access or permission to republish content.
- Robots.txt allowance does not establish content reuse rights. Source terms need review before public publication.
- Free Icecat coverage is incomplete and even returned specifications can contain errors. A separate sample exposed apparently swapped GPU weight/length values when compared with manufacturer documentation.
- Use the owner's own free Icecat account for integration; the public demo account is experiment-only.
- Manufacturer corrections need provenance, review and protection from automatic overwrite.
- Future pricing refreshes must represent stale, unavailable, failed and unknown states explicitly.
- The production engine needs more coverage than the experiment, including BIOS, electrical, mechanical and storage constraints.
- Historical AI-generated data must be preserved and labelled unverified during migration; do not silently reinterpret its currency or delete saved builds.

## University extension

Chapter 10 delivers a production genetic solver for saved-build upgrades (D17). Its comparison with the deterministic baseline provides evidence for the later university work. The research extension, including the adaptive MAPE-K experiment and academic report, follows the application milestone. The university assignment describes specific topic domains, so adapting it to PC builds still needs lecturer agreement.
