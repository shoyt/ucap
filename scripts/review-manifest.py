"""Enumerate the exact committed tree for a read-only source review.

No checkout, hooks, filters, target execution, network fetch, untracked
files, worktree credentials or local result contents are used.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

MAX_BLOB = 8 * 1024 * 1024
MAX_TOTAL = 128 * 1024 * 1024
MAX_TREE = 2 * 1024 * 1024


def git(repo, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null",
               GIT_NO_REPLACE_OBJECTS="1", GIT_NO_LAZY_FETCH="1",
               GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    return subprocess.run(
        ["/usr/bin/git", "-c", "protocol.allow=never", "-C", str(repo), *args],
        env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, check=True, timeout=15).stdout


def manifest(repo, revision):
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Require exact full commit SHA")
    if git(repo, "cat-file", "-t", revision).strip() != b"commit":
        raise ValueError("Require a commit object")
    tree = git(repo, "ls-tree", "-r", "-z", "--full-tree", revision)
    if len(tree) > MAX_TREE:
        raise ValueError("Tree inventory exceeds review bound")
    entries = []
    total = 0
    seen = set()
    for raw in tree.split(b"\0")[:-1]:
        meta, path = raw.split(b"\t", 1)
        mode, kind, oid = meta.decode("ascii").split(" ")
        name = path.decode("utf-8", "strict")
        if name in seen or any(ord(c) < 32 or ord(c) == 127 for c in name):
            raise ValueError("Ambiguous source path")
        seen.add(name)
        if kind != "blob" or mode not in ("100644", "100755", "120000"):
            # No implicit submodule access or symlink traversal.
            entries.append({"path": name, "mode": mode, "gitObject": oid,
                            "disposition": "unreviewed-external-object"})
            continue
        size = int(git(repo, "cat-file", "-s", oid))
        total += size
        if size > MAX_BLOB or total > MAX_TOTAL:
            raise ValueError("Committed blob inventory exceeds review bound")
        content = git(repo, "cat-file", "blob", oid)
        if len(content) != size or hashlib.sha1(b"blob " + str(size).encode() + b"\0" + content).hexdigest() != oid:
            raise ValueError("Git object identity mismatch")
        try:
            content.decode("utf-8", "strict")
            text = b"\0" not in content
        except UnicodeDecodeError:
            text = False
        entries.append({"path": name, "mode": mode, "gitObject": oid,
                        "bytes": size, "sha256": hashlib.sha256(content).hexdigest(),
                        "disposition": "symlink-text-only" if mode == "120000" else
                        "text" if text else "binary-inspection-required"})
    return {
        "schema": 1, "commit": revision,
        "tree": git(repo, "rev-parse", revision + "^{tree}").decode("ascii").strip(),
        "trackedEntries": len(entries), "committedBlobBytes": total,
        "inventoryComplete": all(e["disposition"] != "unreviewed-external-object" for e in entries),
        "reviewComplete": False,
        "entries": entries,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision")
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        print(json.dumps(manifest(args.repo, args.revision), ensure_ascii=True, indent=2))
    except (ValueError, OSError, subprocess.SubprocessError):
        sys.exit("Cannot inventory the exact committed source safely.")
