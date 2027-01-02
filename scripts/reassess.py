"""One timer/event tick for one existing authorized asset. Never registers or dispatches."""
import argparse
import http.client
import json
from pathlib import Path
import re
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ucap import api, ROOT
from schedule_state import Cursor, tick


def verify_scope(asset_id, pin, token):
    asset = api("GET", f"assets/{asset_id}", token)
    approved = json.loads((ROOT / "contracts/fixtures.json").read_text())
    if (asset["assetId"] != str(asset_id) or asset["snapshotDigest"] != pin
            or approved.get(asset["fixture"]) != pin):
        raise SystemExit("Scope changed. Review and authorize the new snapshot separately.")


def trigger(asset_id, pin, hours, expired, token, now):
    verify_scope(asset_id, pin, token)
    if expired:
        prior = api("GET", f"assessments/{expired}", token)
        report = prior["report"]
        if (prior["status"] != "completed" or prior["assetId"] != str(asset_id)
                or prior["assessmentId"] != str(expired) or not report
                or report["manifest"]["snapshotDigest"] != pin):
            raise SystemExit("Assessment outside the requested scope.")
        if not report["findings"] or not all(f["state"] == "stale" for f in report["findings"]):
            return {"trigger": "expiry", "action": "skipped", "reason": "not-stale"}
        event = f"expiry/{expired}"
    else:
        event = f"interval/{hours}/{int(now) // (hours * 3600)}"
    key = uuid.uuid5(asset_id, f"ucap/reassess/v1/{pin}/{event}")
    job = api("POST", f"assets/{asset_id}/assessments", token, key=key)
    return {"trigger": event, "assetId": str(asset_id), "assessmentId": job["id"]}


def persistent(asset_id, pin, hours, token, now, state_dir):
    # /session returns the authenticated principal, so credentials may rotate
    # for the same service identity but cannot silently replace the actor.
    principal = api("GET", "session", token)
    binding = dict(assetId=str(asset_id), snapshotDigest=pin, hours=hours,
                   userId=str(uuid.UUID(principal["userId"])),
                   organizationId=str(uuid.UUID(principal["organizationId"])))
    verify_scope(asset_id, pin, token)
    with Cursor(state_dir) as cursor:
        return tick(cursor, binding, int(now) // (hours * 3600),
                    lambda window: trigger(asset_id, pin, hours, None, token,
                                           window * hours * 3600))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("asset", type=uuid.UUID)
    parser.add_argument("digest")
    when = parser.add_mutually_exclusive_group(required=True)
    when.add_argument("--every-hours", type=int, choices=(1, 2, 3, 4, 6, 8, 12, 24))
    when.add_argument("--expired", type=uuid.UUID)
    parser.add_argument("--state-dir", type=Path, help="private durable state directory for interval scheduling")
    args = parser.parse_args()
    if args.state_dir is not None and args.every_hours is None:
        parser.error("--state-dir requires --every-hours")
    if not re.fullmatch("[0-9a-f]{64}", args.digest):
        parser.error("A pinned SHA-256 is required")
    token = sys.stdin.buffer.read(45).removesuffix(b"\n")
    if not re.fullmatch(rb"[a-zA-Z0-9_-]{43}", token):
        raise SystemExit("Supply a single scoped bearer token on standard input.")
    if args.state_dir is not None:
        result = persistent(args.asset, args.digest, args.every_hours, token.decode("ascii"),
                            time.time(), args.state_dir)
    else:
        result = trigger(args.asset, args.digest, args.every_hours, args.expired,
                         token.decode("ascii"), time.time())
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError, http.client.HTTPException):
        sys.exit("Cannot verify local scope or schedule the request.")
