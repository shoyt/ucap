"""Measure the actual offline guidance CLI and bounded negative input cases."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, MAX_BYTES, COVERAGE_FILE, COMPOSE, expected_scripts, normalize, require

ENTRY = "scripts/guidance.mjs"
SCENARIOS = {"assessment": None, "invalid-json": b"{", "incomplete": b'{"status":"queued"}',
             "oversized": b" " * 65537}


def main(output):
    require(output.name == "guidance-coverage.json" and os.getenv("UCAP_RUNTIME_COVERAGE") == "1"
            and os.getenv("COMPOSE_FILE") == COMPOSE
            and re.fullmatch(r"ucap-ci-[a-f0-9-]{36}", os.getenv("COMPOSE_PROJECT_NAME", "")),
            "Not a disposable guidance scenario")
    built = expected_scripts(ROOT)
    source = (ROOT / ENTRY).read_bytes()
    identity = (hashlib.sha256(source).hexdigest(), len(source.decode("utf-8").encode("utf-16-le")) // 2)
    expected = {**built, ENTRY: identity}
    results = {}
    for label, payload in SCENARIOS.items():
        with tempfile.TemporaryDirectory(prefix="ucap-guidance-v8-") as directory:
            # The real assessment stays on inherited stdin and real advice on
            # stdout. Fixed negative cases do not modify the actual assessment.
            options = {} if payload is None else {"input": payload, "capture_output": True}
            proc = subprocess.run(["node", ENTRY], cwd=ROOT, env={**os.environ, "NODE_V8_COVERAGE": directory},
                                  check=False, timeout=30, **options)
            require(proc.returncode == (0 if payload is None else 1), "Unexpected guidance CLI exit")
            if payload is not None:
                require(proc.stdout == b"" and proc.stderr == b"Expected a completed fixture report on stdin.\n",
                        "Unexpected negative guidance observation")
            paths = list(Path(directory).iterdir())
            require(len(paths) == 1 and COVERAGE_FILE.fullmatch(paths[0].name)
                    and paths[0].is_file() and not paths[0].is_symlink()
                    and 0 < paths[0].stat().st_size <= MAX_BYTES, "Missing or excessive guidance coverage")
            records = normalize(json.loads(paths[0].read_text()), expected, ROOT.as_uri() + "/")
            require(ENTRY in records and "packages/core/dist/index.js" in records, "Missing actual guidance script")
            script = records.pop(ENTRY)
            require(any(r["count"] > 0 for fn in script["functions"] for r in fn["ranges"]), "Missing guidance execution")
            results[label] = {"exitCode": proc.returncode, "script": script, "backend": records}
    require(expected_scripts(ROOT) == built and (ROOT / ENTRY).read_bytes() == source, "Guidance source identity drift")
    report = {"scope": "disposable-offline-guidance-raw-v8", "qualifies": False,
              "collectorSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
              "compiledInventory": {p: value[0] for p, value in built.items()},
              "compiledLengths": {p: value[1] for p, value in built.items()},
              "sourceInventory": {ENTRY: identity[0]}, "scenarios": results}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2, "Expected coverage result path")
        main(Path(sys.argv[1]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Disposable offline guidance coverage refused")
