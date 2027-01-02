"""Exercise structural inventory checking without claiming observed decisions."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_decision_inventory


class DecisionInventoryProof(unittest.TestCase):
    def test_exact_identity_counts_and_closed_edge_types(self):
        # Synthetic structural checker input only. The TypeScript parser builds
        # the actual inventory separately against all exact source files.
        name = "apps/api/src/source-admission.ts"
        source = (ROOT / name).read_bytes()
        sha = hashlib.sha256(source).hexdigest()
        unit = {"sourceFiles": 1, "files": {name: {"sha256": sha}}}
        row = {"id": "if:0:10", "kind": "if", "start": 0, "end": 10, "anchorStart": 2,
               "anchorEnd": 3, "mode": "boolean", "edges": ["false", "true"]}
        report = {"scope": "js-ts-syntactic-decision-inventory", "qualifies": False,
                  "measurement": "not-yet-reconciled", "sourceFiles": 1, "decisionCount": 1,
                  "edgeCount": 2, "instrumentableEdges": 2,
                  "files": {name: {"sha256": sha,
                                   "length": len(source.decode("utf-8").encode("utf-16-le")) // 2,
                                   "decisions": [row]}}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(unit))
            path = folder / "decision-inventory.json"
            path.write_text(json.dumps(report))
            check_decision_inventory(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(measurement="observed"),
                lambda value: value.update(edgeCount=1),
                lambda value: value["files"][name].update(sha256="0" * 64),
                lambda value: value["files"][name]["decisions"][0].update(anchorEnd=11),
                lambda value: value["files"][name]["decisions"][0].update(mode=None),
                lambda value: value["files"][name]["decisions"][0].update(edges=["true"]),
                lambda value: value["files"][name]["decisions"].append(row),
                lambda value: value["files"].pop(name),
            ):
                modified = copy.deepcopy(report)
                change(modified)
                path.write_text(json.dumps(modified))
                with self.assertRaises(ValueError):
                    check_decision_inventory(folder)


    def test_optional_decision_modes_retain_unsupported_edges(self):
        name = "apps/api/src/main.ts"
        source = (ROOT / name).read_bytes()
        digest = hashlib.sha256(source).hexdigest()
        code = source.decode("utf-8")
        start = len(code[:code.index("route?.id")].encode("utf-16-le")) // 2
        row = {"id": f"optional:{start}:{start + 9}", "kind": "optional",
               "start": start, "end": start + 9, "anchorStart": start,
               "anchorEnd": start + 5, "mode": "nullish", "edges": ["nullish", "present"]}
        report = {"scope": "js-ts-syntactic-decision-inventory", "qualifies": False,
                  "measurement": "not-yet-reconciled", "sourceFiles": 1, "decisionCount": 1,
                  "edgeCount": 2, "instrumentableEdges": 2,
                  "files": {name: {"sha256": digest, "length": len(code.encode("utf-16-le")) // 2,
                                   "decisions": [row]}}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(
                json.dumps({"sourceFiles": 1, "files": {name: {"sha256": digest}}}))
            path = folder / "decision-inventory.json"
            path.write_text(json.dumps(report))
            check_decision_inventory(folder)
            row["mode"] = None
            report["instrumentableEdges"] = 0
            path.write_text(json.dumps(report))
            check_decision_inventory(folder)
            row["mode"] = "boolean"
            report["instrumentableEdges"] = 2
            path.write_text(json.dumps(report))
            with self.assertRaises(ValueError):
                check_decision_inventory(folder)
            row["mode"] = "nullish"
            row["edges"] = ["false", "true"]
            path.write_text(json.dumps(report))
            with self.assertRaises(ValueError):
                check_decision_inventory(folder)


if __name__ == "__main__":
    unittest.main()
