"""Check one downloaded rehearsal against a trusted checkout. No network access."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from alpine_review import vendor_summary
from image_review import release_summary
from verify_results import required_outputs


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
                                            "alpine-main.json", "alpine-comparisons.json", "os-api.json", "os-evaluator.json", "os-db.json",
                                            "os-review.ndjson", "release-review.md"}, "Missing material")
    verify(provenance["materials"])
    results = load("verification.json")
    require(results["revision"] == provenance["revision"], "Test revision mismatch")
    catalog = json.loads((root / "contracts/fixtures.json").read_text())
    require(set(required_outputs(catalog)) == set(results["sha256"]), "Unexpected test inventory")
    verify(results["sha256"])
    summary = release_summary(folder, provenance["images"]) + vendor_summary(folder) + "\n"
    require((folder / "release-review.md").read_bytes() == summary.encode(), "Release review mismatch")
    print(summary)
    print("PASS rehearsal signature and", len(results["sha256"]), "indexed test results")
    print("Key bundled with the rehearsal. Independent signer identity unverified.")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
