"""Reject incomplete or type-confused authentication race evidence."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_identity_race, check_review_queue_race


class IdentityRaceProof(unittest.TestCase):
    def test_review_queue_fence(self):
        # Synthetic structural input only, independent of real database execution.
        report = {"scope": "disposable-review-queue-session-fence", "qualifies": False,
                  "before": 2, "after": 0, "sibling": 2, "revokedAuthenticationDenied": True,
                  "stalePrincipalDenied": True}
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            path = folder / "review-queue-race.json"
            path.write_text(json.dumps(report))
            check_review_queue_race(folder)
            for change in (
                {"after": 1}, {"after": False}, {"before": 0}, {"sibling": 0},
                {"stalePrincipalDenied": 1}, {"revokedAuthenticationDenied": False},
                {"qualifies": 0}, {"credential": "prohibited"},
            ):
                path.write_text(json.dumps({**report, **change}))
                with self.assertRaises(ValueError):
                    check_review_queue_race(folder)

    def test_exact_closed_result(self):
        # Synthetic verifier input only; actual runtime evidence is independent.
        report = {
            "scope": "disposable-authentication-race", "qualifies": False, "intercepted": 1,
            "afterRace": {"sessions": 1, "active": 0, "failures": 1, "admissions": 2},
            "whileDisabled": {"sessions": 1, "active": 0, "failures": 2, "admissions": 3},
            "afterReenable": {"sessions": 2, "active": 1, "failures": 2, "admissions": 4},
            "afterRevoke": {"sessions": 2, "active": 0, "failures": 2, "admissions": 4},
            "initialSessionRevoked": True, "oldSessionNotRestored": True,
            "noGrantDenied": True, "freshSessionRevoked": True,
        }
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            path = folder / "identity-race.json"
            path.write_text(json.dumps(report))
            check_identity_race(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value.update(intercepted=True),
                lambda value: value.update(initialSessionRevoked=1),
                lambda value: value["afterRace"].update(sessions=2),
                lambda value: value["afterRace"].update(active=False),
                lambda value: value["afterRace"].update(failures=0),
                lambda value: value["afterReenable"].update(admissions=5),
                lambda value: value["afterRevoke"].update(active=1),
                lambda value: value.pop("noGrantDenied"),
                lambda value: value.update(credential="prohibited"),
            ):
                modified = copy.deepcopy(report)
                change(modified)
                path.write_text(json.dumps(modified))
                with self.assertRaises(ValueError):
                    check_identity_race(folder)


if __name__ == "__main__":
    unittest.main()
