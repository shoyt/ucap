"""Independent line-evidence verifier regression; deliberately tiny mock inputs."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import check_runtime_lines, coverage_priorities


class LineEvidence(unittest.TestCase):
    def test_gap_priorities_are_bounded_and_use_union_not_sum(self):
        lines = {"files": {
            "apps/a.ts": {"total": 30, "covered": 0, "union": {str(n): 0 for n in range(1, 31)}},
            "apps/b.ts": {"total": 2, "covered": 1, "union": {"1": 1, "2": 0}},
            "apps/c.ts": {"total": 1, "covered": 1, "union": {"1": 1}},
        }}
        python = {"files": {"scripts/example.py": {"lines": {"total": 5, "covered": 3}}}}
        raw = [{"files": {"scripts/example.py": {"missing_lines": [2, 3, 4, 5]}}},
               {"files": {"scripts/example.py": {"executed_lines": [2, 4]}}},
               {"files": {"scripts/example.py": {"executed_lines": [2]}}}]
        canonical = {"files": {"apps/b.ts": {
            "metrics": {"branches": {"total": 4, "covered": 2}},
            "incompleteLocations": {"branchParents": 3, "branchPaths": {"total": 1}}}}}
        report = coverage_priorities(lines, canonical, python, raw)
        self.assertIs(report["qualifies"], False)
        self.assertEqual([row["path"] for row in report["javascriptLines"]], ["apps/a.ts", "apps/b.ts"])
        self.assertEqual(report["javascriptLines"][0]["firstMissingLines"], list(range(1, 25)))
        self.assertEqual(report["javascriptLines"][0]["missing"], 30)
        self.assertEqual(report["pythonLines"][0]["firstMissingLines"], [3, 5])
        self.assertEqual(report["runtimeOnlyBranches"][0]["incompleteParents"], 3)
        lines["files"]["apps/b.ts"]["covered"] = 2
        with self.assertRaises(ValueError):
            coverage_priorities(lines, canonical, python, raw)

    def test_union_and_reject_tampering(self):
        path = "packages/core/src/ci-event.ts"
        source = Path(path).read_bytes()
        digest = hashlib.sha256(source).hexdigest()
        counts = dict(total=3, covered=2, baselineTotal=2, baselineCovered=1)
        data = dict(sha256=digest, maxLine=source.count(b"\n")+1,
                    unit={"1": 1, "2": 0}, runtime={"2": 1, "3": 0},
                    union={"1": 1, "2": 1, "3": 0}, **counts)
        report = dict(scope="exact-source-executable-line-union", qualifies=False,
                      summary=counts, files={path: data})
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def write(name, value):
                (folder / name).write_text(json.dumps(value))

            write("coverage-vitest-inventory.json", {"files": {path: {"sha256": digest}},
                  "metrics": {"lines": {"total": 2, "covered": 1}}})
            write("coverage-vitest-raw.json", {"/mock/" + path: {
                "statementMap": {"0": {"start": {"line": 1}}, "1": {"start": {"line": 2}}},
                "s": {"0": 1, "1": 0}}})
            write("coverage-runtime-overlay.json", {"maps": {"mock": {"original": path}}, "browserMaps": {}, "sdkSources": {}, "sdkCiSources": {}, "sdkQuickSources": {}, "evaluatorSources": {}, "evidenceDbSources": {}, "guidanceSources": {}, "provisionSources": {}})
            write("evidence-db-coverage.json", {"coverage": {}})

            def verify():
                write("coverage-runtime-lines.json", report)
                check_runtime_lines(folder)

            verify()
            for key, value in (
                ("sha256", "0"*64), ("runtime", {"2": 0}), ("union", {"1": 1, "2": 1}),
                ("unit", {"1": 0, "2": 1}), ("total", 2), ("maxLine", 99_999),
                ("runtime", {"0": 1, "2": 1, "3": 0}),
            ):
                prior = data[key]
                data[key] = value
                with self.assertRaises(ValueError, msg=key):
                    verify()
                data[key] = prior
            verify()


if __name__ == "__main__":
    unittest.main()
