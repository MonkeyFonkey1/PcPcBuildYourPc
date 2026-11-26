"""Free-data proof of concept, isolated from the app. Python 3, no packages.

Offline: python3 build_demo.py --budget 12000
Live:    python3 build_demo.py --refresh --budget 12000
"""
import argparse
import datetime as dt
import html
import itertools
import json
import math
import re
import subprocess
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

BASE = Path(__file__).resolve().parent
CATEGORIES = ("CPU", "Motherboard", "RAM", "GPU", "SSD", "PSU", "Case", "Cooler")


def number(value):
    if value is None:
        return None
    m = re.search(r"\d+(?:\.\d+)?", str(value))
    return float(m.group()) if m else None


def millimetres(value):
    if not isinstance(value, str):
        return None
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(mm|cm)\s*", value)
    return float(m[1]) * (10 if m[2] == "cm" else 1) if m else None


def form(value):
    return re.sub(r"[\s-]", "", value.lower()) if value else None


def memory_type(value):
    m = re.search(r"DDR\d", value or "")
    return m.group() if m else None


def normalise(row, checked_at, overrides):
    features = {f["name"]: f["value"] for f in row.get("features", [])}
    get = features.get
    specs = {}
    category = row["category"]
    if category == "Motherboard":
        specs = {"socket": (get("Processor socket") or "").replace("Socket ", "") or None,
                 "memory_type": memory_type(get("Supported memory types")),
                 "form": form(get("Motherboard form factor")),
                 "ram_slots": number(get("Number of memory slots")),
                 "max_memory_gb": number(get("Maximum internal memory")),
                 "m2_slots": number(get("Number of M.2 (M) slots"))}
    elif category == "RAM":
        specs = {"memory_type": memory_type(get("Internal memory type")),
                 "capacity_gb": number(get("Internal memory")),
                 "modules": number(get("Memory layout (modules x size)")),
                 "dimm": "DIMM" in (get("Memory form factor") or "") and "SO-DIMM" not in (get("Memory form factor") or "") if get("Memory form factor") else None,
                 "unbuffered": "unbuffered" in get("Buffered memory type").lower() if get("Buffered memory type") else None,
                 "height_mm": millimetres(get("Height"))}
    elif category == "GPU":
        specs = {"length_mm": millimetres(get("Length")), "slots": number(get("Number of slots")),
                 "min_psu_w": number(get("Minimum system power supply")),
                 "power_connectors": get("Supplementary power connectors"),
                 "pcie": "PCI Express" in get("Interface type") if get("Interface type") else None}
    elif category == "SSD":
        specs = {"form": get("SSD form factor"), "nvme": get("NVMe") == "Yes" if get("NVMe") else None,
                 "m2_size": str(int(number(get("M.2 SSD size")))) if number(get("M.2 SSD size")) else None}
    elif category == "PSU":
        specs = {"wattage": number(get("Total power")), "length_mm": millimetres(get("Depth")),
                 "form": form(get("Power supply unit (PSU) form factor")),
                 "pcie_8pin": number(get("PCI Express power connectors (6+2 pin)")),
                 "eps_8pin": get("EPS power connector (4+4 pin)") == "Yes" if get("EPS power connector (4+4 pin)") else None,
                 "atx_24pin": get("ATX power connector (20+4 pin)") == "Yes" if get("ATX power connector (20+4 pin)") else None}
    elif category == "Case":
        specs = {"motherboard_forms": [form(v) for v in get("Supported motherboard form factors").split(",")] if get("Supported motherboard form factors") else None,
                 "gpu_max_mm": millimetres(get("Maximum graphics card length")),
                 "cooler_max_mm": millimetres(get("Maximum CPU cooler height")),
                 "psu_max_mm": millimetres(get("Maximum PSU length")),
                 "expansion_slots": number(get("Number of expansion slots"))}
    field_sources = {k: row.get("icecat_url") for k, v in specs.items() if v is not None}
    for entry in overrides.get(row.get("mpn"), []):
        specs.update(entry["fields"])
        field_sources.update({k: entry["source"] for k in entry["fields"]})
    bani = None
    if row.get("retailer_status") == "parsed" and not row.get("error"):
        price = Decimal(row["price_ron"])
        if price.is_finite() and price > 0 and price * 100 == (price * 100).to_integral_value():
            bani = int(price * 100)
    return {"category": category, "mpn": row.get("mpn"), "title": row.get("title", "Unparsed product"),
            "url": row.get("retailer_url"), "price_bani": bani,
            "available": row.get("availability") == "https://schema.org/InStock",
            "checked_at": checked_at, "import_error": row.get("error"),
            "icecat_status": row.get("icecat_status"), "specs": specs, "field_sources": field_sources,
            "has_manufacturer_enrichment": bool(overrides.get(row.get("mpn")))}


