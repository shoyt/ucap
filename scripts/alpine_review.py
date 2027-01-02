"""Compare package revisions with Alpine main security fixes, including non-CVE entries."""
import json
from pathlib import Path
import re
import subprocess
import sys

SERVICES = ("api", "db", "evaluator")


def comparisons(folder):
    feed = json.loads((folder / "alpine-main.json").read_text())
    if feed["distroversion"] != "v3.25" or feed["reponame"] != "main":
        raise ValueError("Unexpected Alpine feed")
    packages = feed["packages"]
    fixes = {item["pkg"]["name"]: item["pkg"]["secfixes"] for item in packages}
    if len(fixes) != len(packages):
        raise ValueError("Ambiguous Alpine feed source package")
    if not fixes.get("musl", {}).get("1.2.6-r9") or not fixes.get("busybox", {}).get("1.38.0-r13"):
        raise ValueError("Incomplete Alpine feed")
    rows = set()
    for service in SERVICES:
        report = json.loads((folder / f"os-{service}.json").read_text())
        if not report["Metadata"]["OS"]["Name"].startswith("3.25."):
            raise ValueError("Alpine feed does not cover this OS release")
        result, = report["Results"]
        for pkg in result["Packages"]:
            source = pkg.get("SrcName") or pkg["Name"]
            installed = pkg.get("SrcVersion") or pkg["Version"]
            for fixed in fixes.get(source, {}):
                if fixed in ("", "0"):
                    continue
                if any(not re.fullmatch(r"[0-9][a-zA-Z0-9._+-]{0,100}", v)
                       for v in (fixed, installed)):
                    raise ValueError("Invalid Alpine revision")
                rows.add((service, source, installed, fixed))
    if {row[0] for row in rows} != set(SERVICES):
        raise ValueError("Missing service comparisons")
    return sorted(rows)


def compare(folder, image):
    rows = comparisons(folder)
    # Only version strings enter the isolated process. Never run the application.
    payload = "".join(f"{installed} {fixed}\n" for _, _, installed, fixed in rows)
    command = ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none",
               "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
               "--user", "65532:65532", "--pids-limit", "16", "--memory", "64m", "--cpus", "0.5",
               "--entrypoint", "/bin/sh", image, "-ec",
               'while read -r a b; do apk version -t "$a" "$b"; done']
    output = subprocess.run(command, input=payload, text=True, capture_output=True,
                            timeout=60, check=True).stdout.splitlines()
    results = [[*row, value] for row, value in zip(rows, output, strict=True)]
    (folder / "alpine-comparisons.json").write_text(json.dumps(results) + "\n")


def vendor_summary(folder):
    results = json.loads((folder / "alpine-comparisons.json").read_text())
    for expected, row in zip(comparisons(folder), results, strict=True):
        if row[:-1] != list(expected) or row[-1] not in ("<", "=", ">"):
            raise ValueError("Alpine comparison inventory mismatch")
    remaining = sum(row[-1] == "<" for row in results)
    return f"Alpine 3.25 main security feed: {remaining} below the listed fix in {len(results)} comparisons."


if __name__ == "__main__":
    compare(Path(sys.argv[1]), sys.argv[2])
