"""Real provision CLI behavior and native V8 ranges in unused disposable volumes."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import ROOT, COMPOSE, CoverageError, normalize, require

SOURCE = "deploy/provision.mjs"
CHILD = "tests/provision-coverage-child.mjs"
STAGE = "admission"
MOUNTS = {"db-secret": "/run/db", "api-secret": "/run/api", "worker-secret": "/run/worker",
          "bootstrap-secret": "/run/bootstrap", "keys": "/run/keys"}
SCENARIOS = {
    "stage-uninitialized": (1, "uninitialized-denied"),
    "validate-uninitialized": (1, "uninitialized-denied"),
    "create": (0, "created"),
    "repeat": (0, "preserved"),
    "stage": (0, "staged"),
    "initialize-repeat": (1, "initialize-denied"),
    "stage-duplicate": (1, "overwrite-denied"),
    "stage-missing-version": (1, "invalid-stage-denied"),
    "stage-leading-zero": (1, "invalid-stage-denied"),
    "stage-too-low": (1, "invalid-stage-denied"),
    "stage-too-high": (1, "invalid-stage-denied"),
    "stage-extra-argument": (1, "invalid-stage-denied"),
    "stage-unknown-command": (1, "invalid-stage-denied"),
    "stage-max": (0, "staged"),
    "missing-db": (1, "partial-denied"),
    "missing-api": (1, "partial-denied"),
    "missing-worker": (1, "partial-denied"),
    "missing-bootstrap": (1, "partial-denied"),
    "missing-key": (1, "partial-denied"),
    "password-size": (1, "invalid-file-denied"),
    "password-content": (1, "invalid-password-denied"),
    "key-size": (1, "invalid-file-denied"),
    "password-symlink": (1, "invalid-file-denied"),
    "password-dangling-symlink": (1, "invalid-file-denied"),
    "password-directory": (1, "invalid-file-denied"),
    "password-hardlink": (1, "invalid-file-denied"),
    "key-mode": (1, "invalid-file-denied"),
    "final-repeat": (0, "preserved"),
}


def command(args, env, timeout=30):
    return subprocess.run(["docker", *args], cwd=ROOT, env=env, timeout=timeout, check=True,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def empty_project(env):
    label = "label=com.docker.compose.project=" + env["COMPOSE_PROJECT_NAME"]
    return all(not command(args + ["--filter", label], env).strip() for args in (
        ["volume", "ls", "-q"], ["ps", "-aq"], ["network", "ls", "-q"]))


def main(output):
    global STAGE
    require(output.name == "provision-coverage.json" and not output.exists()
            and os.getenv("UCAP_RUNTIME_COVERAGE") == "1"
            and os.getenv("COMPOSE_FILE") == COMPOSE and os.getenv("UCAP_PORT") == "0"
            and re.fullmatch(r"ucap-ci-[a-f0-9-]{36}", os.getenv("COMPOSE_PROJECT_NAME", "")),
            "Not a disposable system suite")
    env = dict(os.environ)
    require(command(["context", "show"], env).strip() == b"rootless", "Not a rootless test context")
    env["COMPOSE_PROJECT_NAME"] = "ucap-provision-" + str(uuid.uuid4())
    project = env["COMPOSE_PROJECT_NAME"]
    STAGE = "empty-project"
    require(empty_project(env), "Provision test project is not empty")
    STAGE = "effective-config"
    config = json.loads(command(["compose", "config", "--format", "json"], env))
    definition = config["services"]["provision"]
    require(definition["command"] == ["node", SOURCE] and definition["image"] == "ucap-local:1a"
            and definition["network_mode"] == "none" and definition["read_only"] is True
            and "ALL" in definition["cap_drop"] and not definition.get("privileged")
            and not definition.get("devices") and not definition.get("ports")
            and definition["pull_policy"] == "never", "Provision execution boundary changed")
    mounts = definition["volumes"]
    require(len(mounts) == len(MOUNTS)
            and all(record["type"] == "volume" and not record.get("read_only") for record in mounts)
            and {record["source"]: record["target"] for record in mounts} == MOUNTS,
            "Provision volume scope changed")
    require(set(config["volumes"]) == set(MOUNTS) | {"pgdata", "evidence"},
            "Unexpected provision project volumes")
    for name, volume in config["volumes"].items():
        require(volume["name"] == project + "_" + name
                and not volume.get("external") and not volume.get("driver_opts"),
                "Provision volume is not independently owned")
    require(all(network["name"] == project + "_" + name and not network.get("external")
                for name, network in config["networks"].items()), "Unexpected network ownership")
    STAGE = "image-identity"
    image = command(["image", "inspect", "--format", "{{.Id}}", "ucap-local:1a"], env).decode().strip()
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", image)
            and command(["image", "inspect", "--format", "{{.Config.User}}", "ucap-local:1a"], env).strip() == b"1000",
            "Provision image identity changed")
    sources = {path: (ROOT / path).read_bytes() for path in (SOURCE, CHILD)}
    source_digest = hashlib.sha256(sources[SOURCE]).hexdigest()
    length = len(sources[SOURCE].decode("utf-8").encode("utf-16-le")) // 2
    expected = {SOURCE: (source_digest, length)}
    try:
        STAGE = "actual-provision-container"
        try:
            blob = command(["compose", "run", "--no-deps", "--rm", "-T", "provision",
                            "node", "--input-type=module", "-e", sources[CHILD].decode("utf-8")], env, timeout=120)
        except subprocess.CalledProcessError as error:
            # Never print subprocess output. Only accept an exact bounded,
            # closed diagnostic from the fixed fixture.
            diagnostic = None
            if isinstance(error.stdout, bytes) and 0 < len(error.stdout) <= 256:
                try:
                    diagnostic = json.loads(error.stdout)
                except ValueError:
                    pass
            if (isinstance(diagnostic, dict) and set(diagnostic) == {"failure", "phase"}
                    and isinstance(diagnostic["failure"], str) and isinstance(diagnostic["phase"], str)
                    and diagnostic["failure"] in set(SCENARIOS) | {"preflight"}
                    and diagnostic["phase"] in {"setup", "spawn", "exit", "outcome", "coverage", "postcondition"}):
                raise CoverageError(f"Provision fixture {diagnostic['failure']}: {diagnostic['phase']} refused") from None
            raise CoverageError("Provision fixture command failed") from None
        STAGE = "capture-validation"
        require(0 < len(blob) <= 1024 * 1024, "Missing bounded provision capture")
        raw = json.loads(blob)
        require(set(raw) == {"sourceSha256", "cases"} and raw["sourceSha256"] == source_digest
                and set(raw["cases"]) == set(SCENARIOS), "Provision scenarios or source changed")
        cases = {}
        for label, (exit_code, observation) in SCENARIOS.items():
            row = raw["cases"][label]
            require(set(row) == {"exitCode", "observation", "result"}
                    and type(row["exitCode"]) is int and row["exitCode"] == exit_code
                    and row["observation"] == observation, "Unexpected provision behavior")
            scripts = normalize({"result": row["result"]}, expected)
            require(set(scripts) == {SOURCE}
                    and any(r["count"] > 0 for fn in scripts[SOURCE]["functions"] for r in fn["ranges"]),
                    "Missing actual provision execution")
            cases[label] = {"exitCode": exit_code, "observation": observation, "scripts": scripts}
        require(command(["image", "inspect", "--format", "{{.Id}}", "ucap-local:1a"], env).decode().strip() == image
                and all((ROOT / path).read_bytes() == data for path, data in sources.items()),
                "Provision source or image changed")
    finally:
        # The project name is generated here and checked empty before any creation.
        previous_stage = STAGE
        STAGE = "fixture-cleanup"
        command(["compose", "down", "--volumes", "--timeout", "5"], env, timeout=45)
        require(empty_project(env), "Provision project cleanup not confirmed")
        STAGE = previous_stage
    materials = {path: hashlib.sha256(data).hexdigest() for path, data in sources.items()}
    materials["tests/provision-coverage.py"] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    report = {"scope": "disposable-provision-native-v8", "qualifies": False, "project": project,
              "image": image, "sourceInventory": {SOURCE: source_digest}, "sourceLengths": {SOURCE: length},
              "materials": materials, "scenarios": cases, "cleanupVerified": True}
    STAGE = "proof-write"
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    print(f"PASS {len(cases)} actual provision scenarios, isolated volumes removed, no secret values retained")


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2, "Expected provision output path")
        main(Path(sys.argv[1]))
    except CoverageError as error:
        # CoverageError is raised only with fixed, non-secret messages or the
        # closed diagnostic above. All other exception contents remain hidden.
        sys.exit(f"Disposable provision verification refused: {error}")
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit(f"Disposable provision verification refused at {STAGE}")
