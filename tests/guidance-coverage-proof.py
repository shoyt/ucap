"""Mock rejection tests. These create no actual guidance coverage credit."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_guidance_coverage, GUIDANCE_SCENARIOS, GUIDANCE_SOURCE


class GuidanceProof(unittest.TestCase):
    def test_scope_exact_sources_and_observed_exit(self):
        digest = hashlib.sha256((ROOT / GUIDANCE_SOURCE).read_bytes()).hexdigest()
        entry, core = "packages/core/dist/index.js", "packages/core/dist/guidance.js"
        inventory = {entry: "0"*64, core: "1"*64}
        lengths = {entry: 10, core: 10}

        def record(sha256, name=""):
            return {"sha256": sha256, "functions": [
                {"functionName": name, "isBlockCoverage": True,
                 "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}]}

        values = {"scope": "disposable-offline-guidance-raw-v8", "qualifies": False,
                  "collectorSha256": hashlib.sha256((ROOT / "tests/guidance-coverage.py").read_bytes()).hexdigest(),
                  "compiledInventory": inventory, "compiledLengths": lengths,
                  "sourceInventory": {GUIDANCE_SOURCE: digest},
                  "scenarios": {label: {"exitCode": code, "script": record(digest),
                                        "backend": {entry: record(inventory[entry]), core: record(inventory[core], "guidance")}}
                                for label, code in GUIDANCE_SCENARIOS.items()}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "runtime-coverage-system-final.json").write_text(json.dumps(
                {"compiledInventory": inventory, "compiledLengths": lengths}))
            (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                {"files": {GUIDANCE_SOURCE: {"sha256": digest}}}))
            path = folder / "guidance-coverage.json"
            path.write_text(json.dumps(values))
            check_guidance_coverage(folder)
            for change in (
                lambda v: v.update(qualifies=True),
                lambda v: v.update(collectorSha256="9"*64),
                lambda v: v["sourceInventory"].clear(),
                lambda v: v["scenarios"].pop("oversized"),
                lambda v: v["scenarios"]["invalid-json"].update(exitCode=0),
                lambda v: v["compiledInventory"].update({entry: "9"*64}),
                lambda v: v["scenarios"]["assessment"]["backend"].pop(entry),
                lambda v: v["scenarios"]["assessment"]["backend"][core]["functions"][0]["ranges"][0].update(count=0),
            ):
                bad = copy.deepcopy(values)
                change(bad)
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    check_guidance_coverage(folder)


if __name__ == "__main__":
    unittest.main()
