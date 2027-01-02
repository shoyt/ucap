"""Exercise actual ephemeral signature and secondary evidence binding in isolation."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("verify_lifecycle", ROOT / "scripts/verify-lifecycle.py")
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class LifecycleProof(unittest.TestCase):
    def test_binding_and_tamper_refusal(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            key = folder / "private"
            def run(*args):
                return subprocess.run(args, check=True, timeout=10, capture_output=True)
            run("openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(key))
            run("openssl", "pkey", "-in", str(key), "-pubout", "-out", str(folder / "rehearsal.pub"))

            def sign(name, sig):
                run("openssl", "pkeyutl", "-sign", "-rawin", "-inkey", str(key),
                    "-in", str(folder / name), "-out", str(folder / sig))

            def write(name, value):
                (folder / name).write_text(json.dumps(value, sort_keys=True))

            def digest(name):
                return hashlib.sha256((folder / name).read_bytes()).hexdigest()

            def git(ref):
                return subprocess.check_output(["git", "rev-parse", ref], cwd=ROOT, text=True).strip()

            revision, tree = git("HEAD"), git("HEAD^{tree}")
            for name in (*verifier.RAW.values(), verifier.MATERIALS[0]):
                write(name, {"syntheticStructuralTest": name})
            # Only the union algorithm is mocked. Real coverage inventory
            # reconciliation has its own independent tests and actual replay.
            combined = {"qualifies": False, "scope": "python-unit-host-and-verification-lifecycle-source-only",
                        "metrics": {"lines": {"total": 2, "covered": 1}}}
            write(verifier.MATERIALS[1], combined)
            write("verification.json", {"revision": revision,
                                        "sha256": {name: digest(name) for name in verifier.RAW.values()}})
            write("provenance.json", {"scope": "Synthetic CI rehearsal only", "revision": revision,
                                      "tree": tree, "materials": {"verification.json": digest("verification.json")}})
            sign("provenance.json", "provenance.sig")
            manifest = {"scope": "Synthetic verification lifecycle coverage rehearsal only", "qualifies": False,
                        "revision": revision, "tree": tree, "replay": dict(verifier.REPLAY),
                        "primary": {name: digest(name) for name in verifier.PRIMARY},
                        "materials": {name: digest(name) for name in verifier.MATERIALS}}

            def signed_manifest():
                write("lifecycle-provenance.json", manifest)
                sign("lifecycle-provenance.json", "lifecycle-provenance.sig")

            signed_manifest()
            with patch.object(verifier, "combine", return_value=combined):
                self.assertEqual(verifier.check(folder), combined)
                for change in (
                    lambda value: value.update(qualifies=True),
                    lambda value: value.update(revision="incorrect"),
                    lambda value: value["replay"].update(primaryInputsUnchanged=1),
                    lambda value: value["replay"].update(imageInspectionsIdentical=False),
                    lambda value: value["replay"].update(vendorComparisonIdentical=0),
                    lambda value: value["materials"].update({verifier.MATERIALS[0]: "0"*64}),
                    lambda value: value["primary"].update({"provenance.sig": "0"*64}),
                ):
                    import copy
                    original = copy.deepcopy(manifest)
                    change(manifest)
                    signed_manifest()
                    with self.assertRaises(ValueError):
                        verifier.check(folder)
                    manifest.clear()
                    manifest.update(original)
                signed_manifest()
                for name in (verifier.MATERIALS[0], verifier.MATERIALS[1], verifier.RAW["unit"]):
                    target = folder / name
                    original = target.read_bytes()
                    target.write_bytes(original + b" ")
                    with self.assertRaises(ValueError):
                        verifier.check(folder)
                    target.write_bytes(original)
                sig = folder / "lifecycle-provenance.sig"
                original = sig.read_bytes()
                sig.write_bytes(bytes([original[0] ^ 1]) + original[1:])
                with self.assertRaises(subprocess.CalledProcessError):
                    verifier.check(folder)
                sig.write_bytes(original)
                self.assertEqual(verifier.check(folder), combined)


if __name__ == "__main__":
    unittest.main()
