"""Exercise a separate source-bound probe against the real disposable control plane.

No new mount, privilege, network, listening port, image, or real target.
Only synthetic behavior labels and executed source edge identities are retained.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from ucap import api

TRACE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json")
IMAGE = re.compile(r"sha256:[0-9a-f]{64}")
FIXTURES = {
    "good": "pass", "bad": "blocked", "incomplete": "blocked", "unsupported": "blocked",
    "contradictory": "blocked", "ai-good": "pass", "ai-bad": "blocked", "ucap": "pass",
    "git-good": "pass", "git-bad": "blocked",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def run(*args, data=None, timeout=90):
    # Only known commands and bounded synthetic inputs. Never emit underlying
    # subprocess errors, credentials, raw responses or Docker environment.
    result = subprocess.run(args, cwd=ROOT, input=data or "", text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout, check=True)
    require(len(result.stdout.encode()) <= 8 * 1024 * 1024, "Diagnostic command output bound")
    return result.stdout.strip()


def compose(*args, **kwargs):
    return run("docker", "compose", *args, **kwargs)


def expect_error(status, action, code=None):
    try:
        action()
    except SystemExit as exc:
        value = str(exc.code)
        require(value.startswith(f"HTTP {status} ")
                and (code is None or value.startswith(f"HTTP {status} {code} (")),
                "Unexpected diagnostic rejection")
        return
    raise ValueError("Forbidden diagnostic operation succeeded")


def exercise(token, evaluator):
    actual = {}
    pins = json.loads((ROOT / "contracts/fixtures.json").read_text())
    require(set(pins) == set(FIXTURES), "Synthetic probe fixture vocabulary changed")
    expect_error(401, lambda: api("GET", "session"))
    expect_error(400, lambda: api("POST", "assets", token, {
        "name": "unapproved", "fixture": "good", "authorizeReadOnly": False
    }, uuid.uuid4()))
    asset_ids = {}
    for fixture, gate in FIXTURES.items():
        key = uuid.uuid4()
        requested = {"name": fixture, "fixture": fixture, "authorizeReadOnly": True}
        asset = api("POST", "assets", token, requested, key)["id"]
        require(api("POST", "assets", token, requested, key)["id"] == asset,
                "Asset request replay changed identity")
        asset_ids[fixture] = asset
        request_key = uuid.uuid4()
        path = f"assets/{asset}/assessments"
        job = api("POST", path, token, key=request_key)["id"]
        require(api("POST", path, token, key=request_key)["id"] == job,
                "Assessment request replay changed identity")
        queued = api("GET", f"assessments/{job}", token)
        require(queued["status"] == "queued" and queued["version"] == 1 and queued["report"] is None,
                "Queued assessment state incorrect")
        require(run("bash", "scripts/assess.sh", timeout=160) == "Assessment submitted",
                "Diagnostic isolated assessment incomplete")
        report = api("GET", f"assessments/{job}", token)
        require(report["status"] == "completed" and report["report"]["gate"] == gate,
                "Diagnostic gate differs from the synthetic expectation")
        summary = report["report"]
        evidence = api("GET", "evidence/" + summary["evidenceId"], token)
        require(summary["manifest"] == evidence["manifest"]
                and summary["manifest"]["fixture"] == fixture
                and summary["manifest"]["snapshotDigest"] == pins[fixture]
                and summary["manifest"]["imageId"] == evaluator
                and len(evidence["result"]["observations"]) == (3 if fixture.startswith("ai-") else 2),
                "Diagnostic evidence binding incorrect")
        actual[fixture] = gate
    asset = asset_ids["good"]
    canceled = api("POST", f"assets/{asset}/assessments", token, key=uuid.uuid4())["id"]
    cancel_path = f"assessments/{canceled}/cancel"
    expect_error(409, lambda: api("POST", cancel_path, token, {"version": 9}),
                 "VERSION_OR_STATE_CONFLICT")
    require(api("POST", cancel_path, token, {"version": 1}) == {"status": "ok"}
            and api("GET", f"assessments/{canceled}", token)["status"] == "canceled",
            "Diagnostic cancellation not committed")
    return actual


def drain(role):
    # The file names are generated inside the trusted diagnostic preload.
    # Read only the fixed private trace directory and exact UUID-named files.
    compose("kill", "-s", "SIGUSR2", role)
    seen = {}
    for _ in range(20):
        time.sleep(.5)
        names = compose("exec", "-T", role, "sh", "-ec",
                        'for p in /tmp/ucap-decision/*.json; do [ ! -f "$p" ] || basename "$p"; done').splitlines()
        require(len(names) <= 256 and len(names) == len(set(names))
                and all(TRACE.fullmatch(name) for name in names), "Unexpected diagnostic trace names")
        for name in sorted(set(names) - set(seen)):
            path = "/tmp/ucap-decision/" + name
            size = int(compose("exec", "-T", role, "wc", "-c", path).split()[0])
            require(0 < size <= 262144, "Diagnostic trace exceeds its bound")
            raw = compose("exec", "-T", role, "cat", path)
            require(len(raw.encode()) == size, "Diagnostic trace truncated")
            row = json.loads(raw)
            require(row.get("id") + ".json" == name and row.get("role") == role,
                    "Diagnostic trace identity mismatch")
            seen[name] = row
        if any(row.get("kind") == "snapshot" for row in seen.values()):
            break
    require(sum(row.get("kind") == "snapshot" for row in seen.values()) == 1, "Missing service snapshot")
    require(0 < len(seen) <= 256 and sum(len(json.dumps(row)) for row in seen.values()) <= 6 * 1024 * 1024,
            "Diagnostic trace aggregate bound")
    return list(seen.values())


def main(folder):
    require(os.getuid() != 0 and run("docker", "context", "show") == "rootless"
            and "name=rootless" in run("docker", "info", "--format", "{{json .SecurityOptions}}"),
            "Rootless diagnostic Docker required")
    project = f"ucap-decision-{uuid.uuid4()}"
    base = str(ROOT / "compose.yaml")
    override = folder / "decision-service-override.json"
    os.environ.update(COMPOSE_PROJECT_NAME=project, UCAP_PORT="0", COMPOSE_FILE=base + ":" + str(override))
    require(not compose("ps", "-aq") and not run("docker", "volume", "ls", "-q",
            "--filter", f"name=^{project}_"), "Expected a fresh diagnostic project")
    # Compare the complete resolved topology, not a subset of security settings.
    normal = json.loads(run("docker", "compose", "-f", base, "config", "--format", "json"))
    expected = copy.deepcopy(normal)
    change = json.loads(override.read_text())
    require(set(change) == {"services"} and set(change["services"]) == {"api", "worker"}
            and change["services"]["api"] == change["services"]["worker"],
            "Unexpected diagnostic override")
    for role in ("api", "worker"):
        directive = change["services"][role]
        env = directive["environment"]
        count = int(env["UCAP_DECISION_PARTS"])
        require(set(directive) == {"environment"} and 1 <= count <= 16
                and set(env) == {"NODE_OPTIONS", "UCAP_DECISION_PARTS",
                                 *(f"UCAP_DECISION_{i}" for i in range(count))}
                and not set(env) & set(normal["services"][role]["environment"]),
                "Unexpected diagnostic environment change")
        expected["services"][role]["environment"].update(directive["environment"])
    require(json.loads(compose("config", "--format", "json")) == expected,
            "Diagnostic project changed ordinary isolation or configuration")
    images = {name: run("docker", "image", "inspect", "--format", "{{.Id}}", tag)
              for name, tag in (("application", "ucap-local:1a"), ("evaluator", "ucap-evaluator:1a"))}
    require(all(IMAGE.fullmatch(value) for value in images.values()), "Unexpected diagnostic image identity")
    try:
        print("Diagnostic service probe: prepare disposable project", flush=True)
        run(sys.executable, "-I", "-B", "scripts/prepare-project.py", "--prepare", timeout=150)
        compose("up", "-d", "--wait", "db")
        compose("exec", "-T", "db", "bash", "/migrations/migrate.sh")
        print("Diagnostic service probe: start source-bound services", flush=True)
        compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "90", "worker", "api")
        address = compose("port", "api", "3000")
        require(re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}", address), "Unexpected diagnostic API address")
        os.environ["UCAP_PORT"] = address.split(":")[1]
        credentials = {"username": "decision-operator", "password": secrets.token_hex(24)}
        compose("run", "--rm", "--no-deps", "-T", "bootstrap", data=json.dumps(credentials))
        token = api("POST", "session", body={**credentials, "provider": "local"})["token"]
        print("Diagnostic service probe: exercise synthetic API and evaluator", flush=True)
        try:
            actual = exercise(token, images["evaluator"])
        finally:
            require(api("DELETE", "session", token) == {"status": "ok"}, "Diagnostic session revocation refused")
        expect_error(401, lambda: api("GET", "session", token))
        print("Diagnostic service probe: collect bounded source edge snapshots", flush=True)
        services = {role: drain(role) for role in ("api", "worker")}
        result = {
            "scope": "separate-disposable-instrumented-service-execution", "qualifies": False,
            "manifestSha256": hashlib.sha256((folder / "decision-service-manifest.json").read_bytes()).hexdigest(),
            "overrideSha256": hashlib.sha256(override.read_bytes()).hexdigest(),
            "images": images, "onlyProbeEnvironmentChanged": True,
            "fixtureGates": actual, "replay": True, "versionCancellation": True, "revoked": True,
            "services": services,
        }
    finally:
        os.environ["UCAP_PORT"] = "0"
        compose("down", "--volumes", "--timeout", "8")
    (folder / "decision-service-trace.json").write_text(json.dumps(result) + "\n")
    print("PASS separate actual instrumented API, worker and child processes with synthetic evidence")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Expected diagnostic results directory")
        main(Path(sys.argv[1]).resolve())
    except (ValueError, OSError, KeyError, TypeError, SystemExit, subprocess.SubprocessError):
        sys.exit("Disposable service decision exercise refused; no runtime values retained")
