"""Measure actual API process execution across disposable LDAPS scenarios."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from runtime_coverage import capture, command, expected_scripts, require

COMPOSE = "compose.yaml:tests/directory/compose.yaml:tests/directory/coverage.compose.yaml"
PHASES = ("mapped", "hostname-mismatch", "outage-recovery")
MATERIALS = ("tests/directory-coverage.py", "tests/runtime_coverage.py",
             "tests/directory/test.sh", "tests/directory/compose.yaml", "tests/directory/coverage.compose.yaml")


def main(output, phase):
    port = os.getenv("UCAP_PORT", "")
    require(os.getenv("UCAP_RUNTIME_COVERAGE") == "1"
            and re.fullmatch(r"ucap-ldap-[0-9a-f-]{36}", os.getenv("COMPOSE_PROJECT_NAME", ""))
            and os.getenv("COMPOSE_FILE") == COMPOSE
            and re.fullmatch(r"[0-9]{4,5}", port) and 1024 <= int(port) <= 65535
            and phase in PHASES, "Refusing non-disposable directory project")
    require(command("port", "api", "3000").decode("ascii").strip() == f"127.0.0.1:{port}",
            "Directory coverage requires loopback binding")
    expected = expected_scripts(ROOT)
    service = capture("api", expected, True)
    source = service["scripts"].get("packages/identity/dist/directory.js", {})
    for name in ("verifyDirectory", "directoryLogin"):
        require(any(fn["functionName"] == name and any(r["count"] > 0 for r in fn["ranges"])
                    for fn in source.get("functions", [])), "Missing actual LDAPS execution")
    report = {"scope": "disposable-directory-api-raw-v8", "qualifies": False, "phase": phase,
              "compiledInventory": {p: value[0] for p, value in expected.items()},
              "compiledLengths": {p: value[1] for p, value in expected.items()},
              "materials": {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in MATERIALS},
              "service": service}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    print("PASS real LDAPS API execution captured:", phase)


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3, "Expected output and phase")
        main(Path(sys.argv[1]), sys.argv[2])
    except Exception:
        sys.exit("Disposable directory coverage refused")
