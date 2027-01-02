"""Reject incomplete or type-confused source pressure evidence."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_source_pressure


class SourcePressureProof(unittest.TestCase):
    def test_exact_closed_result(self):
        # This is a verifier fixture, never counted as actual endpoint evidence.
        report = {"scope": "disposable-source-pressure", "qualifies": False,
                  "loginAdmitted": 60, "spoofedDenied": 2, "activeSessionPreserved": True,
                  "loginWindowsUnchanged": True, "otherPeerAdmitted": True}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            path = folder / "source-pressure.json"
            path.write_text(json.dumps(report))
            check_source_pressure(folder)
            for change in (
                lambda value: value.update(qualifies=0),
                lambda value: value.update(loginAdmitted=59),
                lambda value: value.update(spoofedDenied=1),
                lambda value: value.update(activeSessionPreserved=1),
                lambda value: value.update(loginWindowsUnchanged=False),
                lambda value: value.pop("otherPeerAdmitted"),
                lambda value: value.update(token="prohibited"),
            ):
                modified = copy.deepcopy(report)
                change(modified)
                path.write_text(json.dumps(modified))
                with self.assertRaises(ValueError):
                    check_source_pressure(folder)


if __name__ == "__main__":
    unittest.main()
