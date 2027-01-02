"""Validate reviewer-declared path coverage against the exact committed tree.

This validates inventory completeness, not the truth or independence of a
reviewer's statements. No target code, symlink target or external object runs.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 8 * 1024 * 1024
REVIEWED = {"text": "reviewed-text", "binary-inspection-required": "reviewed-binary",
            "symlink-text-only": "reviewed-symlink-text"}
REASONS = {"not-examined", "binary-tool-unavailable", "external-object", "scope-denied", "budget-exceeded"}


def require(condition):
    if not condition:
        raise ValueError("Review coverage identity, shape or disposition mismatch")


def pairs(values):
    result = {}
    for key, value in values:
        require(key not in result)
        result[key] = value
    return result


def reject_constant(_):
    raise ValueError("Invalid JSON constant")


def read_input(path):
    # Open only the two explicitly selected, ordinary local files. Refuse
    # symbolic links, special devices and unbounded reads.
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), "rb") as file:
        info = os.fstat(file.fileno())
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= LIMIT)
        raw = file.read(LIMIT + 1)
        require(len(raw) == info.st_size)
        return raw


def parse(data):
    require(0 < len(data) <= LIMIT)
    return json.loads(data.decode("utf-8", "strict"), object_pairs_hook=pairs,
                      parse_constant=reject_constant)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(repo, manifest_bytes, review_bytes):
    inventory = parse(manifest_bytes)
    review = parse(review_bytes)
    require(isinstance(inventory, dict) and isinstance(review, dict)
            and set(review) == {"schema", "commit", "manifestSha256", "entries"}
            and type(review["schema"]) is int and review["schema"] == 1
            and review["commit"] == inventory.get("commit")
            and review["manifestSha256"] == digest(manifest_bytes))
    # Recompute rather than trusting a purported inventory supplied with the
    # reviewer record. This reads immutable objects, not worktree files.
    manifest = runpy.run_path(str(ROOT / "scripts/review-manifest.py"))["manifest"]
    actual = manifest(repo, review["commit"])
    require(json.dumps(inventory, sort_keys=True, separators=(",", ":")) ==
            json.dumps(actual, sort_keys=True, separators=(",", ":")))
    records = review["entries"]
    require(isinstance(records, list) and len(records) == inventory["trackedEntries"])
    entries = {entry["path"]: entry for entry in inventory["entries"]}
    require(len(entries) == len(records))
    reviewed = 0
    categories = {}
    for record in records:
        require(isinstance(record, dict)
                and set(record) == {"path", "gitObject", "sha256", "status", "reason"}
                and isinstance(record["path"], str) and record["path"] in entries)
        entry = entries.pop(record["path"])
        require(record["gitObject"] == entry["gitObject"] and record["sha256"] == entry.get("sha256"))
        disposition = entry["disposition"]
        category = categories.setdefault(disposition, {"total": 0, "reviewed": 0})
        category["total"] += 1
        status = record["status"]
        if status == "unreviewed":
            require(isinstance(record["reason"], str) and record["reason"] in REASONS)
            if disposition == "unreviewed-external-object":
                require(record["reason"] == "external-object")
        else:
            require(disposition in REVIEWED and status == REVIEWED[disposition] and record["reason"] is None)
            reviewed += 1
            category["reviewed"] += 1
    require(not entries)
    return {"scope": "reviewer-declared-exact-source-coverage", "qualifies": False,
            "commit": inventory["commit"], "tree": inventory["tree"],
            "manifestSha256": digest(manifest_bytes), "reviewRecordSha256": digest(review_bytes),
            "trackedEntries": inventory["trackedEntries"], "declaredReviewed": reviewed,
            "unreviewed": inventory["trackedEntries"] - reviewed, "byDisposition": categories,
            "declaredComplete": bool(inventory["inventoryComplete"] and inventory["trackedEntries"] > 0
                                     and reviewed == inventory["trackedEntries"]),
            "independentReviewVerified": False}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("review", type=Path)
    parser.add_argument("--repo", type=Path, default=ROOT)
    args = parser.parse_args(argv)
    try:
        result = verify(args.repo, read_input(args.manifest), read_input(args.review))
    except (ValueError, OSError, TypeError, KeyError, RecursionError, subprocess.SubprocessError):
        print("Cannot validate exact source review coverage.", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0 if result["declaredComplete"] else 3


if __name__ == "__main__":
    sys.exit(main())
