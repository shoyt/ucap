"""Structural refusal of incomplete completion-fence evidence, not a database test."""
import json
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import check_worker_completion_fence

with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    records = {
        "active": {"scope": "disposable-worker-completion-fence", "qualifies": False,
                   "mode": "active", "exclusiveUntilCommit": True, "released": True},
        "revoked": {"scope": "disposable-worker-completion-fence", "qualifies": False,
                    "mode": "revoked", "committedRevocationDenied": True, "released": True},
    }

    def write(mode, value):
        (folder / f"worker-completion-{mode}.json").write_text(json.dumps(value))

    for mode, value in records.items():
        write(mode, value)
    check_worker_completion_fence(folder)
    for mode, value in records.items():
        for changed in ({**value, "qualifies": True}, {**value, "released": 1},
                        {**value, "mode": "unknown"}, {**value, "unexpected": True},
                        {key: item for key, item in value.items() if key != "released"}):
            write(mode, changed)
            try:
                check_worker_completion_fence(folder)
            except (ValueError, AssertionError, SystemExit):
                pass
            else:
                raise AssertionError("Incomplete proof accepted")
        write(mode, value)
print("PASS worker completion proof structural controls")
