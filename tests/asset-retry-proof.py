"""Structural refusals for the combined actual browser and database queue retry proof."""
import copy
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_asset_retry

proof = {"scope": "disposable-browser-asset-response-loss",
         "registryReadWithheld": True, "recoveredRead": True, "confirmationScoped": True,
         "posts": 3, "exactReplay": True, "malformedReceiptRefused": True,
         "abandonRefreshRequired": True, "newHistoryEntries": 1, "databaseExactlyOne": True}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    path = folder / "asset-retry.json"
    path.write_text(json.dumps(proof))
    check_asset_retry(folder)
    for key, value in [
        ("scope", "controlled-only"), ("posts", 2), ("posts", 3.0),
        ("registryReadWithheld", False), ("recoveredRead", False), ("confirmationScoped", 1),
        ("exactReplay", False), ("malformedReceiptRefused", False),
        ("abandonRefreshRequired", False), ("newHistoryEntries", 2),
        ("newHistoryEntries", True), ("databaseExactlyOne", False), ("unexpected", True),
    ]:
        candidate = copy.deepcopy(proof)
        candidate[key] = value
        path.write_text(json.dumps(candidate))
        try:
            check_asset_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted invalid asset retry field: {key}")
    for key in proof:
        candidate = copy.deepcopy(proof)
        del candidate[key]
        path.write_text(json.dumps(candidate))
        try:
            check_asset_retry(folder)
        except ValueError:
            continue
        raise AssertionError(f"Accepted missing asset retry field: {key}")
print("PASS real-browser and database asset retry structural refusals (not runtime execution)")
