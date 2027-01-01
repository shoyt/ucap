"""Check one downloaded rehearsal against a trusted checkout. No network access."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys


def require(valid, message):
    if not valid:
        raise ValueError(message)


def digest(path):
    require(path.is_file() and not path.is_symlink(), "Missing or linked input")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check(folder):
    root = Path(__file__).resolve().parents[1]
    subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey",
                    "rehearsal.pub", "-sigfile", "provenance.sig", "-in", "provenance.json"],
                   cwd=folder, check=True, timeout=10)

    def git(ref):
        return subprocess.check_output(["git", "rev-parse", ref], cwd=root, text=True).strip()

    def load(name):
        return json.loads((folder / name).read_text())

    def verify(mapping):
        for name, value in mapping.items():
            require(Path(name).name == name and digest(folder / name) == value,
                    "Artifact digest mismatch")

    provenance = load("provenance.json")
    require(provenance["revision"] == git("HEAD") and provenance["tree"] == git("HEAD^{tree}")
            and provenance["lockfile"] == digest(root / "package-lock.json"), "Checkout mismatch")
    require(set(provenance["materials"]) == {"verification.json", "sbom.json", "queue.json",
                                            "secret-scan.json", "vitest.json", "scanner.txt",
                                            "os-api.json", "os-evaluator.json", "os-db.json",
                                            "os-review.ndjson"}, "Missing material")
    verify(provenance["materials"])
    results = load("verification.json")
    require(results["revision"] == provenance["revision"], "Test revision mismatch")
    require({"ucap.json", "mcp.json", "metrics.json", "ai-drift.json"} <= set(results["sha256"]),
            "Missing test output")
    verify(results["sha256"])
    print("PASS rehearsal signature and", len(results["sha256"]), "indexed test results")
    print("Key bundled with the rehearsal. Independent signer identity unverified.")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
