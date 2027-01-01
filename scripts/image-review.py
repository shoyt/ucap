"""Compare the offline OS reports with immutable local image layers."""
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys


def inspect_report(report, layers):
    metadata = report["Metadata"]
    if not layers or metadata["DiffIDs"] != layers:
        raise ValueError("Image filesystem differs from the scanned layers")
    if report["Trivy"]["Version"] != "0.77.0" or metadata["OS"]["Family"] != "debian":
        raise ValueError("Unexpected scanner or OS")
    result, = report["Results"]
    if result["Class"] != "os-pkgs" or result["Type"] != "debian":
        raise ValueError("Missing Debian OS analysis")
    findings = result.get("Vulnerabilities", [])
    return {
        "os": metadata["OS"]["Name"],
        "imageConfig": metadata["ImageID"],
        "counts": dict(Counter(row["Severity"] for row in findings)),
        "fixedVersionAvailable": sum(bool(row.get("FixedVersion")) for row in findings),
        "critical": sorted({row["VulnerabilityID"] for row in findings
                            if row["Severity"] == "CRITICAL"}),
    }


def main(folder, service, image_id):
    image, = json.loads(subprocess.check_output(["docker", "image", "inspect", image_id],
                                                timeout=15))
    report = json.loads((folder / f"os-{service}.json").read_text())
    layers = image["RootFS"]["Layers"]
    review = inspect_report(report, layers)
    # Prove a report for a different filesystem would be refused.
    try:
        inspect_report(report, layers + ["unexpected"])
    except ValueError:
        pass
    else:
        raise ValueError("Mismatched layers accepted")
    print(json.dumps(dict(service=service, dockerId=image["Id"], **review), sort_keys=True))


if __name__ == "__main__":
    main(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
