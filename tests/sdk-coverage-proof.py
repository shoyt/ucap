"""Negative controls for SDK proof validation; not actual SDK coverage."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import SDK_NATIVE, SDK_CI, SDK_CI_PATHS, check_sdk_coverage, check_sdk_ci_coverage


class SdkCoverageProof(unittest.TestCase):
    def test_reject_tampered_native_evidence(self):
        inventory = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                     for path in SDK_NATIVE.values()}
        report = {"scope": "disposable-sdk-native-raw-v8", "qualifies": False,
                  "sourceInventory": inventory, "commands": {}}
        for command, path in SDK_NATIVE.items():
            report["commands"][command] = {path: {"sha256": inventory[path], "functions": [
                {"functionName": "", "isBlockCoverage": True,
                 "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}]}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                {"files": {path: {"sha256": digest} for path, digest in inventory.items()}}))

            def verify(value):
                (folder / "sdk-native-coverage.json").write_text(json.dumps(value))
                check_sdk_coverage(folder)

            verify(report)
            path = SDK_NATIVE["native"]
            for mutate in (
                lambda value: value.update(qualifies=True),
                lambda value: value["commands"].pop("build"),
                lambda value: value["commands"]["native"][path].update(sha256="0"*64),
                lambda value: value["commands"]["native"][path].update(source="not allowed"),
                lambda value: value["commands"]["native"][path]["functions"][0]["ranges"][0].update(count=0),
                lambda value: value["commands"]["native"][path]["functions"][0]["ranges"][0].update(endOffset=999999),
            ):
                changed = copy.deepcopy(report)
                mutate(changed)
                with self.assertRaises(ValueError):
                    verify(changed)
            verify(report)

    def test_ci_cli_scope_and_exit(self):
        inventory = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                     for path in SDK_CI_PATHS}
        scripts = {path: {"sha256": digest, "functions": [
            {"functionName": "", "isBlockCoverage": True,
             "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}]}
                   for path, digest in inventory.items()}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                {"files": {path: {"sha256": digest} for path, digest in inventory.items()}}))

            def write(label, value):
                (folder / f"sdk-ci-coverage-{label}.json").write_text(json.dumps(value))

            reports = {label: {"scope": "disposable-sdk-ci-raw-v8", "qualifies": False,
                               "outcome": label, "exitCode": code, "sourceInventory": inventory,
                               "scripts": scripts} for label, code in SDK_CI.items()}
            for label, report in reports.items():
                write(label, report)
            check_sdk_ci_coverage(folder)
            for mutate in (
                lambda value: value.update(exitCode=0),
                lambda value: value.update(outcome="pass"),
                lambda value: value["scripts"].pop("sdk/javascript/ci-gate.mjs"),
                lambda value: value["scripts"]["sdk/javascript/index.mjs"].update(source="not permitted"),
            ):
                changed = copy.deepcopy(reports["blocked"])
                mutate(changed)
                write("blocked", changed)
                with self.assertRaises(ValueError):
                    check_sdk_ci_coverage(folder)
            write("blocked", reports["blocked"])
            check_sdk_ci_coverage(folder)


if __name__ == "__main__":
    unittest.main()
