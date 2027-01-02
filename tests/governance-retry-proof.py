"""Structural refusals for real-browser governance receipt evidence."""
import copy
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_governance_retry

proof = {"scope": "disposable-browser-governance-response-loss",
         "calls": 2, "committed": True, "exact": True, "replayed": True,
         "closePosts": 1, "closeCommitted": True, "interruptedRead": True,
         "uniqueHistory": True, "gateUnchanged": True}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    path = folder / "governance-retry.json"
    path.write_text(json.dumps(proof))
    check_governance_retry(folder)
    for key, value in [
        ("scope", "controlled-only"), ("calls", 1), ("calls", 2.0), ("closePosts", True),
        ("closePosts", 2), ("committed", False), ("exact", 1), ("replayed", False),
        ("closeCommitted", False), ("interruptedRead", False), ("uniqueHistory", False),
        ("gateUnchanged", False), ("unexpected", True),
    ]:
        candidate = copy.deepcopy(proof)
        candidate[key] = value
        path.write_text(json.dumps(candidate))
        try:
            check_governance_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted invalid governance retry field: {key}")
    for key in proof:
        candidate = copy.deepcopy(proof)
        del candidate[key]
        path.write_text(json.dumps(candidate))
        try:
            check_governance_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted missing governance retry field: {key}")
print("PASS real-browser governance retry structural refusals (not browser execution)")
