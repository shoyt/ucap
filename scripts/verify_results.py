"""Cross-check this run's synthetic artifacts. No deployment access or credentials."""
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys
import uuid

SCREENS = (
    "ai-static", "ai-static-mobile", "users", "teams", "services-mobile", "rotation-mobile", "rotation", "assets",
    "assets-mobile", "governance", "governance-mobile", "review", "review-mobile",
    "lineage-error", "lineage-mobile", "lineage",
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def compare_reports(folder, catalog):
    isolated = (folder / "isolation.ndjson").read_text().splitlines()
    remaining = set(catalog)
    for line in isolated:
        row = json.loads(line)
        name = row["fixture"]
        require(name in remaining, "Unexpected or duplicate fixture")
        remaining.remove(name)
        data = json.loads((folder / f"{name}.json").read_text())
        job = data["assessment"]
        report = job["report"]
        evidence = data["evidence"]
        manifest = evidence["manifest"]
        require(job["status"] == "completed" and manifest == report["manifest"], "Report mismatch")
        require(manifest["fixture"] == name and manifest["assetId"] == job["assetId"]
                and manifest["assessmentId"] == job["assessmentId"]
                and evidence["evidenceId"] == report["evidenceId"], "Evidence binding mismatch")
        require(manifest["snapshotDigest"] == row["snapshotDigest"] == catalog[name]
                and manifest["imageId"] == row["image"], "Evaluator or snapshot drift")
        if name == "git-good":
            source = manifest.get("source")
            require(isinstance(source, dict) and source == row.get("source"), "Git source lineage mismatch")
            fields = [source[k] for k in ("repositoryId", "commit", "commitSha256", "tree", "contentDigest")]
            pin = hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()
            require(pin == catalog[name], "Git source identity does not match the authorized pin")
        else:
            require("source" not in manifest and "source" not in row, "Unexpected Git lineage")
        require(evidence["result"] == {"version": row["version"], "observations": row["observations"]},
                "Isolated observations differ from API evidence")
    require(not remaining, "Missing isolated results")


def check_browser(folder):
    for name in SCREENS:
        with (folder / f"{name}.png").open("rb") as image:
            header = image.read(24)
        require(header[:8] == b"\x89PNG\r\n\x1a\n" and header[12:16] == b"IHDR", "Invalid screenshot")
        width, height = struct.unpack(">II", header[16:24])
        mobile = name.endswith(("-mobile", "-error"))
        require(width == (390 if mobile else 1360) and height > 0, f"Check viewport for {name}")
    trace = json.loads((folder / "inspection-trace.json").read_text())
    require([step["step"] for step in trace["steps"]] == [
        "interrupted-read-withheld-result", "retry-verified-gate-and-approval", "escape-restored-focus"
    ], "Incomplete evidence read trace")


def check_ci_event(folder, catalog):
    data = json.loads((folder / "ci-event.json").read_text())
    require(data["scope"] == "synthetic" and data["gate"] == "pass"
            and data["identicalDeliveryCount"] == 4, "Incomplete signed CI gate result")
    for key in ("eventId", "assessmentId", "assetId", "evidenceId"):
        require(str(uuid.UUID(data[key])) == data[key], "Invalid signed CI identity")
    fixture = json.loads((folder / "git-good.json").read_text())
    require(data["assetId"] == fixture["assessment"]["assetId"]
            and data["assessmentId"] != fixture["assessment"]["assessmentId"]
            and data["evidenceId"] != fixture["evidence"]["evidenceId"], "CI event not a new scoped assessment")
    source = fixture["evidence"]["manifest"]["source"]
    require(data["source"] == {"repositoryId": source["repositoryId"], "commit": source["commit"],
                               "snapshotDigest": catalog["git-good"]}, "CI source mismatch")
    for key in ("signatureTamperRejected", "scopeRejected", "staleRejected", "conflictingReplayRejected",
                "bindingRevocationRejected", "credentialRevocationRejected"):
        require(data[key] is True, "Missing signed CI negative control")


def check_runtime_coverage(folder):
    first = None
    for suite in ("system", "access"):
        for phase in ("before-rotation", "before-restore", "final"):
            result = json.loads((folder / f"runtime-coverage-{suite}-{phase}.json").read_text())
            require(result["scope"] == "disposable-real-process-raw-v8"
                    and result["qualifies"] is False and result["phase"] == phase, "Wrong process coverage scope")
            inventory = result["compiledInventory"]
            require(inventory and (first is None or first == inventory), "Inconsistent image builds")
            first = inventory
            require(set(result["services"]) == {"api", "worker"}, "Missing service coverage")
            for name, service in result["services"].items():
                scripts = service["scripts"]
                require(service["entrypoint"] == f"apps/{name}/dist/main.js" and service["entrypoint"] in scripts
                        and len(scripts) == service["observedScripts"], "Missing process entrypoint")
                for path, script in scripts.items():
                    require(script["sha256"] == inventory[path], "Process coverage build mismatch")


def check_runtime_overlay(folder):
    overlay = json.loads((folder / "coverage-runtime-overlay.json").read_text())
    require(overlay["scope"] == "exact-location-runtime-overlay-on-vitest-denominator"
            and overlay["qualifies"] is False and overlay["reconciliations"], "Missing exact location overlay")
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    for metric in ("lines", "statements", "branches", "functions"):
        prior = overlay["baseline"][metric]
        now = overlay["summary"][metric]
        require(prior["total"] == unit["metrics"][metric]["total"] == now["total"]
                and prior["covered"] == unit["metrics"][metric]["covered"]
                and now["total"] >= now["covered"] >= prior["covered"], "Coverage denominator or counts drift")
    compiled = json.loads((folder / "runtime-coverage-system-final.json").read_text())["compiledInventory"]
    require({path: data["compiledSha256"] for path, data in overlay["maps"].items()} == compiled,
            "Mapped code does not match runtime inventory")
    for data in overlay["maps"].values():
        require(unit["files"][data["original"]]["sha256"] == data["sourceSha256"],
                "Source mapping identity drift")


def required_outputs(catalog):
    names = ["restore-system.json", "restore-access.json", "throughput.json", "metrics.json", "ai-advice.json", "ai-drift.json", "mcp.json", "reassessment.json", "persistent-schedule.json", "dispatcher.txt", "review-manifest.json", "git-source.txt", "git-pack.txt", "git-https.txt", "ci-event.json", "host.txt", "runtime.txt", "launcher.txt", "isolation.ndjson", "evidence-tests.json",
             "system.txt", "directory.txt", "access.txt", "sdk.txt", "inspection-trace.json"]
    names.extend(("coverage-runtime-overlay.json", "coverage-runtime-overlay-istanbul.json",
                  "coverage-vitest-raw.json", "coverage-vitest-inventory.json"))
    names.extend(f"runtime-coverage-{suite}-{phase}.json" for suite in ("system", "access")
                 for phase in ("before-rotation", "before-restore", "final"))
    names.extend(f"{name}.json" for name in catalog)
    names.extend(f"{name}.png" for name in SCREENS)
    return names


def main(folder):
    catalog = json.loads(Path("contracts/fixtures.json").read_text())
    compare_reports(folder, catalog)
    check_browser(folder)
    check_ci_event(folder, catalog)
    check_runtime_coverage(folder)
    check_runtime_overlay(folder)
    digests = {}
    for name in required_outputs(catalog):
        file = folder / name
        require(file.is_file() and file.stat().st_size > 0, f"Missing result {name}")
        with file.open("rb") as stream:
            digests[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    source = json.loads((folder / "review-manifest.json").read_text())
    require(source["commit"] == revision and source["inventoryComplete"] is True
            and source["trackedEntries"] == len(source["entries"]), "Incomplete exact-source inventory")
    versions = {
        "node": ["node", "--version"], "npm": ["npm", "--version"],
        "python": [sys.executable, "--version"], "docker": ["docker", "version", "--format", "{{.Server.Version}}"],
        "compose": ["docker", "compose", "version", "--short"],
    }
    tools = {name: subprocess.check_output(command, text=True).strip() for name, command in versions.items()}
    (folder / "verification.json").write_text(json.dumps({
        "revision": revision, "scope": "synthetic fixtures", "tools": tools, "sha256": digests,
    }, indent=2) + "\n")
    print(f"PASS {len(catalog)} independent report comparisons and {len(SCREENS)} browser captures")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
