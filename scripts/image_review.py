"""Compare the offline OS reports with immutable local image layers."""
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
BASELINE = json.loads((ROOT / "docs/assurance/1d/high-baseline.json").read_text())
PRIOR = set(BASELINE) | {"CVE-2023-45853", "CVE-2026-6653"}
PRIOR_PACKAGES = {name for names in BASELINE.values() for name in names}

IMAGES = {
    "api": "ucap-local:1a",
    "db": "ucap-db:1d",
    "evaluator": "ucap-evaluator:1a",
}


def image_record(service, image):
    config = image["Config"]
    uid = config.get("User")
    required = {"api": "1000", "evaluator": "65532:65532", "db": "postgres"}
    if uid != required[service] or (service != "db" and config.get("Volumes")):
        raise ValueError("Unexpected image user or volumes")
    return {"id": image["Id"], "layers": image["RootFS"]["Layers"],
            "user": uid, "architecture": image["Architecture"]}


def package_version(pkg):
    epoch = str(pkg["Epoch"]) + ":" if pkg.get("Epoch") else ""
    release = "-" + pkg["Release"] if pkg.get("Release") else ""
    return epoch + pkg["Version"] + release


def database_window(folder):
    lines = (folder / "scanner.txt").read_text().splitlines()

    def timestamp(field):
        value, = [line.strip().split(": ", 1)[1] for line in lines
                  if line.strip().startswith(field + ": ")]
        if not value.endswith(" +0000 UTC"):
            raise ValueError("Expected UTC scanner timestamp")
        parsed = datetime.fromisoformat(value.removesuffix(" +0000 UTC"))
        if parsed.tzinfo is not None:
            raise ValueError("Ambiguous scanner timestamp")
        return parsed.replace(tzinfo=timezone.utc)

    updated = timestamp("UpdatedAt")
    due = timestamp("NextUpdate")
    downloaded = timestamp("DownloadedAt")
    if updated >= due or downloaded < updated:
        raise ValueError("Inconsistent advisory database timestamps")
    return updated, due, downloaded


def require_current(folder, now):
    _, due, downloaded = database_window(folder)
    if not downloaded <= now < due:
        raise ValueError("Trivy evidence outside its update window")


def database_status(folder):
    updated, due, downloaded = database_window(folder)
    status = "past scheduled refresh" if downloaded >= due else "within update window"
    return f"Advisory database updated {updated:%Y-%m-%d %H:%M} UTC ({status} at download)."


def inspect_report(report, layers, service):
    family = "alpine"
    metadata = report["Metadata"]
    if not layers or metadata["DiffIDs"] != layers:
        raise ValueError("Image filesystem differs from the scanned layers")
    if report["Trivy"]["Version"] != "0.77.0" or metadata["OS"]["Family"] != family:
        raise ValueError("Unexpected scanner or OS")
    result, = report["Results"]
    if result["Class"] != "os-pkgs" or result["Type"] != family:
        raise ValueError("Missing expected OS analysis")
    package = "libxml2" if service == "db" else "zlib"
    versions = [package_version(pkg) for pkg in result.get("Packages", []) if pkg["Name"] == package]
    if len(versions) != 1 or not versions[0]:
        raise ValueError(f"Missing or ambiguous {package} inventory")
    reviewed = {package: versions[0]}
    pins = (ROOT / "deploy/alpine.sha256").read_text().splitlines()
    expected = {Path(line.split()[1]).stem for line in pins}
    required = {"busybox", "busybox-binsh", "ssl_client", "musl", "musl-utils"}
    if service == "db":
        required.add("krb5-libs")
    else:
        expected = {item for item in expected if not item.startswith("krb5-libs-")}
    packages = result["Packages"]
    selected = [pkg for pkg in packages if pkg["Name"] in required]
    patched = {pkg["Name"]: package_version(pkg) for pkg in selected}
    if len(selected) != len(patched) or set(patched) != required or {f"{k}-{v}" for k, v in patched.items()} != expected:
        raise ValueError("Alpine package revisions differ from reviewed pins")
    reviewed.update(patched)
    findings = result.get("Vulnerabilities", [])
    for value in [metadata["ImageID"], *layers]:
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
            raise ValueError("Invalid image digest")
    if not isinstance(findings, list) or any(
        row["Severity"] not in ("UNKNOWN", "LOW", "MEDIUM", "HIGH", "CRITICAL")
        for row in findings
    ):
        raise ValueError("Invalid OS findings")
    return {
        "family": family,
        "reviewedPackage": reviewed,
        "priorHighPackages": sorted(PRIOR_PACKAGES.intersection(pkg["Name"] for pkg in packages)),
        "priorAdvisories": sorted({row["VulnerabilityID"] for row in findings
                                   if row["VulnerabilityID"] in PRIOR}),
        "os": metadata["OS"]["Name"],
        "imageConfig": metadata["ImageID"],
        "counts": dict(Counter(row["Severity"] for row in findings)),
        "fixedVersionAvailable": sum(bool(row.get("FixedVersion")) for row in findings),
        "critical": sorted({row["VulnerabilityID"] for row in findings
                            if row["Severity"] == "CRITICAL"}),
    }


def release_summary(folder, images):
    if set(images) != set(IMAGES.values()):
        raise ValueError("Incomplete runtime image inventory")
    reviews = (folder / "os-review.ndjson").read_text().splitlines()
    lines = [
        "## Production on hold",
        "",
        "Synthetic rehearsal only. Independent risk review and release approval remain open.",
        "",
        database_status(folder),
        "",
        "| Service | Package matches | Critical | High | Fixed version listed | Prior CVE matches |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for (service, name), line in zip(IMAGES.items(), reviews, strict=True):
        image = images[name]
        report = json.loads((folder / f"os-{service}.json").read_text())
        review = inspect_report(report, image["layers"], service)
        expected = dict(service=service, dockerId=image["id"], **review)
        if json.dumps(json.loads(line), sort_keys=True) != json.dumps(expected, sort_keys=True):
            raise ValueError(f"OS review mismatch for {service}")
        counts = review["counts"]
        lines.append(f"| {service} | {sum(counts.values())} | {counts.get('CRITICAL', 0)} "
                     f"| {counts.get('HIGH', 0)} | {review['fixedVersionAvailable']} | "
                     f"{', '.join(review['priorAdvisories']) or 'None'} |")
    lines.extend(["", f"Prior CVE matches cover {len(BASELINE)} high and two critical advisories at any severity."])
    return "\n".join(lines) + "\n"


def main(folder, service, image_id):
    image, = json.loads(subprocess.check_output(["docker", "image", "inspect", image_id],
                                                timeout=15))
    report = json.loads((folder / f"os-{service}.json").read_text())
    layers = image["RootFS"]["Layers"]
    review = inspect_report(report, layers, service)
    # Prove a report for a different filesystem would be refused.
    try:
        inspect_report(report, layers + ["unexpected"], service)
    except ValueError:
        pass
    else:
        raise ValueError("Mismatched layers accepted")
    print(json.dumps(dict(service=service, dockerId=image["Id"], **review), sort_keys=True))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--reference":
        print(IMAGES[sys.argv[2]])
    else:
        main(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
