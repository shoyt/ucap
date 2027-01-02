"""Test Python source-inventory reconciliation, not Python execution coverage."""
import copy
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from python_coverage_inventory import summarize


class PythonInventory(unittest.TestCase):
    def test_fail_closed_inventory_and_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "scripts").mkdir()
            (root / "scripts/sample.py").write_text("if True:\n    print(1)\n")
            summary = {"num_statements": 2, "covered_lines": 1, "missing_lines": 1,
                       "excluded_lines": 0, "num_branches": 2, "covered_branches": 1,
                       "missing_branches": 1}
            data = {"executed_lines": [1], "missing_lines": [2], "excluded_lines": [],
                    "executed_branches": [[1, 2]], "missing_branches": [[1, -1]],
                    "summary": summary}
            report = {"meta": {"version": "7.17.0", "branch_coverage": True},
                      "files": {"scripts/sample.py": data}, "totals": summary}
            result = summarize(root, report)
            self.assertEqual(result["metrics"]["branches"], {"total": 2, "covered": 1})
            self.assertFalse(result["qualifies"])
            for mutate in (
                lambda value: value["meta"].update(branch_coverage=False),
                lambda value: value["files"].clear(),
                lambda value: value["files"]["scripts/sample.py"].update(excluded_lines=[2]),
                lambda value: value["files"]["scripts/sample.py"].update(executed_lines=[1, 2]),
                lambda value: value["files"]["scripts/sample.py"].update(missing_branches=[[1, 2]]),
                lambda value: value["totals"].update(covered_lines=2),
            ):
                changed = copy.deepcopy(report)
                mutate(changed)
                with self.assertRaises(ValueError):
                    summarize(root, changed)
            (root / "scripts/omitted.py").write_text("print(2)\n")
            with self.assertRaises(ValueError):
                summarize(root, report)


if __name__ == "__main__":
    unittest.main()
