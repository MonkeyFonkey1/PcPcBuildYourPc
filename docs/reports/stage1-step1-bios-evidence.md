# Stage 1, step 1 — BIOS-firmware evidence report

Date: 2026-12-04. Scope: Chapter 8 Stage 1, step 1 only (see
[08-automatic-selection.md](../chapters/08-automatic-selection.md)). No code
changes and no specification writes were made. All web sources accessed on
2026-12-04.

## Target confirmed

- Docker container `pcpc-test-mongo` (mongo:7), mapped to `localhost:27017`,
  database `pcpc`, URI `mongodb://localhost:27017/pcpc`. Verified with
  `docker ps` before any query; no other instance was touched.
- Catalogue query (`db.components`) found the four assigned candidates. The
  two B760 boards and both CPUs exist in the catalogue; the AMD pairing
  consists of one motherboard offer plus one CPU offer.

## Chosen board + CPU (candidate, not yet accepted)

MSI MAG X870E TOMAHAWK MAX WIFI (AM5, X870E, evomag offer ID 4301839, code
7E59-018R) + AMD Ryzen 7 9800X3D (AM5, boxed product ID
100-100001084WOF).

This is the only pairing where the CPU is fully verified and the firmware
question is narrow: the board is an X870E AM5 board that launched in
December 2025, well after the CPU family it must support.

## Verified facts (per-field provenance)

