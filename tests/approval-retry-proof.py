"""Structural refusals for actual browser approval retry evidence."""
import copy
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_approval_retry

proof = {"scope": "disposable-browser-approval-response-loss", "posts": 3,
         "committed": True, "exactRetries": True, "originalReceipts": True,
         "mismatchedReceiptRefused": True, "frozenTicket": True, "recoveredRead": True}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    path = folder / "approval-retry.json"
    path.write_text(json.dumps(proof))
    check_approval_retry(folder)
    for key, value in [
        ("scope", "controlled-only"), ("posts", 2), ("posts", 3.0),
        ("committed", False), ("exactRetries", 1), ("originalReceipts", False),
        ("mismatchedReceiptRefused", False), ("frozenTicket", False),
        ("recoveredRead", False), ("unexpected", True),
    ]:
        candidate = copy.deepcopy(proof)
        candidate[key] = value
        path.write_text(json.dumps(candidate))
        try:
            check_approval_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted invalid approval retry field: {key}")
    for key in proof:
        candidate = copy.deepcopy(proof)
        del candidate[key]
        path.write_text(json.dumps(candidate))
        try:
            check_approval_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted missing approval retry field: {key}")
print("PASS real-browser approval retry structural refusals (not browser execution)")
