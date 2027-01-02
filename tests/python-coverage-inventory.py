"""Test Python source-inventory reconciliation, not Python execution coverage."""
import copy
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from python_coverage_inventory import summarize, combine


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


    def test_host_union_requires_same_executable_locations_and_actual_entrypoints(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "scripts").mkdir()
            paths = ["scripts/check-host.py", "scripts/provision-synthetic-git.py", "scripts/ucap.py"]
            for path in paths:
                (root / path).write_text("if x:\n    print(1)\nelse:\n    print(2)\n")

            def report(hits, branches):
                missing = sorted({1, 2, 4} - set(hits))
                arcs = [[1, 2], [1, 4]]
                remaining = [arc for arc in arcs if arc not in branches]
                summary = {"num_statements": 3, "covered_lines": len(hits),
                           "missing_lines": len(missing), "excluded_lines": 0,
                           "num_branches": 2, "covered_branches": len(branches),
                           "missing_branches": len(remaining)}
                data = {"executed_lines": hits, "missing_lines": missing, "excluded_lines": [],
                        "executed_branches": branches, "missing_branches": remaining,
                        "summary": summary}
                return {"meta": {"version": "7.17.0", "branch_coverage": True},
                        "files": {path: copy.deepcopy(data) for path in paths},
                        "totals": {key: value * len(paths) for key, value in summary.items()}}

            reports = {"unit": report([1, 2], [[1, 2]]), "system": report([1, 4], [[1, 4]]),
                       "access": report([], [])}
            result = combine(root, reports)
            self.assertFalse(result["qualifies"])
            self.assertEqual(result["metrics"], {"lines": {"total": 9, "covered": 9},
                                                 "branches": {"total": 6, "covered": 6}})
            # The real access suite can run no file-based production Python.
            # Coverage.py then reports zero lines and does not emit a branch inventory.
            empty_access = report([], [])
            empty_access["meta"]["branch_coverage"] = False
            for data in empty_access["files"].values():
                for key in ("executed_branches", "missing_branches"):
                    del data[key]
                for key in ("covered_branches", "missing_branches", "num_branches"):
                    del data["summary"][key]
            for key in ("covered_branches", "missing_branches", "num_branches"):
                del empty_access["totals"][key]
            empty_reports = {**reports, "access": empty_access}
            result_empty = combine(root, empty_reports)
            self.assertEqual(result_empty["metrics"], result["metrics"])
            self.assertIsNone(result_empty["suiteMetrics"]["access"]["branches"])
            self.assertEqual(result_empty["suiteStatus"]["access"], "zero-source-execution-no-branch-measurement")
            for change in (
                lambda value: value["access"]["files"][paths[0]].update(executed_lines=[1]),
                lambda value: value["access"]["files"][paths[0]].update(missing_lines=[1, 2, 3]),
                lambda value: value["access"]["files"][paths[0]].update(executed_branches=[]),
                lambda value: value["access"]["totals"].update(covered_lines=1),
                lambda value: value["access"]["files"].pop(paths[0]),
            ):
                changed = copy.deepcopy(empty_reports)
                change(changed)
                with self.assertRaises(ValueError):
                    combine(root, changed)
            for change in (
                lambda value: value.pop("access"),
                lambda value: value.update(system=report([], [])),
                lambda value: value["system"]["files"][paths[0]].update(executed_lines=[1, 3]),
                lambda value: value["system"]["files"][paths[0]].update(executed_branches=[[1, 3]]),
            ):
                changed = copy.deepcopy(reports)
                change(changed)
                with self.assertRaises(ValueError):
                    combine(root, changed)


    def test_lifecycle_union_uses_all_real_verifier_paths_without_summing_hits(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "scripts").mkdir()
            paths = ["scripts/check-host.py", "scripts/provision-synthetic-git.py", "scripts/ucap.py",
                     "scripts/verify_results.py", "scripts/verify-provenance.py",
                     "scripts/verify-1c.py", "scripts/readiness.py",
                     "scripts/image_review.py", "scripts/alpine_review.py"]
            for path in paths:
                (root / path).write_text("if x:\n    print(1)\nelse:\n    print(2)\n")

            def report(hits, arcs):
                data = {"executed_lines": hits, "missing_lines": sorted({1, 2, 4} - set(hits)),
                        "excluded_lines": [], "executed_branches": arcs,
                        "missing_branches": [arc for arc in [[1, 2], [1, 4]] if arc not in arcs]}
                data["summary"] = {"num_statements": 3, "covered_lines": len(hits),
                                   "missing_lines": 3-len(hits), "excluded_lines": 0,
                                   "num_branches": 2, "covered_branches": len(arcs),
                                   "missing_branches": 2-len(arcs)}
                return {"meta": {"version": "7.17.0", "branch_coverage": True},
                        "files": {path: copy.deepcopy(data) for path in paths},
                        "totals": {key: value * len(paths) for key, value in data["summary"].items()}}

            reports = {"unit": report([1, 2], [[1, 2]]), "system": report([1, 2], [[1, 2]]),
                       "access": report([], []), "lifecycle": report([1, 4], [[1, 4]])}
            combined = combine(root, reports)
            self.assertEqual(combined["scope"], "python-unit-host-and-verification-lifecycle-source-only")
            self.assertEqual(combined["metrics"], {"lines": {"total": 27, "covered": 27},
                                                   "branches": {"total": 18, "covered": 18}})
            self.assertFalse(combined["qualifies"])
            changed = {**reports, "lifecycle": report([], [])}
            with self.assertRaises(ValueError):
                combine(root, changed)


if __name__ == "__main__":
    unittest.main()