def validate(parts, budget_bani, now=None):
    """Unknown critical data blocks selection. Validates this limited desktop scope."""
    now = now or dt.datetime.now(dt.timezone.utc)
    checks = []

    def check(name, fn):
        try:
            result, detail = fn()
            checks.append({"name": name, "status": "pass" if result else "fail", "detail": detail})
        except (ValueError, TypeError, KeyError) as error:
            checks.append({"name": name, "status": "unknown", "detail": str(error)})

    grouped = {c: [p for p in parts if p["category"] == c] for c in CATEGORIES}
    if len(parts) != len(CATEGORIES) or any(len(v) != 1 for v in grouped.values()):
        return [{"name": "Required categories", "status": "fail", "detail": "Exactly one of each of the eight categories is required."}]
    b = {c: v[0] for c, v in grouped.items()}

    def spec(category, field):
        value = b[category]["specs"].get(field)
        if value is None or not b[category]["field_sources"].get(field):
            raise ValueError(f"Missing sourced specification: {category}.{field}")
        return value

    def pricing():
        prices = [p["price_bani"] for p in parts]
        if any(not isinstance(v, int) or v <= 0 for v in prices):
            raise ValueError("Missing or invalid price; never substituted with zero")
        total = sum(prices)
        return total <= budget_bani, f"{total / 100:.2f} RON / {budget_bani / 100:.2f} RON; delivery and OS excluded"

    def freshness():
        for p in parts:
            age = (now - dt.datetime.fromisoformat(p["checked_at"])).total_seconds()
            if not 0 <= age <= 86400:
                return False, "An offer is older than 24 hours or has a future timestamp"
        return True, "All offer checks are less than 24 hours old"

    def firmware():
        support = spec("Motherboard", "supported_cpu_mpns")
        return b["CPU"]["mpn"] in support, str(support.get(b["CPU"]["mpn"], "CPU support not verified"))

    def gpu_connectors():
        connectors = spec("GPU", "power_connectors")
        m = re.fullmatch(r"(\d+)x\s*8-pin", connectors)
        if not m:
            raise ValueError("GPU connector arrangement not implemented in this prototype")
        return spec("PSU", "pcie_8pin") >= int(m[1]), connectors

    check("Budget and prices", pricing)
    check("Availability", lambda: (all(p["available"] and not p["import_error"] for p in parts), "All eight offers must be in stock and parsed successfully"))
    check("Price freshness", freshness)
    check("CPU socket", lambda: (spec("CPU", "socket") == spec("Motherboard", "socket"), "CPU and motherboard sockets match"))
    check("CPU firmware support", firmware)
    check("RAM generation", lambda: (spec("CPU", "memory_type") == spec("Motherboard", "memory_type") == spec("RAM", "memory_type"), "CPU, board and RAM use the same DDR generation"))
    check("RAM capacity and slots", lambda: (spec("RAM", "modules") <= spec("Motherboard", "ram_slots") and spec("RAM", "capacity_gb") <= min(spec("Motherboard", "max_memory_gb"), spec("CPU", "max_memory_gb")), "Module count and total capacity are within limits"))
    check("RAM module format", lambda: (spec("RAM", "dimm") and spec("RAM", "unbuffered"), "Desktop unbuffered DIMM; JEDEC defaults, no promised overclock"))
    check("Motherboard fits case", lambda: (spec("Motherboard", "form") in spec("Case", "motherboard_forms"), f"{spec('Motherboard', 'form')} motherboard"))
    check("GPU length", lambda: (spec("GPU", "length_mm") <= spec("Case", "gpu_max_mm"), f"{spec('GPU', 'length_mm'):g} mm / {spec('Case', 'gpu_max_mm'):g} mm"))
    check("GPU slots", lambda: (math.ceil(spec("GPU", "slots")) <= spec("Case", "expansion_slots"), "Enough expansion slots for this single GPU"))
    check("GPU interface", lambda: (spec("GPU", "pcie") and spec("Motherboard", "gpu_pcie_slot"), "PCIe card and slot; older slot generation may reduce bandwidth"))
    check("PSU recommendation", lambda: (spec("PSU", "wattage") >= spec("GPU", "min_psu_w") and spec("CPU", "tdp_w") <= 65, f"{spec('PSU', 'wattage'):g} W PSU / {spec('GPU', 'min_psu_w'):g} W GPU system recommendation; stock 65 W CPU scope"))
    check("GPU power connectors", gpu_connectors)
    check("Motherboard power connectors", lambda: (spec("PSU", "eps_8pin") and spec("PSU", "atx_24pin"), "24-pin ATX and 8-pin EPS available"))
    check("PSU fit", lambda: (spec("PSU", "form") == "atx" and spec("PSU", "length_mm") <= spec("Case", "psu_max_mm"), f"{spec('PSU', 'length_mm'):g} mm / {spec('Case', 'psu_max_mm'):g} mm"))
    check("Cooler socket", lambda: (spec("CPU", "socket") in spec("Cooler", "sockets"), "AM5 mounting supported; verify kit in the box"))
    check("Cooler height", lambda: (spec("Cooler", "height_mm") <= spec("Case", "cooler_max_mm"), f"{spec('Cooler', 'height_mm'):g} mm / {spec('Case', 'cooler_max_mm'):g} mm"))
    check("Cooler RAM clearance", lambda: (spec("Cooler", "ram_overhang") is False, "Selected cooler does not overhang RAM slots"))
    check("NVMe storage", lambda: (spec("SSD", "form") == "M.2" and spec("SSD", "nvme") and spec("SSD", "m2_size") in spec("Motherboard", "m2_sizes") and spec("Motherboard", "m2_pcie") and spec("Motherboard", "m2_slots") >= 1, "Single M.2 2280 NVMe drive; use primary M.2 slot"))
    return checks


