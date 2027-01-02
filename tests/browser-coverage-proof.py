"""Negative controls for raw browser evidence validation (not browser execution)."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import check_browser_coverage


class BrowserCoverageProof(unittest.TestCase):
    def test_valid_and_invalid_records(self):
        digest = "a" * 64
        name = "index-test.js"
        record = {"scope": "disposable-chromium-raw-v8", "qualifies": False,
                  "suite": "system", "browserVersion": "test", "bundleInventory": {name: digest},
                  "scripts": {name: {"sha256": digest, "length": 10, "functions": [
                      {"functionName": "", "isBlockCoverage": True,
                       "ranges": [{"startOffset": 0, "endOffset": 10, "count": 1},
                                  {"startOffset": 1, "endOffset": 5, "count": 0}]}]}}}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "inspection-trace.json").write_text(json.dumps({"browser": "test"}))

            def write(suite, data):
                (folder / f"browser-coverage-{suite}.json").write_text(json.dumps({**data, "suite": suite}))

            write("system", record)
            write("access", record)
            check_browser_coverage(folder)
            for mutate in (
                lambda value: value.update(qualifies=True),
                lambda value: value["scripts"][name].update(sha256="b"*64),
                lambda value: value["scripts"][name].update(source="not permitted"),
                lambda value: value["scripts"][name]["functions"][0]["ranges"][0].update(endOffset=11),
                lambda value: value["scripts"][name]["functions"][0]["ranges"][0].update(count=0),
                lambda value: value["bundleInventory"].update({"extra.js": digest}),
            ):
                altered = copy.deepcopy(record)
                mutate(altered)
                write("access", altered)
                with self.assertRaises(ValueError):
                    check_browser_coverage(folder)
            write("access", record)
            check_browser_coverage(folder)


if __name__ == "__main__":
    unittest.main()
