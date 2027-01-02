"""Structural refusal checks; these fixtures are not browser execution evidence."""
import copy
import json
from pathlib import Path
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_rotation_retry

proof = {
    "scope": "disposable-browser-rotation-intent",
    "realRetry": {"calls": 2, "exact": True, "missingKeyRefused": True},
    "controlled": {"exactRetry": True, "conflictRequiresRefresh": True,
                   "cancelUsesCurrentVersion": True, "acceptedReadFailureNoRetry": True,
                   "resumeForbidden": True, "posts": 4},
}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    path = folder / "rotation-retry.json"
    path.write_text(json.dumps(proof))
    check_rotation_retry(folder)
    for section, field, value in [
        (None, "scope", "real-external"),
        (None, "unexpected", True),
        ("realRetry", "calls", 1),
        ("realRetry", "calls", 2.0),
        ("realRetry", "exact", 1),
        ("realRetry", "missingKeyRefused", False),
        ("controlled", "posts", 3),
        ("controlled", "posts", 4.0),
        ("controlled", "exactRetry", False),
        ("controlled", "conflictRequiresRefresh", False),
        ("controlled", "cancelUsesCurrentVersion", 1),
        ("controlled", "acceptedReadFailureNoRetry", False),
        ("controlled", "resumeForbidden", False),
        ("controlled", "unexpected", True),
    ]:
        candidate = copy.deepcopy(proof)
        (candidate[section] if section else candidate)[field] = value
        path.write_text(json.dumps(candidate))
        try:
            check_rotation_retry(folder)
        except (ValueError, AssertionError, SystemExit, RuntimeError):
            pass
        else:
            raise AssertionError(f"Accepted incorrect rotation proof field: {field}")
    candidate = copy.deepcopy(proof)
    del candidate["controlled"]["resumeForbidden"]
    path.write_text(json.dumps(candidate))
    try:
        check_rotation_retry(folder)
    except (ValueError, AssertionError, SystemExit, RuntimeError):
        pass
    else:
        raise AssertionError("Accepted incomplete rotation proof")
print("PASS browser rotation proof structural refusals (not browser execution)")
