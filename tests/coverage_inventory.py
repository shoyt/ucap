"""Negative controls for coverage source inventory and aggregate reconciliation."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from coverage_inventory import METRICS, summarize


class CoverageInventory(unittest.TestCase):
    def test_inventory_and_counts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "apps/example/src/entry.ts"
            path.parent.mkdir(parents=True)
            path.write_text("export const value = 1;\n")
            metrics = {name: {"total": 2, "covered": 1, "skipped": 0} for name in METRICS}
            report = {"total": metrics, str(path): metrics}
            result = summarize(root, report)
            self.assertFalse(result["qualifies"])
            self.assertEqual(result["sourceFiles"], 1)
            self.assertEqual(result["metrics"]["lines"]["percent"], 50)
            for changed in (
                    {"total": metrics},
                    {**report, str(root / "apps/example/dist/entry.js"): metrics},
                    {**report, "total": {**metrics, "lines": {"total": 1, "covered": 1, "skipped": 0}}},
                    {**report, str(path): {**metrics, "lines": {"total": 1, "covered": 2, "skipped": 0}}},
                    {**report, "apps/example/src/entry.ts": metrics}):
                with self.assertRaises(ValueError):
                    summarize(root, changed)


if __name__ == "__main__":
    unittest.main()
