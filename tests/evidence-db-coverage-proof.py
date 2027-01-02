"""Mock verification inputs; never counted as executed database evidence."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_evidence_db_coverage, EVIDENCE_DB_MATERIALS


class EvidenceDatabaseProof(unittest.TestCase):
    def test_rejects_missing_tests_sources_and_invalid_counters(self):
        sources = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                   for package in ("core", "evidence") for p in (ROOT / "packages" / package / "src").glob("*.ts")}
        tests = {"tests/evidence-pg.test.ts": ["database"], "tests/evidence.test.ts": ["envelope"]}
        location = {"start": {"line": 1, "column": 0}, "end": {"line": 1, "column": 0}}
        coverage = {path: {"path": "/work/" + path, "statementMap": {"0": location}, "s": {"0": 1},
                           "fnMap": {}, "f": {}, "branchMap": {}, "b": {}} for path in sources}
        report = {"scope": "disposable-postgresql-evidence-source-v8", "qualifies": False,
                  "materials": {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                                for path in EVIDENCE_DB_MATERIALS},
                  "sources": sources, "tests": tests, "coverage": coverage}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                {"files": {path: {"sha256": digest} for path, digest in sources.items()}}))
            (folder / "evidence-tests.json").write_text(json.dumps(
                {"success": True, "numTotalTests": 2, "numPassedTests": 2,
                 "testResults": [{"name": path, "assertionResults": [{"title": title, "status": "passed"}]}
                                 for path, (title,) in tests.items()]}))
            path = folder / "evidence-db-coverage.json"
            path.write_text(json.dumps(report))
            check_evidence_db_coverage(folder)
            index = "packages/evidence/src/index.ts"
            incomplete = copy.deepcopy(report)
            incomplete["coverage"][index]["statementMap"]["0"]["end"]["column"] = None
            path.write_text(json.dumps(incomplete))
            check_evidence_db_coverage(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value["materials"].clear(),
                lambda value: value["sources"].pop(index),
                lambda value: value["tests"]["tests/evidence-pg.test.ts"].clear(),
                lambda value: value["coverage"].pop(index),
                lambda value: value["coverage"][index]["s"].update({"0": -1}),
                lambda value: value["coverage"][index]["s"].update({"0": 0}),
                lambda value: value["coverage"][index]["statementMap"]["0"]["end"].update(line=999999),
                lambda value: value["coverage"][index]["statementMap"]["0"]["end"].update(column=999999),
                lambda value: value["coverage"][index].update(path="/foreign/index.ts"),
            ):
                bad = copy.deepcopy(report)
                change(bad)
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    check_evidence_db_coverage(folder)


if __name__ == "__main__":
    unittest.main()
