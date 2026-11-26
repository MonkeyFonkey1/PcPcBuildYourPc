PCPC free-data prototype
========================

This experiment does not connect to MongoDB, OpenAI, or the existing app.
Requires Python 3 only. There are no pip packages, API keys or paid services.

From the project root, try the supplied real-data snapshot immediately:

  python3 experiments/data-feasibility/build_demo.py --budget 12000

Try a different budget or minimum memory capacity:

  python3 experiments/data-feasibility/build_demo.py --budget 11000 --min-ram 32

Refresh the 24 product pages and Icecat requests over the internet:

  python3 experiments/data-feasibility/build_demo.py --refresh --budget 12000

Live collection takes at least 24 seconds plus network time. It checks robots.txt,
requests HTML with an identified user agent, pauses between products, and does not
bypass access blocks. Price and availability come from evoMAG HTML microdata.
Prices are cross-checked against the page's data-price offer markup. Brand names
and sample URLs are predefined; manufacturer product codes are parsed from HTML.

Open output/demo-report.html in a browser for the readable result.
output/demo-report.txt is the text equivalent.
output/demo-result.json contains the normalized catalogue, sources, checks and build.
Live collection evidence is saved under output/prototype/.
Generated output/ is ignored by Git. Supplied snapshot files are never overwritten.

The default is an OFFLINE REPLAY at the snapshot's recorded time, not a live quote.
--refresh uses current time and excludes prices older than 24 hours.
A missing, ambiguous, blocked or unavailable offer cannot become a zero-price part.
An incomplete source specification cannot silently pass a compatibility check.

Files
-----
samples.json: fixed 24-product experiment, across eight component categories.
prototype-snapshot.json: actual retailer/Icecat collection performed on 2026-11-26.
manufacturer-specs.json: small MANUAL source-linked enrichment, not a manufacturer scraper.
collect.py: collects the larger sample using the original probe.py.
build_demo.py: normalizes sources, checks compatibility and enumerates combinations.
test_build_demo.py: offline failure-handling checks using the real snapshot.
probe.py, report.json, report.txt: original eight-product feasibility experiment.

Run the offline checks:

  python3 -m unittest discover -s experiments/data-feasibility -p 'test_*.py' -v

Scope and interpretation
------------------------
The selector finds the cheapest passing combination in this very small sample.
The budget of 12,000 RON is a demo input, not an inferred user budget.
It is not a performance optimizer or shopping recommendation.
Prices cover selected parts only, excluding shipping, OS, peripherals and assembly.

CPU and cooler gaps are filled from official AMD and Noctua documentation.
ASUS documentation supplements CPU firmware support and M.2 slot sizes, and checks
case dimensions. Each manually supplied field retains its source URL. Product-code
aliases remain explicit; unexplained identifiers are left unresolved.

Checks cover required categories, stock, price freshness, budget, socket, verified
CPU firmware support, memory generation/capacity/module format, case fit, GPU size,
PCIe availability, PSU recommendation/connectors/size, cooler socket/height/RAM
clearance and a single primary-slot M.2 NVMe SSD.

The electrical check is deliberately restricted to a stock 65W CPU and the GPU's
published system-PSU recommendation. It is not a full peak-load simulation.
Memory uses JEDEC defaults; advertised XMP/EXPO speed and QVL status are not promised.
Cooler thermal benchmarks and every motherboard-layout interaction are not checked.
Confirm actual AM5 mounting parts in the cooler box; no older-stock guarantee is made.
The selected case has included fans; no separate case-fan purchase is needed for this demo.

This is sufficient to demonstrate the data path and known failure handling today.
It does not establish future site access, data accuracy or permission to republish.
Before public integration, replace the Icecat demo username with your own free account,
review applicable source terms, and expand catalog matching and compatibility coverage.
