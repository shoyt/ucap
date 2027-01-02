"""Independent recovery verifier cardinality and exact-identity regression."""
import sys
from pathlib import Path
import unittest
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from readiness import check_restore


class RecoveryInventory(unittest.TestCase):
    def test_catalog_cardinality_and_identity(self):
        for count in (8, 9, 10):
            with self.subTest(count=count):
                expected = sorted(str(uuid4()) for _ in range(count))
                data = dict(scenario="system", scope="synthetic same-host recovery",
                            verifiedObjects=count, retained=0, publicEvidenceIds=expected,
                            incompleteRejected=["database", "objects", "keys"],
                            snapshotMs=10, validationMs=20, verifiedReadsMs=30, rotationCompleteMs=40)
                log = "\n".join([
                    "PASS incomplete database, object and key archives rejected before restore",
                    "PASS encrypted snapshots and separate key recovery credentials",
                    f"PASS restored history, approvals, governance and {count} public evidence responses",
                    "PASS restored deployment rejected the source session and accepted fresh login",
                    f"PASS independent restored rotation completed for {count} objects with 0 retained",
                    "PASS source API restarted on a verified loopback binding",
                ])
                check_restore(data, "system", log, expected)
                for altered in (
                    dict(data, publicEvidenceIds=[*expected[:-1], str(uuid4())]),
                    dict(data, publicEvidenceIds=expected[:-1], verifiedObjects=count-1),
                    dict(data, publicEvidenceIds=[*expected, expected[-1]], verifiedObjects=count+1),
                ):
                    with self.assertRaises(ValueError):
                        check_restore(altered, "system", log, expected)


if __name__ == "__main__":
    unittest.main()
