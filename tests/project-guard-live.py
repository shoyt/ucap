"""Actual named-volume loss probes, exclusively in a new synthetic project."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("prepare_project", ROOT / "scripts/prepare-project.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
SOURCES = ("scripts/prepare-project.py", "scripts/launcher.py", "deploy/provision.mjs",
           "compose.yaml", "tests/runtime-coverage.compose.yaml", "tests/project-guard-live.py")


def main(output):
    guard.require(output.name == "project-guard.json" and not output.exists()
                  and os.getenv("UCAP_RUNTIME_COVERAGE") == "1" and os.getenv("UCAP_PORT") == "0"
                  and os.getenv("COMPOSE_FILE") == "compose.yaml:tests/runtime-coverage.compose.yaml"
                  and re.fullmatch(r"ucap-ci-[a-f0-9-]{36}", os.getenv("COMPOSE_PROJECT_NAME", "")),
                  "Not a disposable system suite")
    materials = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in SOURCES}
    # Modify only this process environment. The system suite project remains untouched.
    project = "ucap-guard-" + str(uuid.uuid4())
    os.environ["COMPOSE_PROJECT_NAME"] = project
    invoke = guard.select_local()
    actual, expected, plan = guard.project_plan(invoke)
    guard.require(actual == project and plan == "fresh", "Guard fixture must be unused")
    results = {}
    try:
        initial_calls = []
        def initial_observed(*args, **kwargs):
            initial_calls.append(args)
            return invoke(*args, **kwargs)
        guard.require(guard.prepare(initial_observed) == "fresh", "Fresh guard preparation failed")
        guard.require(guard.prepare(initial_observed) == "existing", "Existing guard validation failed")
        guard.require([list(args) for args in initial_calls
                       if args[:2] in (("compose", "create"), ("compose", "run"))]
                      == [["compose", "create", "--no-build", "db", "worker", "api"],
                          guard.INIT, guard.VALIDATE, guard.VALIDATE],
                      "Fresh and repeated preparation command sequence changed")
        results["fresh-and-repeat"] = "initialized-once-and-validated"
        invoke("compose", "down", "--timeout", "5", timeout=45)
        names = set(expected)
        guard.require(guard.volume_names(invoke, project) == names, "Unexpected live volume inventory")

        def deny(missing):
            before = names - missing
            calls = []
            def observed(*args, **kwargs):
                calls.append(args)
                return invoke(*args, **kwargs)
            for check in (True, False):
                try:
                    guard.prepare(observed, check_only=check)
                except guard.GuardError:
                    pass
                else:
                    raise guard.GuardError("Missing volume was accepted")
            guard.require(not any(args[:2] in (("compose", "create"), ("compose", "run")) for args in calls)
                          and guard.volume_names(invoke, project) == before, "Refusal mutated project")

        for name, key in sorted(expected.items()):
            invoke("volume", "rm", name)
            deny({name})
            results[f"missing-{key}"] = "refused-without-creation"
            # Recreate only an empty synthetic placeholder for the next inventory
            # scenario. Never restore or fabricate a lost credential.
            invoke("volume", "create", "--label", f"com.docker.compose.project={project}",
                   "--label", f"com.docker.compose.volume={key}", name)
        project_again, expected_again, plan = guard.project_plan(invoke)
        guard.require((project_again, expected_again, plan) == (project, expected, "existing"),
                      "Recreated objects must not authorize fresh initialization")
        calls = []
        def observed(*args, **kwargs):
            calls.append(args)
            return invoke(*args, **kwargs)
        try:
            guard.prepare(observed)
        except subprocess.CalledProcessError:
            pass
        else:
            raise guard.GuardError("All empty secret objects passed validation")
        guard.require([list(args) for args in calls if args[:2] in (("compose", "create"), ("compose", "run"))]
                      == [guard.VALIDATE], "Existing empty project authorized reinitialization")
        results["recreated-empty-objects"] = "validate-only-denied"
        missing = {name for name, key in expected.items() if key in guard.MOUNTS}
        for name in sorted(missing):
            invoke("volume", "rm", name)
        deny(missing)
        results["missing-all-secrets"] = "refused-without-creation"
    finally:
        invoke("compose", "down", "--volumes", "--timeout", "5", timeout=45)
        guard.require(guard.project_plan(invoke) == (project, expected, "fresh"), "Guard cleanup not confirmed")
    guard.require(materials == {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in SOURCES},
                  "Project guard material changed")
    report = {"scope": "disposable-project-volume-guard", "qualifies": False, "project": project,
              "cleanupVerified": True, "scenarios": results, "materials": materials}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    print("PASS actual individual and complete secret-volume loss refused before creation in disposable project")


if __name__ == "__main__":
    try:
        guard.require(len(sys.argv) == 2, "Expected output path")
        main(Path(sys.argv[1]))
    except guard.GuardError as error:
        sys.exit(f"Disposable project guard verification refused: {error}")
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError, guard.launcher.Refused):
        sys.exit("Disposable project guard verification refused")
