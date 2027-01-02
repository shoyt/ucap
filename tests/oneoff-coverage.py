"""Capture exact real one-off CLI exits and bounded V8 ranges, never verifier values."""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, COMPOSE, expected_scripts, normalize, require

CHILD = "tests/oneoff-coverage-child.mjs"
SCENARIOS = {
    "bootstrap-duplicate": ("bootstrap", 1, {"event": "identity.bootstrap.failed", "code": "INVALID_REQUEST"}),
    "bootstrap-created": ("bootstrap", 0, {"event": "identity.bootstrapped"}),
    "bootstrap-repeat": ("bootstrap", 1, {"event": "identity.bootstrap.failed", "code": "ALREADY_BOOTSTRAPPED"}),
    "recovery-valid": ("recovery-verifier", 0, {"event": "recovery-verifier.valid"}),
    "recovery-invalid-json": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-duplicate": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-invalid-utf8": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-oversized": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
}


def main(output, label):
    service, expected_exit, expected_observation = SCENARIOS[label]
    entry = f"packages/identity/dist/{service}.js"
    require(output.name == f"oneoff-coverage-{label}.json" and os.getenv("UCAP_RUNTIME_COVERAGE") == "1"
            and os.getenv("COMPOSE_FILE") == COMPOSE and os.getenv("UCAP_PORT") == "0"
            and re.fullmatch(r"ucap-ci-[a-f0-9-]{36}", os.getenv("COMPOSE_PROJECT_NAME", "")),
            "Not a disposable one-off project")
    require(subprocess.check_output(["docker", "context", "show"], cwd=ROOT, timeout=15).strip() == b"rootless",
            "Not a rootless test context")
    effective = json.loads(subprocess.check_output(
        ["docker", "compose", "--profile", "admin", "config", "--format", "json"], cwd=ROOT, timeout=30))
    definition = effective["services"][service]
    require(definition["command"] == ["node", entry] and definition["read_only"] is True
            and "ALL" in definition["cap_drop"], "Unexpected one-off execution boundary")
    if service == "bootstrap":
        mounts = definition["volumes"]
        require(len(mounts) == 1 and mounts[0]["source"] == "bootstrap-secret"
                and mounts[0]["target"] == "/run/bootstrap" and mounts[0]["read_only"] is True
                and set(definition["networks"]) == {"data"}, "Bootstrap scope changed")
        options = {}
    else:
        require(definition["network_mode"] == "none" and not definition.get("volumes")
                and definition["logging"]["driver"] == "none", "Recovery verifier scope changed")
        # A random synthetic password never becomes an argument or retained result.
        payload = {"recovery-invalid-json": b"{", "recovery-invalid-utf8": b"\xff",
                   "recovery-oversized": b" " * 4097,
                   "recovery-duplicate": b'{"username":"coverage-reviewer","\\u0075sername":"other","password":"synthetic input only"}'}.get(label)
        if payload is None:
            payload = json.dumps({"username": "coverage-reviewer", "password": secrets.token_hex(24)}).encode()
        options = {"input": payload}
    expected = expected_scripts(ROOT)
    child = (ROOT / CHILD).read_bytes()
    process = subprocess.run(
        ["docker", "compose", "run", "--no-deps", "--rm", "-T", service,
         "node", "--input-type=module", "-e", child.decode("utf-8"), entry],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=60, check=False, **options)
    require(process.returncode == 0 and 0 < len(process.stdout) <= 1024 * 1024, "Missing one-off capture")
    raw = json.loads(process.stdout)
    require(set(raw) == {"exitCode", "observation", "scripts", "result"}
            and type(raw["exitCode"]) is int and raw["exitCode"] == expected_exit
            and raw["observation"] == expected_observation, "One-off behavior mismatch")
    scripts = normalize({"result": raw["result"]}, expected)
    require(entry in scripts and raw["scripts"] == {p: value["sha256"] for p, value in scripts.items()}
            and any(r["count"] > 0 for fn in scripts[entry]["functions"] for r in fn["ranges"]),
            "One-off build or execution mismatch")
    require(expected_scripts(ROOT) == expected and (ROOT / CHILD).read_bytes() == child, "One-off identity drift")
    report = {"scope": "disposable-real-oneoff-raw-v8", "qualifies": False, "scenario": label,
              "entrypoint": entry, "exitCode": raw["exitCode"], "observation": raw["observation"],
              "materials": {CHILD: hashlib.sha256(child).hexdigest(),
                            "tests/oneoff-coverage.py": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()},
              "compiledInventory": {p: v[0] for p, v in expected.items()},
              "compiledLengths": {p: v[1] for p, v in expected.items()}, "scripts": scripts}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    # Preserve the actual prior bootstrap failure semantics; recovery cases
    # are explicit verification probes rather than replacements for recovery.
    return expected_exit if service == "bootstrap" else 0


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3, "Expected one-off result path and scenario")
        sys.exit(main(Path(sys.argv[1]), sys.argv[2]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        # No underlying process output, parameters, or verifier data.
        sys.exit(2)
