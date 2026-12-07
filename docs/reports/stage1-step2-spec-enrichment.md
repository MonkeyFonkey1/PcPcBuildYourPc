# Stage 1, step 2 — demo-build spec enrichment report

Date: 2026-12-07. Follows the [step-1 BIOS evidence report](stage1-step1-bios-evidence.md).
This report records the original pass. The [Stage 1 verification](../chapters/08-automatic-selection.md#stage-1-evidence) supersedes its catalogue gaps and documents the repair of the eight motherboard provenance links.
Scope: fill missing critical specs only for the chosen motherboard + CPU, the
demo-build parts and 2–3 alternatives per major category, via the Chapter 5
review workflow. No other components were enriched; nothing was overwritten.

## Components touched (8 published)

| Component (mpn) | Fields added | Source | Review status |
| --- | --- | --- | --- |
| Ryzen 7 9800X3D (100-100001084WOF) | socket AM5, cores 8, threads 16, baseClockMhz 4700, boostClockMhz 5200, tdpWatts 120, integratedGpu true, memoryTypes [DDR5] | AMD product page (amd.com), quote-verified | unverified (demo-sourced) |
| MSI MAG X870E TOMAHAWK MAX WIFI (7E59-018R) | socket AM5, chipset X870E, formFactor ATX, memoryType DDR5, memorySlots 4, maxMemoryGb 256, sataPorts 4, gpuSlots (3 PCIe x16 slots) | evomag tech-sheet of the exact offer 4301839 | unverified |
| ASUS RX 9070 XT PRIME OC White (90YV0L75-M0NA00) | gpuChipset, vramGb 16, vramType GDDR6, lengthMm 312 | ASUS techspec page | unverified |
| Sapphire RX 9070 NITRO+ (11349-01-20G) | gpuChipset, vramGb 16, vramType GDDR6, lengthMm 331, tdpWatts 245, powerConnectors [12V-2x6] | sapphiretech.com page | unverified |
| ASUS RX 9070 GRE PRIME OC (90YV0PP0-M0NA00) | gpuChipset, vramGb 12, vramType GDDR6, lengthMm 312, powerConnectors 2× PCIe 8-pin | ASUS techspec page | unverified |
| Corsair RM850x (CP-9020270-EU) | wattage 850, efficiencyCertification 80 PLUS Gold, modular true | corsair.com page | unverified |
| Seasonic Focus GX-1000 V4 (FOCUS-GX-1000-V4) | wattage 1000, efficiencyCertification 80 PLUS Gold, modular true | seasonic.com page | unverified |
| be quiet! Pure Base 501 Airflow (BG075) | formFactor ATX, maxGpuLengthMm 368, maxCpuCoolerHeightMm 178, driveBayFormFactors | bequiet.com page (German) | unverified |

Every published field carries `provenance.specSources` with the field name,
import candidate ID, source URL, `sourceType: csv_import`, `collectedAt`
2026-12-07 and `reviewStatus: unverified`. Pre-existing values (e.g. the ASUS
card's heightMm/powerConnectors, PSU formFactor/length/connectors) were not
resent and kept their original provenance. `biosVersion` and
`biosSupportedCpuModels` were deliberately NOT populated — the MSI support
page remains unread (see step-1 report).

## Review workflow log

```
import:csv --stage examples/stage1-demo-specs.csv
  Staged 8 valid candidate(s), 0 invalid. Match counts: matched=8
import:review list
  8 candidates, all state=pending, validation=ok, exact brand+MPN matches
import:review show <id> (2 spot checks)
  status=matched, unresolvedConflicts=[], validation ok
import:review approve <id> ×8 (--note "Stage1 step2: ...")
  all 8 → state=approved
import:review publish <id> ×8 (per ID; publish-all deliberately not used
  because 90 historical candidates exist in the queue)
  all 8 → outcome "merged-into-existing"
DB verification: each touched component's specs + per-field specSources read
  back from db.components; existing values untouched.
```

Candidates: 6b1694dc5fab822a115448bc (CPU), …48c3 (motherboard), …48c7 /
…48cb / …48cf (GPUs), …48d3 / …48d7 (PSUs), …48db (case).

## categorySpecs.ts change

One addition to the motherboard schema: `biosVersion: Joi.string()` — a
companion to the existing `biosSupportedCpuModels`, to hold the installed /
shipped firmware version once manufacturer evidence establishes it. Both
fields stay absent until then. `npx tsc --noEmit` passes.

## Verification

- `npx tsc --noEmit` — pass.
- `npm test` — 318 tests, 69 suites, 0 failures.
- No destructive DB operations; publication was merge-only, per-ID.

## Components left unknown (research blocked, not guessed)

- RAM (all 5 kits incl. the chosen G.Skill Flare X5): manufacturer pages
  JS-load their product lists (gskill.com), search engines captcha-blocked
  automated queries, Kingston's datasheet is a PDF the fetcher cannot parse,
  PNY product slugs 404.
- Storage (all 3): Samsung T5 EVO pages retired (404), Crucial X10
  WAF-blocked. The catalogue has no internal M.2/SATA drive at all — a
  structural Stage-1 gap, not just a spec gap.
- PSUs: ASRock SL-850G (Incapsula block), Gigabyte GP-GME750GM PG5 (Akamai
  403).
- Cases: Fractal Meshify 2 (the fetched page rendered the Light TG variant,
  not the Solid one — variant mismatch left it unrecorded), MSI MAG PANO
  130R PZ (msi.com 403; evomag listing not located under captcha),
  Thermaltake Retro 260 (thermaltake.com unreachable).
- Coolers: be quiet! Pure Rock 3 LX (190 W TDP seen on the official category
  listing, but the MPN is not printed there — held back pending the product
  page), ASRock Challenger Pure 360 (Incapsula), Corsair Nautilus 240 RS
  (corsair.com renders client-side).
- Case fans (all 4) and the PNY RTX PRO 4000 GPU (the `-SB` SKU is not
  printed on pny.com; only distributor pages confirm it is the OEM packaging
  of VCNRTXPRO4000B).

Next natural step: a browser-assisted pass over the blocked manufacturer
pages (same as the step-1 MSI BIOS action), then the remaining demo parts
enter the same review workflow.
