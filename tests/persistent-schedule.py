"""Disposable real API regression. No credential is retained in a result."""
import json
import os
from pathlib import Path
import sys
import tempfile
import uuid

if not os.environ.get("COMPOSE_PROJECT_NAME", "").startswith("ucap-ci-"):
    sys.exit("Disposable synthetic project required")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import reassess

asset, pin = uuid.UUID(sys.argv[1]), sys.argv[2]
token = sys.stdin.read(45).strip()
original_api = reassess.api
accepted = []


def lose_ack(method, path, bearer, key=None):
    result = original_api(method, path, bearer, key=key)
    if method == "POST":
        accepted.append(result["id"])
        raise OSError("Synthetic lost acknowledgement after commit")
    return result


with tempfile.TemporaryDirectory() as root:
    state = Path(root) / "schedule"
    reassess.api = lose_ack
    try:
        reassess.persistent(asset, pin, 1, token, 3600, state)
    except OSError:
        assert len(accepted) == 1
    else:
        raise AssertionError("Injected lost acknowledgement did not occur")
    reassess.api = original_api
    replay = reassess.persistent(asset, pin, 1, token, 4 * 3600, state)
    assert replay["assessmentId"] == accepted[0]
    current = reassess.persistent(asset, pin, 1, token, 4 * 3600, state)
    assert current["missedWindows"] == 2 and current["assessmentId"] != accepted[0]
    assert reassess.persistent(asset, pin, 1, token, 4 * 3600, state)["action"] == "waiting"
    print(json.dumps({"replayed": replay["assessmentId"], "current": current["assessmentId"],
                      "missedWindows": current["missedWindows"]}))
