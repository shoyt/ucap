"""Capture exact native SDK quickstart and access executions, not their input."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, MAX_BYTES, COVERAGE_FILE, COMPOSE, command, normalize, require

INDEX = "sdk/javascript/index.mjs"
QUICK = "sdk/javascript/quickstart.mjs"
ACCESS = "sdk/javascript/access.mjs"
LABELS = {"submit": (QUICK, 0), "replay": (QUICK, 0), "gate-pass": (QUICK, 0),
          "gate-blocked": (QUICK, 1), "access": (ACCESS, 0)}
UUID = r"[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}"


def inventory(entrypoint):
    result = {}
    for path in (entrypoint, INDEX):
        source = ROOT / path
        require(source.is_file() and not source.is_symlink(), "Missing SDK source")
        data = source.read_bytes()
        result[path] = (hashlib.sha256(data).hexdigest(), len(data.decode("utf-8").encode("utf-16-le")) // 2)
    return result


def capture(output, label, args):
    require(label in LABELS and output.name == f"sdk-quickstart-coverage-{label}.json"
            and os.getenv("UCAP_RUNTIME_COVERAGE") == "1" and os.getenv("COMPOSE_FILE") == COMPOSE,
            "Not a disposable SDK coverage request")
    family = "access" if label == "access" else "ci"
    require(re.fullmatch(rf"ucap-{family}-[a-f0-9-]{{36}}", os.getenv("COMPOSE_PROJECT_NAME", "")),
            "Unexpected SDK coverage project")
    require(args and re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1", args[0])
            and args[0] == "http://" + command("port", "api", "3000").decode("ascii").strip() + "/v1",
            "Unexpected SDK destination")
    if label in ("submit", "replay"):
        require(len(args) == 4 and args[1:3] == ["submit", "--authorize-read-only"]
                and re.fullmatch(UUID + "," + UUID, args[3])
                and len(set(args[3].split(","))) == 2, "Unexpected SDK registration arguments")
    elif label == "access":
        require(len(args) == 3 and all(re.fullmatch(UUID, arg) for arg in args[1:]),
                "Unexpected SDK access arguments")
    else:
        require(len(args) == 3 and args[1] == "gate" and re.fullmatch(UUID, args[2]),
                "Unexpected SDK gate arguments")
    entrypoint, exit_code = LABELS[label]
    expected = inventory(entrypoint)
    with tempfile.TemporaryDirectory(prefix="ucap-sdk-quick-v8-") as directory:
        # The real caller retains stdin/stdout/stderr; the collector never reads
        # credentials or tokens and retains only first-party coverage counters.
        result = subprocess.run(["node", entrypoint, *args], cwd=ROOT,
                                env={**os.environ, "NODE_V8_COVERAGE": directory}, check=False, timeout=140)
        require(result.returncode == exit_code, "Unexpected SDK exit")
        paths = list(Path(directory).iterdir())
        require(len(paths) == 1 and COVERAGE_FILE.fullmatch(paths[0].name)
                and paths[0].is_file() and not paths[0].is_symlink()
                and 0 < paths[0].stat().st_size <= MAX_BYTES, "Missing or excessive SDK coverage")
        records = normalize(json.loads(paths[0].read_text()), expected, ROOT.as_uri() + "/")
        require(set(records) == set(expected) and all(any(r["count"] > 0 for fn in record["functions"] for r in fn["ranges"])
                    for record in records.values()) and inventory(entrypoint) == expected,
                "SDK coverage source or execution drift")
        report = {"scope": "disposable-sdk-quickstart-raw-v8", "qualifies": False, "outcome": label,
                  "exitCode": result.returncode,
                  "collectorSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                  "sourceInventory": {p: value[0] for p, value in expected.items()}, "scripts": records}
        with output.open("x") as file:
            json.dump(report, file, sort_keys=True, separators=(",", ":"))
            file.write("\n")
    return result.returncode


if __name__ == "__main__":
    try:
        require(len(sys.argv) >= 5, "Expected result path and CLI arguments")
        sys.exit(capture(Path(sys.argv[1]), sys.argv[2], sys.argv[3:]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        print("Disposable SDK quickstart coverage could not be verified", file=sys.stderr)
        sys.exit(70)
