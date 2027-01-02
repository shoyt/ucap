"""Verify secondary synthetic coverage evidence bound to an unchanged primary rehearsal."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from python_coverage_inventory import combine

ROOT = Path(__file__).resolve().parents[1]
PRIMARY = ("provenance.json", "provenance.sig", "verification.json", "rehearsal.pub")
RAW = {"unit": "python-coverage-raw.json", "system": "python-host-coverage-system-raw.json",
       "access": "python-host-coverage-access-raw.json"}
MATERIALS = ("python-verification-lifecycle-raw.json", "python-coverage-lifecycle-union.json")
REPLAY = {"primaryInputsUnchanged": True, "verificationIndexIdentical": True,
          "primarySignatureVerified": True, "oneCVerified": True,
          "imageInspectionsIdentical": True, "vendorComparisonIdentical": True}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    require(path.is_file() and not path.is_symlink(), "Missing or linked lifecycle input")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check(folder):
    folder = folder.resolve()

    def load(name):
        return json.loads((folder / name).read_text())

    def git(ref):
        return subprocess.check_output(["git", "rev-parse", ref], cwd=ROOT, text=True).strip()

    def signature(manifest, sig):
        # Both signatures use the bundled disposable rehearsal key. The key
        # is not an independent signer identity or a release credential.
        for name in (manifest, sig, "rehearsal.pub"):
            digest(folder / name)
        subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin",
                        "-inkey", "rehearsal.pub", "-sigfile", sig, "-in", manifest],
                       cwd=folder, check=True, timeout=10, capture_output=True)

    signature("provenance.json", "provenance.sig")
    signature("lifecycle-provenance.json", "lifecycle-provenance.sig")
    provenance = load("provenance.json")
    manifest = load("lifecycle-provenance.json")
    require(set(manifest) == {"scope", "qualifies", "revision", "tree", "primary", "materials", "replay"}
            and manifest["scope"] == "Synthetic verification lifecycle coverage rehearsal only"
            and manifest["qualifies"] is False and provenance["scope"] == "Synthetic CI rehearsal only"
            and manifest["revision"] == provenance["revision"] == git("HEAD")
            and manifest["tree"] == provenance["tree"] == git("HEAD^{tree}"),
            "Lifecycle revision or scope mismatch")
    require(manifest["replay"] == REPLAY and all(value is True for value in manifest["replay"].values()),
            "Incomplete verification replay")
    require(manifest["primary"] == {name: digest(folder / name) for name in PRIMARY}
            and manifest["materials"] == {name: digest(folder / name) for name in MATERIALS},
            "Lifecycle input digest mismatch")
    require(provenance["materials"]["verification.json"] == digest(folder / "verification.json"),
            "Primary result index not bound")
    primary = load("verification.json")
    require(primary["revision"] == manifest["revision"]
            and all(primary["sha256"][name] == digest(folder / name) for name in RAW.values()),
            "Primary Python evidence mismatch")
    reports = {suite: load(name) for suite, name in RAW.items()}
    reports["lifecycle"] = load(MATERIALS[0])
    combined = combine(ROOT, reports)
    stored = load(MATERIALS[1])
    require(stored == combined and stored["qualifies"] is False
            and stored["scope"] == "python-unit-host-and-verification-lifecycle-source-only",
            "Lifecycle coverage union mismatch")
    return combined


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2, "Expected one lifecycle folder")
        result = check(Path(sys.argv[1]))
        print("Python verification lifecycle union (not qualification):",
              json.dumps(result["metrics"], sort_keys=True))
        priorities = {}
        for metric in ("lines", "branches"):
            gaps = [{"path": path, "missing": entry[metric]["total"] - entry[metric]["covered"],
                     "total": entry[metric]["total"]} for path, entry in result["files"].items()]
            priorities[metric] = sorted((row for row in gaps if row["missing"]),
                                        key=lambda row: (-row["missing"], row["path"]))[:12]
        print("Lifecycle coverage priorities (not qualification):", json.dumps(priorities, sort_keys=True))
        print("PASS second rehearsal signature, unchanged primary proof and exact Python source/arc union")
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Verification lifecycle proof refused")