def select(catalogue, budget_bani, now=None, min_ram=16):
    groups = []
    for category in CATEGORIES:
        group = [p for p in catalogue if p["category"] == category and p["available"] and p["price_bani"] and not p["import_error"] and any(v is not None for v in p["specs"].values())]
        if category == "RAM":
            group = [p for p in group if (p["specs"].get("capacity_gb") or 0) >= min_ram]
        groups.append(group)
    best = None
    examined = 0
    for parts in itertools.product(*groups):
        examined += 1
        total = sum(p["price_bani"] for p in parts)
        if total > budget_bani or best and total >= best["total_bani"]:
            continue
        checks = validate(parts, budget_bani, now)
        if all(c["status"] == "pass" for c in checks):
            best = {"parts": list(parts), "total_bani": total, "checks": checks}
    return best, examined


def write_report(result, dest):
    summary = result["collection_summary"]
    lines = ["Free component data prototype", "", f"Offer snapshot: {result['checked_at']}",
             f"Collection: {summary['samples']} attempted, {summary['retailer_parsed']} parsed, {summary['free_icecat_matches']} free Icecat matches, {summary['in_stock']} in stock.",
             "Manufacturer additions are manually curated and source-linked, not automated.",
             "", f"Demo budget: {result['budget_ron']} RON; minimum RAM: {result['min_ram_gb']} GB",
             "Selection: cheapest passing combination in this tiny sample, not a performance recommendation.", ""]
    best = result["build"]
    if best:
        lines.append(f"BUILD: {best['total_bani'] / 100:.2f} RON (parts only)")
        for p in best["parts"]:
            lines.extend([f"{p['category']}: {p['title']} — {p['price_bani'] / 100:.2f} RON", f"  {p['mpn']}", f"  {p['url']}"])
        lines.extend(["", "CHECKS"])
        lines.extend(f"{c['status'].upper()}: {c['name']} — {c['detail']}" for c in best["checks"])
    else:
        lines.append("NO BUILD: no complete combination passes all checks under the requested budget.")
    lines.extend(["", "LIMITS", *result["limitations"], "", "IMPORT GAPS"])
    lines.extend(f"{p['category']} {p['mpn'] or p['url']}: {p['import_error'] or p['icecat_status']}" for p in result["catalogue"] if p["import_error"] or p["icecat_status"] != "free_specs_returned")
    text = "\n".join(lines)
    (dest / "demo-report.txt").write_text(text + "\n")
    # A local readable artifact, with no scripts, third-party assets or remote requests.
    (dest / "demo-report.html").write_text('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>PCPC free-data experiment</title><style>body{font:16px/1.6 system-ui;margin:40px auto;max-width:1000px;padding:0 24px;color:#182332;background:#f7f9fc}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:white;border:1px solid #dae1eb;padding:28px;border-radius:12px}</style><h1>PCPC free-data experiment</h1><pre>' + html.escape(text) + '</pre></html>')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--budget", default="12000")
    parser.add_argument("--min-ram", type=int, default=16)
    parser.add_argument("--refresh", action="store_true", help="Fetch all 24 products again; otherwise use supplied offline snapshot")
    args = parser.parse_args()
    try:
        budget = Decimal(args.budget)
        if not budget.is_finite() or budget <= 0 or budget * 100 != (budget * 100).to_integral_value():
            raise ValueError()
    except (InvalidOperation, ValueError):
        parser.error("Budget must be a positive RON amount with at most two decimal places")
    if args.min_ram <= 0:
        parser.error("Minimum RAM must be positive")
    source = BASE / "prototype-snapshot.json"
    if args.refresh:
        subprocess.run([sys.executable, str(BASE / "collect.py")], check=True)
        source = BASE / "output" / "prototype" / "report.json"
    raw = json.loads(source.read_text())
    overrides = json.loads((BASE / "manufacturer-specs.json").read_text())["products"]
    catalogue = [normalise(row, raw["checked_at_utc"], overrides) for row in raw["results"]]
    # Offline replay uses the recorded time, explicitly labelled; live uses current time.
    now = dt.datetime.now(dt.timezone.utc) if args.refresh else dt.datetime.fromisoformat(raw["checked_at_utc"])
    best, examined = select(catalogue, int(budget * 100), now, args.min_ram)
    result = {"mode": "live" if args.refresh else "offline replay at snapshot time", "checked_at": raw["checked_at_utc"],
              "budget_ron": str(budget), "min_ram_gb": args.min_ram, "collection_summary": raw["summary"],
              "combinations_examined": examined, "build": best, "catalogue": catalogue,
              "limitations": ["Offline replay validates at the recorded snapshot time; use --refresh for new offers.",
                              "Only the listed checks are implemented; not a universal compatibility guarantee or a purchase recommendation.",
                              "Small fixed sample; manufacturer specifications and BIOS support were manually reviewed.",
                              "JEDEC memory defaults assumed; XMP/EXPO speed, QVL status and thermal benchmarks are not validated.",
                              "Stock CPU/GPU settings, no additional PCIe cards or radiators; primary GPU/M.2 slots assumed.",
                              "Confirm the cooler includes the AM5 kit; case/cooler clearances have little tolerance.",
                              "Prices exclude shipping, peripherals, assembly and OS. No paid API or AI is used.",
                              "Source access over time and permission to republish content have not been established."]}
    dest = BASE / "output"
    dest.mkdir(exist_ok=True)
    (dest / "demo-result.json").write_text(json.dumps(result, indent=2, ensure_ascii=False))
    write_report(result, dest)
    print(f"Mode: {result['mode']}; checked {examined} combinations")
    print(f"Build: {best['total_bani'] / 100:.2f} RON" if best else "No complete build within budget passes all checks")
    print(f"Report: {dest / 'demo-report.html'}")


if __name__ == "__main__":
    main()
