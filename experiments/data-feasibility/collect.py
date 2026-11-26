"""Collect the fixed prototype sample. No application or database connection."""
import json
from pathlib import Path
import probe

BASE = Path(__file__).resolve().parent

if __name__ == "__main__":
    samples = json.loads((BASE / "samples.json").read_text())
    probe.SAMPLES = [(s["category"], s["url"].rsplit("/", 1)[1], s["brand"]) for s in samples]
    probe.ROOT = BASE / "output" / "prototype"
    probe.ROOT.mkdir(parents=True, exist_ok=True)
    probe.run()
