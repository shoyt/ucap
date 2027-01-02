"""Reject altered worker-child process proof; this fixture is not execution evidence."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_runtime_coverage, RUNTIME_CHILD_ENTRIES


class WorkerCoverageProof(unittest.TestCase):
    def test_reject_runtime_trace_tampering(self):
        paths = set(RUNTIME_CHILD_ENTRIES) | {"apps/api/dist/main.js", "apps/worker/dist/main.js"}
        inventory = {path: "0" * 64 for path in paths}
        lengths = {path: 10 for path in paths}
        materials = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in
                     ("tests/worker-child-coverage-preload.mjs", "tests/worker-child-coverage-drain.mjs",
                      "tests/runtime-coverage.compose.yaml")}

        def scripts(path):
            return {path: {"sha256": inventory[path], "functions": [
                {"functionName": "", "isBlockCoverage": True,
                 "ranges": [{"startOffset": 0, "endOffset": 10, "count": 1}]}
            ]}}

        reports = {}
        for suite in ("system", "access"):
            for phase in ("before-rotation", "before-restore", "final"):
                groups = []
                if phase == "before-rotation":
                    entries = ("claim", "finish", "health", "runner-status" if suite == "system" else "heartbeat")
                    for name in entries:
                        path = f"apps/worker/dist/{name}.js"
                        groups.append({"entrypoint": path, "exitCode": int(suite == "access" and name == "finish"),
                                       "scripts": scripts(path), "captures": [str(uuid.uuid4())]})
                groups.sort(key=lambda g: g["captures"][0])
                reports[(suite, phase)] = {
                    "scope": "disposable-real-process-raw-v8", "qualifies": False, "phase": phase,
                    "compiledInventory": inventory, "compiledLengths": lengths,
                    "services": {name: {"entrypoint": f"apps/{name}/dist/main.js",
                                        "scripts": scripts(f"apps/{name}/dist/main.js"),
                                        "observedScripts": 1} for name in ("api", "worker")},
                    "children": {"materials": materials, "captureCount": len(groups), "groups": groups}}

        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)

            def write(values):
                for (suite, phase), result in values.items():
                    (folder / f"runtime-coverage-{suite}-{phase}.json").write_text(json.dumps(result))

            write(reports)
            check_runtime_coverage(folder)
            key = ("system", "before-rotation")
            for change in (
                lambda values: values[key]["children"].update(captureCount=0),
                lambda values: values[key]["children"]["materials"].clear(),
                lambda values: values[key]["children"]["groups"][0].update(captures=["not-a-uuid"]),
                lambda values: values[key]["children"]["groups"][0]["scripts"].clear(),
                lambda values: values[key]["children"]["groups"][0].update(exitCode=-1),
                lambda values: values[key]["services"]["api"]["scripts"]["apps/api/dist/main.js"]
                    ["functions"][0]["ranges"][0].update(endOffset=11),
                lambda values: values[("system", "before-restore")]["children"].update(
                    copy.deepcopy(values[key]["children"])),
                lambda values: values[key]["children"].update(captureCount=0, groups=[]),
            ):
                modified = copy.deepcopy(reports)
                change(modified)
                write(modified)
                with self.assertRaises(ValueError):
                    check_runtime_coverage(folder)


if __name__ == "__main__":
    unittest.main()
