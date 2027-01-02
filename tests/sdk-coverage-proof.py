"""Negative controls for SDK proof validation; not actual SDK coverage."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import SDK_NATIVE, check_sdk_coverage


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


if __name__ == "__main__":
    unittest.main()
