"""Structural diagnostic-browser refusal controls, not an actual browser run."""
import copy
import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_browser_decision_trace, diagnostic_instrument

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

path = "apps/web/src/main.tsx"
source = (root / path).read_text()
anchor = "!root"
statement = 'if (!root) throw new Error("Missing application root");'
start = source.index(statement)
def offset(index):
    return len(source[:index].encode("utf-16-le")) // 2

decision = {"kind": "if", "start": offset(start), "end": offset(start + len(statement)),
            "anchorStart": offset(start + statement.index(anchor)),
            "anchorEnd": offset(start + statement.index(anchor) + len(anchor)),
            "mode": "boolean", "edges": ["false", "true"]}
decision["id"] = f"if:{decision['start']}:{decision['end']}"
row = {"path": path, "id": decision["id"], "counts": {"false": 0, "true": 1}}
source_sha = sha(source.encode())
transformed_sha = sha(diagnostic_instrument(source, path, [decision]).encode())
inventory = {"edgeCount": 2, "instrumentableEdges": 2, "files": {
    path: {"sha256": source_sha, "decisions": [decision]}}}
raw = json.dumps(inventory).encode()
files = {"index.html": b"synthetic structural test", "assets/test.js": b"not an actual bundle"}
manifest = {"scope": "test-only-browser-decision-build", "qualifies": False,
            "inventorySha256": sha(raw), "transformed": {
                path: {"sourceSha256": source_sha, "transformedSha256": transformed_sha}},
            "outputs": {name: {"sha256": sha(data), "bytes": len(data)} for name, data in files.items()}}
steps = {
    "access": ["admin-navigation-search-filter-and-unsaved-editor", "controlled-rotation-intent-retry-conflict-and-refresh",
                   "asset-read-and-unsent-confirmation"],
    "system": ["blocked-ai-critical-and-signed-evidence-read", "read-only-registry-evidence-inspection"],
}
with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)
    (folder / "decision-inventory.json").write_bytes(raw)
    (folder / "inspection-trace.json").write_text(json.dumps({"browser": "test-only"}))
    (folder / "decision-trace.json").write_text(json.dumps({"suites": [{"trace": [row]}]}))

    def validate(fault=None):
        changed = copy.deepcopy(manifest)
        if fault == "wrong-source":
            changed["transformed"][path]["sourceSha256"] = "0" * 64
        if fault == "wrong-transform":
            changed["transformed"][path]["transformedSha256"] = "2" * 64
        if fault == "qualification":
            changed["qualifies"] = True
        serialized = json.dumps(changed).encode()
        (folder / "decision-browser-build.json").write_bytes(serialized)
        with tarfile.open(folder / "decision-browser-build.tar", "w") as bundle:
            entry = tarfile.TarInfo("assets")
            entry.type = tarfile.DIRTYPE
            bundle.addfile(entry)
            for name, data in files.items():
                if fault == "omitted" and name.endswith(".js"):
                    continue
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                if fault == "changed" and name.endswith(".js"):
                    data = b"X" + data[1:]
                if fault == "link" and name.endswith(".js"):
                    entry.type = tarfile.SYMTYPE
                    entry.linkname = "/etc/passwd"
                    entry.size = 0
                    bundle.addfile(entry)
                else:
                    bundle.addfile(entry, io.BytesIO(data))
                    if fault == "duplicate" and name.endswith(".js"):
                        bundle.addfile(entry, io.BytesIO(data))
            if fault == "traversal":
                entry = tarfile.TarInfo("../unexpected")
                bundle.addfile(entry)
        for suite, expected in steps.items():
            trace = {"scope": "disposable-probe-browser-ui", "qualifies": False, "suite": suite,
                     "browserVersion": "test-only", "inventorySha256": sha(raw),
                     "buildManifestSha256": sha(serialized), "served": ["/", "/assets/test.js"],
                     "steps": expected, "rows": [copy.deepcopy(row)]}
            if suite == "system":
                if fault == "unknown-edge":
                    trace["rows"][0]["counts"]["invented"] = 1
                if fault == "boolean-count":
                    trace["rows"][0]["counts"]["true"] = True
                if fault == "duplicate-row":
                    trace["rows"] *= 2
                if fault == "unexpected-asset":
                    trace["served"].append("/assets/unreviewed.js")
                if fault == "wrong-browser":
                    trace["browserVersion"] = "other"
                if fault == "wrong-build":
                    trace["buildManifestSha256"] = "0" * 64
                if fault == "missing-step":
                    trace["steps"] = []
                if fault == "no-observation":
                    trace["rows"] = []
            (folder / f"decision-browser-{suite}.json").write_text(json.dumps(trace))
        check_browser_decision_trace(folder)

    validate()
    for fault in ("wrong-source", "wrong-transform", "qualification", "omitted", "changed", "link", "duplicate", "traversal",
                  "unknown-edge", "boolean-count", "duplicate-row", "unexpected-asset", "wrong-browser",
                  "wrong-build", "missing-step", "no-observation"):
        try:
            validate(fault)
        except ValueError:
            continue
        raise AssertionError(f"Diagnostic browser accepted invalid proof: {fault}")
print("PASS sixteen independent diagnostic browser proof refusal controls")
