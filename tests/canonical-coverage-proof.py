"""Reject altered runtime-map evidence while retaining incomplete source locations."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_runtime_canonical


class CanonicalEvidence(unittest.TestCase):
    def test_verifier_retains_incomplete_locations_and_rejects_tampering(self):
        path = "packages/core/src/ci-event.ts"
        missing = "evaluator/evaluate.mjs"
        digest = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
        other = hashlib.sha256((ROOT / missing).read_bytes()).hexdigest()
        name = "packages/core/dist/ci-event.js"
        artifact = {"kind": "backend", "name": name, "sha256": "0"*64}
        loc = {"start": {"line": 1, "column": 0}, "end": {"line": 1, "column": 1}}
        missing_col = {"start": {"line": 1, "column": 0}, "end": {"line": 1, "column": None}}
        metrics = {"lines": {"total": 1, "covered": 1}, "statements": {"total": 1, "covered": 1},
                   "functions": {"total": 0, "covered": 0}, "branches": {"total": 2, "covered": 2}}
        data = {"sha256": digest, "artifact": artifact, "observations": ["system:final:api"],
                "coverage": {"statementMap": {"0": loc}, "fnMap": {},
                             "branchMap": {"0": {"loc": {"start": {}, "end": {}},
                                                 "locations": [loc, missing_col]}},
                             "s": {"0": 1}, "f": {}, "b": {"0": [1, 1]}},
                "metrics": metrics, "incompleteLocations": {
                    "statements": {"total": 0, "covered": 0}, "functions": {"total": 0, "covered": 0},
                    "branchPaths": {"total": 1, "covered": 1}, "branchParents": 1}}
        report = {"scope": "exact-build-runtime-map-diagnostic", "qualifies": False,
                  "summary": metrics, "byKind": {"backend": metrics},
                  "files": {path: data}, "unitOnly": {missing: other}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def write(filename, value):
                (folder / filename).write_text(json.dumps(value))

            write("coverage-vitest-inventory.json", {"files": {path: {"sha256": digest},
                                                             missing: {"sha256": other}}})
            write("coverage-runtime-overlay.json", {"maps": {name: {"original": path, "compiledSha256": "0"*64}},
                                                    "browserMaps": {}, "sdkSources": {}, "sdkCiSources": {}, "sdkQuickSources": {}, "evaluatorSources": {}, "guidanceSources": {}, "provisionSources": {}})
            write("evaluator-coverage.json", {"fixtures": {}})
            write("guidance-coverage.json", {"scenarios": {}})
            for label in ("bootstrap-duplicate", "bootstrap-created", "bootstrap-repeat", "recovery-valid",
                          "recovery-invalid-json", "recovery-duplicate", "recovery-invalid-utf8", "recovery-oversized"):
                write(f"oneoff-coverage-{label}.json", {"scripts": {}})
            for phase in ("mapped", "hostname-mismatch", "outage-recovery"):
                write(f"directory-coverage-{phase}.json", {"service": {"scripts": {}}})
            for suite in ("system", "access"):
                for phase in ("before-rotation", "before-restore", "final"):
                    scripts = {name: {}} if suite == "system" and phase == "final" else {}
                    write(f"runtime-coverage-{suite}-{phase}.json", {"services": {"api": {"scripts": scripts}}, "children": {"groups": []}})
            write("coverage-runtime-canonical.json", report)
            check_runtime_canonical(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value["unitOnly"].clear(),
                lambda value: value["files"][path].update(observations=[]),
                lambda value: value["files"][path]["coverage"]["s"].update({"0": -1}),
                lambda value: value["files"][path]["coverage"]["b"].update({"0": [1]}),
                lambda value: value["files"][path]["coverage"]["statementMap"]["0"]["start"].update(line=0),
                lambda value: value["files"][path]["incompleteLocations"]["branchPaths"].update(covered=0),
                lambda value: value["summary"]["branches"].update(total=3),
            ):
                modified = copy.deepcopy(report)
                change(modified)
                write("coverage-runtime-canonical.json", modified)
                with self.assertRaises(ValueError):
                    check_runtime_canonical(folder)
            # A valid raw observation inventory cannot give an unobserved source credit.
            write("runtime-coverage-system-final.json", {"services": {"api": {"scripts": {}}}, "children": {"groups": []}})
            report["files"][path]["observations"] = []
            write("coverage-runtime-canonical.json", report)
            with self.assertRaises(ValueError):
                check_runtime_canonical(folder)


if __name__ == "__main__":
    unittest.main()
