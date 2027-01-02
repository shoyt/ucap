"""Reject forged provision behavior/coverage records; no container access in this suite."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import (PROVISION_SOURCE, PROVISION_SCENARIOS, PROJECT_GUARD_SCENARIOS,
                            check_provision_coverage, check_project_guard)


class ProvisionEvidence(unittest.TestCase):
    def test_rejects_incomplete_or_changed_provision_evidence(self):
        source = (ROOT / PROVISION_SOURCE).read_bytes()
        digest = hashlib.sha256(source).hexdigest()
        materials = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                     for path in (PROVISION_SOURCE, "tests/provision-coverage.py",
                                  "tests/provision-coverage-child.mjs")}
        scripts = {PROVISION_SOURCE: {"sha256": digest, "functions": [
            {"functionName": "", "isBlockCoverage": True,
             "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}
        ]}}
        record = {"scope": "disposable-provision-native-v8", "qualifies": False,
                  "project": "ucap-provision-00000000-0000-4000-8000-000000000000",
                  "image": "sha256:" + "a" * 64, "sourceInventory": {PROVISION_SOURCE: digest},
                  "sourceLengths": {PROVISION_SOURCE: len(source.decode("utf-8").encode("utf-16-le")) // 2},
                  "materials": materials, "cleanupVerified": True,
                  "scenarios": {label: {"exitCode": code, "observation": result,
                                         "scripts": copy.deepcopy(scripts)}
                                for label, (code, result) in PROVISION_SCENARIOS.items()}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                {"files": {PROVISION_SOURCE: {"sha256": digest}}}))
            proof = folder / "provision-coverage.json"
            proof.write_text(json.dumps(record))
            check_provision_coverage(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(cleanupVerified=False),
                lambda value: value.update(project="ucap"),
                lambda value: value.update(image="wrong"),
                lambda value: value["materials"].update({PROVISION_SOURCE: "0" * 64}),
                lambda value: value["sourceInventory"].update({PROVISION_SOURCE: "0" * 64}),
                lambda value: value["scenarios"].pop("missing-key"),
                lambda value: value["scenarios"]["password-content"].update(exitCode=0),
                lambda value: value["scenarios"]["stage"].update(observation="preserved"),
                lambda value: value["scenarios"]["repeat"]["scripts"][PROVISION_SOURCE]["functions"][0]["ranges"][0].update(count=0),
                lambda value: value["scenarios"]["repeat"]["scripts"][PROVISION_SOURCE]["functions"][0]["ranges"][0].update(endOffset=999999),
                lambda value: value["scenarios"]["repeat"].update(secret="unexpected"),
            ):
                changed = copy.deepcopy(record)
                change(changed)
                proof.write_text(json.dumps(changed))
                with self.assertRaises(ValueError):
                    check_provision_coverage(folder)


    def test_rejects_changed_project_guard_outcomes(self):
        materials = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                     for path in ("scripts/prepare-project.py", "scripts/launcher.py",
                                  PROVISION_SOURCE, "compose.yaml", "tests/runtime-coverage.compose.yaml",
                                  "tests/project-guard-live.py")}
        record = {"scope": "disposable-project-volume-guard", "qualifies": False,
                  "project": "ucap-guard-00000000-0000-4000-8000-000000000000",
                  "cleanupVerified": True, "scenarios": dict(PROJECT_GUARD_SCENARIOS),
                  "materials": materials}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            proof = folder / "project-guard.json"
            proof.write_text(json.dumps(record))
            check_project_guard(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(cleanupVerified=False),
                lambda value: value.update(project="ucap"),
                lambda value: value["scenarios"].pop("missing-all-secrets"),
                lambda value: value["scenarios"].update({"missing-pgdata": "created"}),
                lambda value: value["materials"].update({"scripts/prepare-project.py": "0" * 64}),
            ):
                changed = copy.deepcopy(record)
                change(changed)
                proof.write_text(json.dumps(changed))
                with self.assertRaises(ValueError):
                    check_project_guard(folder)


if __name__ == "__main__":
    unittest.main()
