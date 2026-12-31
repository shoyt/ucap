"""Exercise the scoped timer and event decisions without a deployment."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import reassess

asset = uuid.uuid4()
pin = reassess.json.loads((reassess.ROOT / "contracts/fixtures.json").read_text())["ai-good"]
scope = dict(assetId=str(asset), snapshotDigest=pin, fixture="ai-good")


class Timer(unittest.TestCase):
    def test_windows_and_retries(self):
        keys = []

        def api(method, path, token, key=None):
            if method == "GET":
                return scope
            self.assertEqual(path, f"assets/{asset}/assessments")
            keys.append(key)
            return {"id": "accepted"}

        with patch.object(reassess, "api", api):
            for now in (0, 3599, 3600):
                reassess.trigger(asset, pin, 1, None, "test", now)
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[0], keys[2])

    def test_drift_does_not_start(self):
        with patch.object(reassess, "api", return_value=scope) as client:
            with self.assertRaises(SystemExit):
                reassess.trigger(asset, "0"*64, 1, None, "test", 0)
            client.assert_called_once_with("GET", f"assets/{asset}", "test")

    def test_cross_asset_event(self):
        with patch.object(reassess, "api", side_effect=[
                scope, dict(status="completed", assetId=str(uuid.uuid4()), report={})]) as client:
            with self.assertRaises(SystemExit):
                reassess.trigger(asset, pin, None, uuid.uuid4(), "test", 0)
            self.assertEqual(client.call_count, 2)


if __name__ == "__main__":
    unittest.main()
