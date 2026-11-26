"""Offline checks of failure handling using the collected real product sample."""
import copy
import datetime as dt
import json
import unittest
from pathlib import Path

import build_demo as demo

BASE = Path(__file__).resolve().parent


class BuildDemoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = json.loads((BASE / "prototype-snapshot.json").read_text())
        overrides = json.loads((BASE / "manufacturer-specs.json").read_text())["products"]
        cls.now = dt.datetime.fromisoformat(cls.raw["checked_at_utc"])
        cls.catalogue = [demo.normalise(r, cls.raw["checked_at_utc"], overrides) for r in cls.raw["results"]]
        cls.build, _ = demo.select(cls.catalogue, 1200000, cls.now)
        assert cls.build is not None, "Collected sample must produce the demonstration build"

    def setUp(self):
        self.parts = copy.deepcopy(self.build["parts"])

    def part(self, category):
        return next(p for p in self.parts if p["category"] == category)

    def assert_blocked(self, check_name):
        checks = demo.validate(self.parts, 1200000, self.now)
        self.assertTrue(any(c["name"] == check_name and c["status"] != "pass" for c in checks), checks)

    def test_real_build_passes_and_has_exact_total(self):
        self.assertTrue(all(c["status"] == "pass" for c in demo.validate(self.parts, 1200000, self.now)))
        self.assertEqual(sum(p["price_bani"] for p in self.parts), self.build["total_bani"])

    def test_too_low_budget_returns_no_build(self):
        best, _ = demo.select(self.catalogue, 10000, self.now)
        self.assertIsNone(best)

    def test_price_missing_is_not_treated_as_zero(self):
        self.part("GPU")["price_bani"] = None
        self.assert_blocked("Budget and prices")

    def test_out_of_stock_blocks_build(self):
        self.part("CPU")["available"] = False
        self.assert_blocked("Availability")

    def test_blocked_fetch_does_not_reuse_old_offer(self):
        self.part("CPU")["import_error"] = "HTTP Error 403: Forbidden"
        self.assert_blocked("Availability")

    def test_stale_price_blocks_build(self):
        self.part("CPU")["checked_at"] = (self.now - dt.timedelta(hours=25)).isoformat()
        self.assert_blocked("Price freshness")

    def test_unknown_socket_blocks_build(self):
        self.part("CPU")["specs"]["socket"] = None
        self.assert_blocked("CPU socket")

    def test_ddr4_cannot_replace_ddr5(self):
        self.part("RAM")["specs"]["memory_type"] = "DDR4"
        self.assert_blocked("RAM generation")

    def test_atx_board_cannot_fit_ap201(self):
        self.part("Case")["specs"]["motherboard_forms"] = ["microatx", "miniitx"]
        self.assert_blocked("Motherboard fits case")

    def test_tall_cooler_is_rejected(self):
        self.part("Cooler")["specs"]["height_mm"] = 165
        self.assert_blocked("Cooler height")

    def test_wrong_gpu_power_connector_is_unknown(self):
        self.part("GPU")["specs"]["power_connectors"] = "1x 16-pin"
        self.assert_blocked("GPU power connectors")

    def test_missing_firmware_evidence_blocks_build(self):
        self.part("Motherboard")["field_sources"].pop("supported_cpu_mpns")
        self.assert_blocked("CPU firmware support")

    def test_missing_category_blocks_build(self):
        self.parts = [p for p in self.parts if p["category"] != "PSU"]
        self.assert_blocked("Required categories")

    def test_units_and_unknown_units(self):
        self.assertEqual(demo.millimetres("16 cm"), 160)
        self.assertEqual(demo.millimetres("158 mm"), 158)
        self.assertIsNone(demo.millimetres("unknown"))


if __name__ == "__main__":
    unittest.main()
