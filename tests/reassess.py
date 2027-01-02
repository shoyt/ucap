"""Exercise the scoped timer and event decisions without a deployment."""
from pathlib import Path
import sys
import tempfile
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

class Persistent(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "schedule"
        self.principal = dict(userId=str(uuid.uuid4()), organizationId=str(uuid.uuid4()))
        self.jobs = {}
        self.keys = []
        self.failure = None
        self.scope = scope
        self.mock = patch.object(reassess, "api", self.api)
        self.mock.start()
        self.addCleanup(self.mock.stop)

    def api(self, method, path, token, key=None):
        if path == "session":
            return self.principal
        if method == "GET":
            return self.scope
        self.assertEqual(path, f"assets/{asset}/assessments")
        self.keys.append(key)
        if self.failure == "queue":
            raise SystemExit("HTTP 429 QUEUE_FULL")
        job = self.jobs.setdefault(key, str(uuid.uuid4()))
        if self.failure == "lost":
            raise OSError("response lost")
        return {"id": job}

    def tick(self, now):
        return reassess.persistent(asset, pin, 1, "test", now, self.path)

    def cursor(self):
        return reassess.json.loads((self.path / "schedule.json").read_text())

    def test_restart_coalesces_missed_windows(self):
        first = self.tick(3600)
        self.assertEqual(first["trigger"], "interval/1/1")
        self.assertEqual(self.tick(7199)["action"], "waiting")
        self.assertEqual(self.tick(0)["action"], "waiting")
        next_run = self.tick(5 * 3600)
        self.assertEqual(next_run["trigger"], "interval/1/5")
        self.assertEqual(next_run["missedWindows"], 3)
        self.assertEqual(len(self.jobs), 2)
        self.assertNotIn("test", (self.path / "schedule.json").read_text())
        self.assertEqual(self.cursor()["pendingWindow"], None)

    def test_lost_response_is_same_key_after_later_window(self):
        self.failure = "lost"
        with self.assertRaises(OSError):
            self.tick(3600)
        self.assertEqual(self.cursor()["pendingWindow"], 1)
        self.failure = None
        result = self.tick(4 * 3600)
        self.assertEqual(result["trigger"], "interval/1/1")
        self.assertEqual(self.keys[0], self.keys[1])
        self.assertEqual(len(self.jobs), 1)
        self.assertEqual(self.tick(4 * 3600)["missedWindows"], 2)
        self.assertEqual(len(self.jobs), 2)

    def test_queue_backpressure_and_revoked_scope(self):
        self.failure = "queue"
        with self.assertRaises(SystemExit):
            self.tick(0)
        saved = self.cursor()
        self.scope = {**scope, "snapshotDigest": "0" * 64}
        with self.assertRaises(SystemExit):
            self.tick(3600)
        self.assertEqual(self.cursor(), saved)
        self.scope = scope
        self.failure = None
        self.tick(3600)
        self.assertEqual(self.keys[0], self.keys[1])

    def test_other_actor_cannot_reuse_cursor(self):
        self.tick(0)
        saved = self.cursor()
        self.principal["userId"] = str(uuid.uuid4())
        with self.assertRaises(ValueError):
            self.tick(3600)
        self.assertEqual(self.cursor(), saved)
        self.assertEqual(len(self.jobs), 1)

    def test_invalid_or_insecure_state_fails_closed(self):
        self.tick(0)
        target = self.path / "schedule.json"
        for raw in ("null", "{}", '{"schema":1,"schema":1}', "x" * 4097):
            target.write_text(raw)
            with self.assertRaises(ValueError):
                self.tick(3600)
        target.chmod(0o644)
        with self.assertRaises(ValueError):
            self.tick(3600)
        target.unlink()
        target.symlink_to(self.path / ".lock")
        with self.assertRaises(OSError):
            self.tick(3600)
        self.assertEqual(len(self.jobs), 1)

    def test_lock_and_directory_permissions(self):
        with reassess.Cursor(self.path):
            with self.assertRaises(BlockingIOError):
                self.tick(0)
        self.path.chmod(0o755)
        with self.assertRaises(ValueError):
            self.tick(0)
        self.assertEqual(len(self.jobs), 0)


if __name__ == "__main__":
    unittest.main()
