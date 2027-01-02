"""Exact V8 capture for the three disposable public signed-event CLI outcomes."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, MAX_BYTES, COVERAGE_FILE, normalize, require

SOURCES = ("sdk/javascript/index.mjs", "sdk/javascript/ci-gate.mjs")
EXITS = {"pass": 0, "blocked": 1, "unavailable": 2}


def inventory():
    result = {}
    for path in SOURCES:
        source = ROOT / path
        require(source.is_file() and not source.is_symlink(), "Missing CLI source")
        data = source.read_bytes()
        result[path] = (hashlib.sha256(data).hexdigest(), len(data.decode("utf-8").encode("utf-16-le")) // 2)
    return result


def capture(output, label, args):
    require(label in EXITS and output.name == f"sdk-ci-coverage-{label}.json"
            and re.fullmatch(r"ucap-ci-[0-9a-f-]{36}", os.environ.get("COMPOSE_PROJECT_NAME", "")),
            "CI CLI coverage requires disposable project")
    require(len(args) == (2 if label == "pass" else 3)
            and re.fullmatch(r"http://127\.0\.0\.1:\d+/v1", args[0])
            and re.fullmatch(r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}", args[1])
            and (label == "pass" or args[2] == "--reconcile"), "Unexpected CLI arguments")
    expected = inventory()
    with tempfile.TemporaryDirectory(prefix="ucap-sdk-ci-v8-") as directory:
        # stdin/stdout are inherited. Do not read or retain the credential or event.
        result = subprocess.run(["node", "sdk/javascript/ci-gate.mjs", *args], cwd=ROOT,
                                env={**os.environ, "NODE_V8_COVERAGE": directory},
                                check=False, timeout=140)
        require(result.returncode == EXITS[label], "Unexpected CI CLI exit")
        paths = list(Path(directory).iterdir())
        require(len(paths) == 1 and COVERAGE_FILE.fullmatch(paths[0].name)
                and paths[0].is_file() and not paths[0].is_symlink()
                and 0 < paths[0].stat().st_size <= MAX_BYTES, "Missing or excessive CI CLI V8 snapshot")
        records = normalize(json.loads(paths[0].read_text()), expected, ROOT.as_uri() + "/")
        require(set(records) == set(SOURCES), "CI CLI coverage source inventory mismatch")
        require(all(any(r["count"] > 0 for fn in record["functions"] for r in fn["ranges"])
                    for record in records.values()), "Missing actual CLI execution")
        require(inventory() == expected, "CI CLI source changed")
        output.write_text(json.dumps({
            "scope": "disposable-sdk-ci-raw-v8", "qualifies": False,
            "outcome": label, "exitCode": result.returncode,
            "sourceInventory": {p: value[0] for p, value in expected.items()},
            "scripts": records,
        }, indent=2) + "\n")
    return result.returncode


if __name__ == "__main__":
    try:
        if len(sys.argv) < 5:
            raise ValueError("Expected output, outcome and CLI arguments")
        sys.exit(capture(Path(sys.argv[1]), sys.argv[2], sys.argv[3:]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        print("Disposable signed-event CLI coverage could not be verified", file=sys.stderr)
        sys.exit(70)
