"""Deliberately synthetic verifier inputs, not actual directory capture evidence."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_directory_coverage, DIRECTORY_MATERIALS, DIRECTORY_PHASES


class DirectoryProof(unittest.TestCase):
    def test_reject_tampered_or_missing_directory_execution(self):
        main = "apps/api/dist/main.js"
        directory = "packages/identity/dist/directory.js"
        inventory = {main: "a"*64, directory: "b"*64}
        lengths = {main: 10, directory: 20}

        def function(name):
            return {"functionName": name, "isBlockCoverage": True,
                    "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}

        reports = {}
        with tempfile.TemporaryDirectory() as path:
            folder = Path(path)
            (folder / "runtime-coverage-system-final.json").write_text(json.dumps(
                {"compiledInventory": inventory, "compiledLengths": lengths}))
            for phase in DIRECTORY_PHASES:
                report = {"scope": "disposable-directory-api-raw-v8", "qualifies": False, "phase": phase,
                          "compiledInventory": inventory, "compiledLengths": lengths,
                          "materials": {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest()
                                        for p in DIRECTORY_MATERIALS},
                          "service": {"entrypoint": main, "observedScripts": 2,
                                      "scripts": {main: {"sha256": inventory[main], "functions": [function("")]},
                                                  directory: {"sha256": inventory[directory],
                                                              "functions": [function("verifyDirectory"), function("directoryLogin")]}}}}
                reports[phase] = report
                (folder / f"directory-coverage-{phase}.json").write_text(json.dumps(report))
            check_directory_coverage(folder)
            target = folder / "directory-coverage-mapped.json"
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(phase="outage-recovery"),
                lambda value: value["materials"].clear(),
                lambda value: value["compiledInventory"].update({main: "0"*64}),
                lambda value: value["service"].update(observedScripts=1),
                lambda value: value["service"]["scripts"][directory]["functions"].pop(),
                lambda value: value["service"]["scripts"][directory]["functions"][1]["ranges"][0].update(count=0),
                lambda value: value["service"]["scripts"][directory]["functions"][0]["ranges"][0].update(endOffset=21),
            ):
                bad = copy.deepcopy(reports["mapped"])
                change(bad)
                target.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    check_directory_coverage(folder)


if __name__ == "__main__":
    unittest.main()
