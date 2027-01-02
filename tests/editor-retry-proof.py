"""Structural refusals for actual browser and database administrative receipt proof."""
import copy
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_editor_retry

case = {"calls": 3, "committed": True, "replayed": True, "fieldsFrozen": True,
        "tokenWithheld": True, "malformedReceiptRefused": True}
proof = {"scope": "disposable-browser-admin-response-loss",
         "cases": {name: dict(case) for name in ("role", "user", "credential")},
         "duplicateCorrection": True, "credentialNotRedisclosed": True,
         "staleVersionRefused": True, "databaseExactlyOnce": True}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    path = folder / "editor-retry.json"

    def validate(value):
        path.write_text(json.dumps(value))
        check_editor_retry(folder)

    def reject(value):
        try:
            validate(value)
        except ValueError:
            return
        raise AssertionError("Accepted invalid administrative retry proof")

    validate(proof)
    for key in proof:
        candidate = copy.deepcopy(proof)
        del candidate[key]
        reject(candidate)
    for key, value in (("scope", "mock"), ("databaseExactlyOnce", 1),
                       ("credentialNotRedisclosed", False), ("extra", True)):
        candidate = copy.deepcopy(proof)
        candidate[key] = value
        reject(candidate)
    for name in proof["cases"]:
        candidate = copy.deepcopy(proof)
        del candidate["cases"][name]
        reject(candidate)
        for key in case:
            candidate = copy.deepcopy(proof)
            del candidate["cases"][name][key]
            reject(candidate)
        for key, value in (("calls", 2), ("calls", 3.0), ("malformedReceiptRefused", False),
                           ("tokenWithheld", 1), ("fieldsFrozen", False), ("extra", True)):
            candidate = copy.deepcopy(proof)
            candidate["cases"][name][key] = value
            reject(candidate)
print("PASS administrative receipt proof structural refusals (not runtime execution)")
