"""Host eligibility checks without contacting any machine."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

inspect_host = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-host.py"))["inspect_host"]


class Host(unittest.TestCase):
    def run_check(self, endpoint="unix:///run/user/1000/docker.sock", owner=1000, uid=1000,
                  options='["name=rootless","name=seccomp,profile=builtin"]'):
        calls = []

        def client(*args):
            calls.append(args)
            if args[:2] == ("context", "show"):
                return "rootless"
            if args[:2] == ("context", "inspect"):
                return endpoint
            if args[-1] == "{{json .SecurityOptions}}":
                return options
            if "info" in args:
                return "linux x86_64 systemd 2"
            return "version"

        with patch.dict(inspect_host.__globals__, docker=client), patch.dict("os.environ", {}, clear=True), \
             patch("os.getuid", return_value=uid), patch("os.access", return_value=True), \
             patch("shutil.which", return_value="/bin/test"), patch.object(Path, "is_socket", return_value=True), \
             patch.object(Path, "stat") as stat:
            stat.return_value.st_uid = owner
            checks = inspect_host()
        return all(checks.values()), calls

    def test_supported(self):
        self.assertTrue(self.run_check()[0])

    def test_unsafe_context_never_queries_daemon(self):
        for args in ({"endpoint": "ssh://example.invalid"}, {"endpoint": "tcp://example.invalid"},
                     {"owner": 1001}, {"uid": 0}):
            allowed, calls = self.run_check(**args)
            self.assertFalse(allowed)
            self.assertTrue(all(call[0] == "context" for call in calls))

    def test_no_seccomp(self):
        self.assertFalse(self.run_check(options='["name=rootless"]')[0])


if __name__ == "__main__":
    unittest.main()
