"""Reject forged or incomplete evidence for the partial critical mutation catalog."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_critical_file_mutations


class MutationEvidence(unittest.TestCase):
    def test_reject_tampering(self):
        source = "packages/evidence/src/files.ts"
        catalog = "tests/evidence-file-mutations.json"
        entries = json.loads((ROOT / catalog).read_text())
        paths = [source, "packages/evidence/src/envelope.ts", catalog,
                 "tests/evidence-files.test.ts", "tests/evidence-file-mutations.mjs"]
        original = (ROOT / source).read_text()
        # This is a mock verifier input, never counted as behavioral evidence.
        report = {"scope": "partial-critical-catalog-evidence-files", "qualifies": False,
                  "materials": {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in paths},
                  "baseline": {"exitCode": 0, "tests": sorted({e["expectedTest"] for e in entries})},
                  "total": len(entries), "detected": len(entries), "outcomes": []}
        for entry in entries:
            report["outcomes"].append({"id": entry["id"], "expectedTest": entry["expectedTest"],
                                       "mutatedSha256": hashlib.sha256(original.replace(entry["before"],
                                                                                       entry["after"], 1).encode()).hexdigest(),
                                       "result": "behavior-detected", "exitCode": 1,
                                       "failedTests": [entry["expectedTest"]],
                                       "assertionFailedTests": [entry["expectedTest"]]})
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            path = folder / "critical-mutations-evidence-files.json"
            path.write_text(json.dumps(report))
            check_critical_file_mutations(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(detected=0),
                lambda value: value["baseline"]["tests"].pop(),
                lambda value: value["outcomes"].pop(),
                lambda value: value["materials"].update({source: "0" * 64}),
                lambda value: value["outcomes"][0].update(mutatedSha256="0" * 64),
                lambda value: value["outcomes"][0].update(exitCode=0),
                lambda value: value["outcomes"][0].update(result="infrastructure-error"),
                lambda value: value["outcomes"][0].update(assertionFailedTests=[]),
            ):
                changed = copy.deepcopy(report)
                change(changed)
                path.write_text(json.dumps(changed))
                with self.assertRaises(ValueError):
                    check_critical_file_mutations(folder)


if __name__ == "__main__":
    unittest.main()
