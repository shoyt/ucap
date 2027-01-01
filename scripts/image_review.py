"""Compare the offline OS reports with immutable local image layers."""
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import sys


IMAGES = {
    "api": "ucap-local:1a",
    "db": "postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5",
    "evaluator": "ucap-evaluator:1a",
}


def image_record(service, image):
    config = image["Config"]
    # PostgreSQL relies on the Compose user override. Keep absent image metadata explicit.
    uid = config.get("User")
    if service != "db":
        required = {"api": "1000", "evaluator": "65532:65532"}
        if uid != required[service] or config.get("Volumes"):
            raise ValueError("Unexpected image user or volumes")
    return {"id": image["Id"], "layers": image["RootFS"]["Layers"],
            "user": uid, "architecture": image["Architecture"]}


def inspect_report(report, layers, service):
    family = "alpine" if service == "db" else "debian"
    metadata = report["Metadata"]
    if not layers or metadata["DiffIDs"] != layers:
        raise ValueError("Image filesystem differs from the scanned layers")
    if report["Trivy"]["Version"] != "0.77.0" or metadata["OS"]["Family"] != family:
        raise ValueError("Unexpected scanner or OS")
    result, = report["Results"]
    if result["Class"] != "os-pkgs" or result["Type"] != family:
        raise ValueError("Missing expected OS analysis")
    package = "libxml2" if service == "db" else "zlib1g"
    versions = [pkg["Version"] for pkg in result.get("Packages", []) if pkg["Name"] == package]
    if len(versions) != 1 or not versions[0]:
        raise ValueError(f"Missing or ambiguous {package} inventory")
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
        "reviewedPackage": {package: versions[0]},
        "priorAdvisories": sorted({row["VulnerabilityID"] for row in findings
                                   if row["VulnerabilityID"] in ("CVE-2023-45853", "CVE-2026-6653")}),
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
