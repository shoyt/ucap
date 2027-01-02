"""Mock-only rejection checks; no actual one-off execution credit."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_oneoff_coverage, ONEOFF_SCENARIOS


class OneoffProof(unittest.TestCase):
    def test_requires_exact_exit_observation_and_coverage(self):
        inventory = {f"packages/identity/dist/{service}.js": "a"*64
                     for service, _, _ in ONEOFF_SCENARIOS.values()}
        lengths = {path: 10 for path in inventory}
        materials = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                     for path in ("tests/oneoff-coverage.py", "tests/oneoff-coverage-child.mjs")}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "runtime-coverage-system-final.json").write_text(json.dumps(
                {"compiledInventory": inventory, "compiledLengths": lengths}))
            for label, (service, exit_code, observation) in ONEOFF_SCENARIOS.items():
                entry = f"packages/identity/dist/{service}.js"
                report = {"scope": "disposable-real-oneoff-raw-v8", "qualifies": False, "scenario": label,
                          "entrypoint": entry, "exitCode": exit_code, "observation": observation,
                          "materials": materials, "compiledInventory": inventory, "compiledLengths": lengths,
                          "scripts": {entry: {"sha256": inventory[entry], "functions": [
                              {"functionName": "", "isBlockCoverage": True,
                               "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}]}}}
                (folder / f"oneoff-coverage-{label}.json").write_text(json.dumps(report))
            check_oneoff_coverage(folder)
            path = folder / "oneoff-coverage-recovery-valid.json"
            original = json.loads(path.read_text())
            entry = original["entrypoint"]
            for change in (
                lambda r: r.update(qualifies=True),
                lambda r: r.update(exitCode=1),
                lambda r: r["observation"].update(verifier="unexpected secret field"),
                lambda r: r["materials"].clear(),
                lambda r: r["compiledInventory"].update({entry: "b"*64}),
                lambda r: r["scripts"].pop(entry),
                lambda r: r["scripts"][entry]["functions"][0]["ranges"][0].update(count=0),
                lambda r: r["scripts"][entry]["functions"][0]["ranges"][0].update(endOffset=11),
            ):
                bad = copy.deepcopy(original)
                change(bad)
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    check_oneoff_coverage(folder)


if __name__ == "__main__":
    unittest.main()
