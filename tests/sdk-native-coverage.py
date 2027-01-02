"""Collect exact first-party V8 ranges from the existing native SDK test/build.

No test source, dependencies, arguments, source text, environment, or raw V8
files are retained. The temporary raw outputs are private and removed.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, MAX_BYTES, COVERAGE_FILE, normalize, require

COMMANDS = {
    "build": (["sdk/javascript/build.mjs"], "sdk/javascript/build.mjs"),
    "native": (["--test", "--test-isolation=none", "sdk/javascript/test.mjs"], "sdk/javascript/index.mjs"),
}


def inventory():
    result = {}
    for _, path in COMMANDS.values():
        source = ROOT / path
        require(source.is_file() and not source.is_symlink(), "Missing SDK source")
        data = source.read_bytes()
        result[path] = (hashlib.sha256(data).hexdigest(), len(data.decode("utf-8").encode("utf-16-le")) // 2)
    return result


def main(destination):
    require(destination.name == "sdk-native-coverage.json", "Unexpected SDK evidence path")
    expected = inventory()
    reports = {}
    for name, (args, entrypoint) in COMMANDS.items():
        with tempfile.TemporaryDirectory(prefix="ucap-sdk-v8-") as directory:
            subprocess.run(["node", *args], cwd=ROOT,
                           env={**os.environ, "NODE_V8_COVERAGE": directory},
                           check=True, timeout=120)
            paths = list(Path(directory).iterdir())
            require(len(paths) == 1 and COVERAGE_FILE.fullmatch(paths[0].name)
                    and paths[0].is_file() and not paths[0].is_symlink()
                    and 0 < paths[0].stat().st_size <= MAX_BYTES, "Missing or excessive SDK V8 snapshot")
            records = normalize(json.loads(paths[0].read_text()), expected, ROOT.as_uri() + "/")
            require(set(records) == {entrypoint}, "Unexpected SDK entrypoint inventory")
            require(any(r["count"] > 0 for fn in records[entrypoint]["functions"] for r in fn["ranges"]),
                    "Missing SDK execution")
            reports[name] = records
    require(inventory() == expected, "SDK source drift")
    destination.write_text(json.dumps({
        "scope": "disposable-sdk-native-raw-v8", "qualifies": False,
        "sourceInventory": {p: v[0] for p, v in expected.items()},
        "commands": reports,
    }, indent=2) + "\n")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Expected output path")
        main(Path(sys.argv[1]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Disposable SDK native coverage could not be verified")
