"""Offline independent Ed25519 proof verification, using ephemeral test keys."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from uuid import uuid4
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from verify_results import check_queue_admission, verify_ci_signature


class Proof(unittest.TestCase):
    def test_queue_admission_record_refusals(self):
        nominal = {"scope": "synthetic", "capacity": 32, "overflowStatus": 429,
                   "before": [33, 33, 3, 34], "after": [33, 33, 3, 34],
                   "priorReplay": True, "receiptAbsent": True, "retryReplay": True, "cleaned": True}
        check_queue_admission(nominal)
        for changed in ({"capacity": 31}, {"overflowStatus": 500}, {"priorReplay": 1},
                        {"cleaned": False}, {"after": [34, 33, 3, 34]},
                        {"after": [False, 33, 3, 34]}, {"unexpected": True}):
            with self.assertRaises(ValueError):
                check_queue_admission(dict(nominal, **changed))
        with self.assertRaises(ValueError):
            check_queue_admission({k: v for k, v in nominal.items() if k != "receiptAbsent"})

    def test_public_signature_and_changed_scope(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            key = root / "private.pem"
            subprocess.run(["openssl", "genpkey", "-algorithm", "ED25519", "-out", str(key)], check=True)
            public = subprocess.check_output(["openssl", "pkey", "-in", str(key), "-pubout", "-outform", "DER"])[-32:].hex()
            scope = [str(uuid4()) for _ in range(3)]
            event = dict(eventId=str(uuid4()), version=1, issuedAt=123,
                         repositoryId="ucap.synthetic.git.good.v1", commit="a"*40, snapshotDigest="b"*64)
            message = json.dumps(["ucap.ci-event.v1", *scope, event["version"], event["eventId"],
                                  event["issuedAt"], event["repositoryId"], event["commit"], event["snapshotDigest"]],
                                 separators=(",", ":")).encode()
            (root / "message").write_bytes(message)
            signature = subprocess.check_output(["openssl", "pkeyutl", "-sign", "-rawin", "-inkey", str(key),
                                                "-in", str(root / "message")]).hex()
            event["signature"] = signature
            verify_ci_signature(scope, event, public)
            for changed in (dict(event, commit="c"*40), dict(event, signature="0"*128), dict(event, version=2)):
                with self.assertRaises(ValueError):
                    verify_ci_signature(scope, changed, public)
            with self.assertRaises(ValueError):
                verify_ci_signature([scope[0], str(uuid4()), scope[2]], event, public)


if __name__ == "__main__":
    unittest.main()