| Field | Fact | Source | Accessed |
| --- | --- | --- | --- |
| cpu.mpn | `100-100001084WOF` is the boxed product ID of the AMD Ryzen 7 9800X3D, Ryzen 9000 Series, socket AM5, launch date 2024-11-07 | https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9800x3d.html ("Product IDs — Product ID Boxed: 100-100001084WOF") | 2026-12-04 |
| cpu socket/chipset | 9800X3D supports X870E among its chipsets (same AMD page, "Supporting Chipsets") | same URL | 2026-12-04 |
| motherboard offer identity | evomag offer ID 4301839, code `7E59-018R`, model "Placa de baza MSI MAG X870E TOMAHAWK MAX WIFI, AMD X870E, AM5, ATX, DDR5", price 2234.99 RON, in stock | https://www.evomag.ro/componente-pc-gaming-placi-de-baza/msi-placa-de-baza-msi-mag-x870e-tomahawk-max-wifi-amd-x870e-am5-atx-ddr5-4301839.html | 2026-12-04 |
| motherboard CPU support (generic, not sufficient) | The offer's tech sheet lists "CPU Suportat: AMD Ryzen 9000 / 8000 / 7000 Series Processors" | same evomag URL | 2026-12-04 |
| launch documentation (family-level) | MSI's X870(E) boards were announced 2024-10-31 as "fully compatible with the Ryzen 7 9800X3D", with the latest AGESA COMBO PI-1.2.0.2a BIOS offering further optimization; this covers the 2024 X870(E) lineup (MEG X870E GODLIKE … MAG X870 TOMAHAWK WIFI), not the MAX WIFI | MSI press release https://www.msi.com/news/detail/The-Next-Level-in-Gaming--MSI-X870-E--Series-Motherboard-and-AMD-Ryzen--7-9800X3D-Unleash-Unmatched-Performance-144930 (primary; msi.com returns HTTP 403 to automated access), verbatim reproduction at https://www.elevenforum.com/t/msi-x870-e-series-motherboard-and-amd-ryzen-7-9800x3d-support.30142/ | 2026-12-04 |
| launch documentation (this board's series) | MSI announced the X870E MAX & EVO series 2025-12-10, including the MAG X870E TOMAHAWK MAX WIFI; all X870E refresh boards carry a 64MB BIOS chip for "robust support for current and future AMD processors". The release names no shipping BIOS version and no per-model CPU support | MSI press release https://www.msi.com/news/detail/MSI-s-Latest-AMD-X870E-MAX---EVO-Series-Born-to-Perform-with-Precision--Innovation---Performance--147526 (primary; 403 to automated access), verbatim reproductions at https://www.elevenforum.com/t/msi-unveils-latest-amd-x870e-max-and-evo-series-motherboards.42841/ and https://www.vortez.net/msi_launches_new_amd_x870e_max_and_evo_series_motherboards/ | 2026-12-04 |

Note on offer freshness: the DB record for the motherboard holds price
2199.99 RON (collected 2026-12-03); the live offer page showed 2234.99 RON
on 2026-12-04. The DB offer will need a fresh snapshot at the acceptance
step.

## biosSupportedCpuModels I can claim

None. The evidence establishes only that the X870E MAX series launched in
December 2025 with a BIOS ROM sized for "current and future AMD processors"
and that the X870(E) platform as a family supported the 9800X3D as of
November 2024. Neither source states which BIOS version ships installed on
the exact retailer offer, or lists per-version supported CPU models. Under
the review-verification rule ("a generic CPU support list for the
motherboard or chipset is insufficient for `biosSupportedCpuModels`"), the
field must stay unset and the pair remains blocked for automatic generation
under D14 until the installed firmware is established.

## Rejected candidates and why

- ASUS PRIME B760M-A WIFI DDR4 (`90MB1CX0-M1EAY0`) + i5-14400
  (`BX8071514400`): no firmware evidence obtainable. ASUS's BIOS helpdesk
  page is JavaScript-rendered (fetch returned a navigation shell) and its
  data API rejected the query; the evomag-style retailer listings carry no
  BIOS statement. B760-era boards generally shipped with 13th-gen-only
  firmware and gained 14th-gen support through updates, so the installed
  version on the exact offer is precisely the unknown that step 1 forbids
  guessing. The i5-14400 MPN was also not verified against a manufacturer
  page. Unverifiable in this environment, therefore not selected.
- MSI B760 GAMING PLUS WIFI DDR4 (`B760 GAMING PLUS WIFI DDR4`) +
  i5-14400: same reasoning; no offer description or manufacturer BIOS page
  content accessible to establish the shipping firmware. Not selected.
- ASRock B760M-X GEN5, Gigabyte B760M boards, ASUS ROG STRIX X870-A
  GAMING WIFI, ASUS PRO H610M-C-CSM, MSI Z890 GAMING WIFI: present in the
  catalogue but outside the assigned candidate set; not evaluated.

## Remaining gaps

1. Decisive gap: the manufacturer BIOS download page for the MAG X870E
   TOMAHAWK MAX WIFI —
   https://www.msi.com/Motherboard/MAG-X870E-TOMAHAWK-MAX-WIFI/support#bios —
   could not be read: msi.com returns HTTP 403 to automated access (Akamai),
   and the two Wayback Machine snapshots (2026-08-10, 2026-10-20) captured
   only the JavaScript shell, with no archived API responses. This page is
   where per-version CPU support would settle the question. Action: a human
   with a normal browser reads the BIOS section, records the current and
   launch BIOS versions and their "Updated CPU support" notes, and the board
   enters the Chapter 5 review workflow with per-field provenance.
2. The mapping of evomag's code `7E59-018R` to MSI's official SKU for this
   board is only corroborated by the retailer listing itself; msi.com is
   unreachable from here. Third-party pages associate the model with PCB
   code MS-7E59, which is consistent but not manufacturer-verified.
3. The i5-14400 MPN `BX8071514400` was not verified against Intel ARK
   (only against the evomag offer the import came from).
4. The evomag motherboard offer has no product description ("Momentan,
   acest produs nu are descriere"), so offer-level BIOS evidence does not
   exist for this listing.
5. Data-quality defect observed, not fixed (outside step-1 scope): the
   imported motherboard records carry wrong brand values — the MSI boards
   are stored with brand `Amd`/`Intel` (e.g. the MAG X870E TOMAHAWK MAX WIFI
   record has `brand: 'Amd'`, the MSI Z890 GAMING WIFI has
   `brand: 'Intel'`). These should be corrected through the review workflow
   with provenance.

## Bottom line

The AMD pairing (MAG X870E TOMAHAWK MAX WIFI + Ryzen 7 9800X3D) is the
correct candidate to carry into step 2: the CPU is manufacturer-verified,
the board offer is identified, and the only outstanding item is reading the
MSI BIOS page's per-version CPU support, which requires interactive browser
access. Nothing can be written into `biosSupportedCpuModels` until that is
done, and no firmware claim should be inferred from the generic
"Ryzen 9000 / 8000 / 7000" list.
