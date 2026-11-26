"""Isolated, read-only feasibility probe. Standard-library Python; no API key or DB.

Uses a fixed small sample from a previously downloaded public sitemap.
Run: python3 probe.py
Writes only report.json and fetched sample HTML/JSON beside this script.
"""
import datetime
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "output"
ROOT.mkdir(exist_ok=True)
UA = "PCPC-Data-Feasibility-Probe/0.1"
SAMPLES = [
    ("SSD", "samsung-ssd-samsung-990-pro-1tb-pci-express-4.0-x4-m.2-2280-4031720.html", "Samsung"),
    ("Motherboard", "asus-placa-de-baza-asus-tuf-gaming-b650-plus-wifi-am5-amd-b650-atx-4051303.html", "ASUS"),
    ("Motherboard", "msi-placa-de-baza-msi-b650-gaming-plus-wifi-am5-amd-b650-atx-4117823.html", "MSI"),
    ("CPU", "amd-procesor-amd-ryzen-7-9700x-3.8ghz-am5-32mb-65w-box-4177297.html", "AMD"),
    ("RAM", "kingston-memorie-kingston-fury-beast-32gb-ddr5-6000mhz-cl30-4171182.html", "Kingston"),
    ("PSU", "be-quiet-sursa-be-quiet-pure-power-12-m-650w-bn342-80-plus-gold-full-modulara-pfc-activ-dc-dc-4097631.html", "be quiet!"),
    ("Case", "asus-carcasa-asus-prime-ap201-minitower-4073226.html", "ASUS"),
    ("Cooler", "noctua-cooler-cpu-noctua-nh-d15-dual-fan-786205.html", "Noctua"),
]


class Microdata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = {}
        self.h1_depth = 0
        self.h1 = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "h1":
            self.h1_depth += 1
        prop = a.get("itemprop")
        value = a.get("content", a.get("href"))
        if prop and value is not None:
            self.values.setdefault(prop, []).append(value)

    def handle_endtag(self, tag):
        if tag == "h1":
            self.h1_depth = max(0, self.h1_depth - 1)

    def handle_data(self, data):
        if self.h1_depth:
            self.h1.append(data)


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as response:
        return response.read().decode("utf-8", errors="replace")


def unique(parser, key):
    values = list(dict.fromkeys(parser.values.get(key, [])))
    if len(values) != 1:
        raise ValueError(f"Expected one unambiguous {key}; received {values}")
    return values[0]


def run():
    robots_url = "https://www.evomag.ro/robots.txt"
    robots_text = fetch(robots_url)
    (ROOT / "www.evomag.ro.robots.txt").write_text(robots_text)
    robots = urllib.robotparser.RobotFileParser(robots_url)
    robots.parse(robots_text.splitlines())
    sitemap = ROOT / "sitemap.txt"
    if not sitemap.exists():
        sitemap.write_text(fetch("https://www.evomag.ro/sitemap_products_componentepc&gaming.xml"))
    tree = ET.fromstring(sitemap.read_text())
    links = [e.text for e in tree.iter() if e.tag.endswith("}loc")]
    report = {"checked_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
              "method": "Direct HTTP GET; HTML microdata; exact retailer MPN passed to documented Icecat demo API",
              "limits": ["Small manually selected sample; not full catalogue coverage",
                         "Robots allowance is not a grant of content reuse rights",
                         "One run does not establish long-term scraping reliability",
                         "Brand mappings are supplied for the sample; MPN is extracted from retailer HTML"],
              "results": []}
    for category, suffix, brand in SAMPLES:
        row = {"category": category, "brand": brand}
        try:
            matches = [u for u in links if u.endswith("/" + suffix)]
            if len(matches) != 1:
                raise ValueError(f"Sitemap match count: {len(matches)}")
            url = matches[0]
            row["retailer_url"] = url
            row["robots_allowed"] = robots.can_fetch(UA, url)
            if not row["robots_allowed"]:
                raise ValueError("Product path disallowed by robots.txt")
            html = fetch(url)
            (ROOT / (suffix + ".html")).write_text(html)
            parser = Microdata()
            parser.feed(html)
            mpn = unique(parser, "mpn")
            price_text = unique(parser, "price")
            visible_prices = re.findall(r'data-price=["\']([0-9.]+)["\']', html)
            if price_text not in visible_prices:
                raise ValueError("Structured price does not match visible offer markup")
            row["price_crosscheck"] = "matches_offer_markup"
            currency = unique(parser, "priceCurrency")
            availability = unique(parser, "availability")
            from decimal import Decimal
            price = Decimal(price_text)
            if currency != "RON" or not price.is_finite() or price <= 0:
                raise ValueError("Invalid price/currency")
            row.update({"retailer_status": "parsed", "title": " ".join(" ".join(parser.h1).split()),
                        "mpn": mpn, "price_ron": str(price), "availability": availability,
                        "eligible_offer": availability.endswith("/InStock")})
            query = urllib.parse.urlencode({"lang": "EN", "shopname": "openicecat-live",
                                            "Brand": brand, "ProductCode": mpn})
            api_url = "https://live.icecat.biz/api?" + query
            row["icecat_url"] = api_url
            try:
                raw = fetch(api_url)
                data = json.loads(raw).get("data", {})
                (ROOT / (suffix + ".icecat.json")).write_text(raw)
                features = []
                for group in data.get("FeaturesGroups", []):
                    for feature in group.get("Features", []):
                        features.append({"id": feature.get("Feature", {}).get("ID"),
                                         "name": feature.get("Feature", {}).get("Name", {}).get("Value"),
                                         "value": feature.get("PresentationValue")})
                if not features:
                    raise ValueError("No Icecat specifications in response")
                info = data.get("GeneralInfo", {})
                row.update({"icecat_status": "free_specs_returned", "icecat_id": info.get("IcecatId"),
                            "icecat_title": info.get("Title"), "icecat_mpn": info.get("BrandPartCode"),
                            "feature_count": len(features), "features": features})
            except urllib.error.HTTPError as error:
                body = error.read().decode(errors="replace")
                try:
                    reason = json.loads(body)
                except ValueError:
                    reason = {"Message": body[:200]}
                row.update({"icecat_status": "unavailable", "icecat_http": error.code, "icecat_error": reason})
        except Exception as error:
            row["error"] = str(error)
        report["results"].append(row)
        (ROOT / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
        print(json.dumps({k: v for k, v in row.items() if k != "features"}, ensure_ascii=False), flush=True)
        time.sleep(1)
    report["summary"] = {
        "samples": len(report["results"]),
        "retailer_parsed": sum(r.get("retailer_status") == "parsed" for r in report["results"]),
        "free_icecat_matches": sum(r.get("icecat_status") == "free_specs_returned" for r in report["results"]),
        "in_stock": sum(r.get("eligible_offer", False) for r in report["results"]),
    }
    (ROOT / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
    print(json.dumps(report["summary"]))


if __name__ == "__main__":
    run()
