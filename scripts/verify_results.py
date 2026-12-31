"""Cross-check this run's synthetic artifacts. No deployment access or credentials."""
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys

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


def main(folder):
    catalog = json.loads(Path("contracts/fixtures.json").read_text())
    compare_reports(folder, catalog)
    check_browser(folder)
    advice = json.loads((folder / "ai-advice.json").read_text())
    bad = json.loads((folder / "ai-bad.json").read_text())
    require(advice["advisoryOnly"] and advice["tools"] == []
            and advice["evidenceId"] == bad["evidence"]["evidenceId"], "Advice binding mismatch")
    rows = advice["recommendations"]
    require([r["control"] for r in rows] == ["AI-01", "AI-02", "AI-03"] and
            all(r["state"] == "failed" and r["decision"] == "disabled"
                and r["source"] == "deterministic" for r in rows), "Unexpected AI advice")
    names = ["ai-advice.json", "ai-drift.json", "mcp.json", "reassessment.json", "host.txt", "runtime.txt", "launcher.txt", "isolation.ndjson", "evidence-tests.json",
             "system.txt", "directory.txt", "access.txt", "sdk.txt", "inspection-trace.json"]
    names.extend(f"{name}.json" for name in catalog)
    names.extend(f"{name}.png" for name in SCREENS)
    digests = {}
    for name in names:
        file = folder / name
        require(file.is_file() and file.stat().st_size > 0, f"Missing result {name}")
        with file.open("rb") as stream:
            digests[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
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
