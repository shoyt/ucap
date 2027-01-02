"""Structural refusal controls; not real execution evidence."""
import copy
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_decision_trace

tracked = subprocess.check_output(["git", "ls-files", "-z", "--", "tests"], cwd=root).decode().split("\0")
names = sorted(name for name in tracked if re.fullmatch(r"tests/[a-zA-Z0-9_./-]+\.test\.(ts|tsx|mjs|js)", name))
assert names
target = "packages/core/src/index.ts"
decision = {"id": "if:0:10", "mode": "boolean", "edges": ["false", "true"]}
inventory = {"edgeCount": 2, "instrumentableEdges": 2,
             "files": {target: {"decisions": [decision]}}}
raw = json.dumps(inventory).encode()
suites = [{"suite": name, "sourceSha256": hashlib.sha256((root / name).read_bytes()).hexdigest(),
           "passed": 0, "skipped": 1, "trace": None} for name in names]
suites[0].update(passed=1, skipped=0, trace=[
    {"path": target, "id": decision["id"], "counts": {"false": 0, "true": 1}}])
trace = {"scope": "separate-instrumented-unit-decision-trace", "qualifies": False,
         "inventorySha256": hashlib.sha256(raw).hexdigest(), "passed": 1, "edgeCount": 2,
         "instrumentableEdges": 2, "observedEdges": 1, "suites": suites}

with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    (folder / "decision-inventory.json").write_bytes(raw)
    def validate(value):
        (folder / "decision-trace.json").write_text(json.dumps(value))
        check_decision_trace(folder)
    validate(trace)
    for bad in ("invented", "omitted", "wrong-test", "missing-trace", "unknown-edge", "boolean-count",
                "duplicate", "qualification", "untied"):
        changed = copy.deepcopy(trace)
        first = changed["suites"][0]
        if bad == "invented":
            changed["observedEdges"] = 2
        elif bad == "omitted":
            changed["suites"].pop()
        elif bad == "wrong-test":
            first["sourceSha256"] = "0" * 64
        elif bad == "missing-trace":
            first["trace"] = None
        elif bad == "unknown-edge":
            first["trace"][0]["counts"]["other"] = 1
        elif bad == "boolean-count":
            first["trace"][0]["counts"]["true"] = True
        elif bad == "duplicate":
            first["trace"] *= 2
        elif bad == "qualification":
            changed["qualifies"] = True
        else:
            changed["inventorySha256"] = "0" * 64
        try:
            validate(changed)
        except ValueError:
            continue
        raise AssertionError(f"Rejected proof control missing: {bad}")
print("PASS nine independent decision trace refusal controls")
