"""Test offline readiness checks with disposable keys and copies of real synthetic results."""
from datetime import timedelta
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
FOLDER = Path(sys.argv.pop(1))
verify = runpy.run_path(str(ROOT / "scripts/verify-provenance.py"))
from image_review import database_window, require_current
from readiness import check_load, check_self, check_restore
from verify_results import check_browser, compare_reports


class Readiness(unittest.TestCase):
    def test_replay(self):
        compare_reports(FOLDER, json.loads((ROOT / "contracts/fixtures.json").read_text()))
        check_browser(FOLDER)

    def test_current(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "scanner.txt").write_text("""  UpdatedAt: 2027-01-01 01:00:00 +0000 UTC
  NextUpdate: 2027-01-02 01:00:00 +0000 UTC
  DownloadedAt: 2027-01-01 02:00:00 +0000 UTC
""")
            _, due, downloaded = database_window(folder)
            require_current(folder, downloaded)
            for now in (downloaded - timedelta(seconds=1), due, due + timedelta(days=1)):
                self.assertRaises(ValueError, require_current, folder, now)

    def test_restore(self):
        catalog = json.loads((ROOT / "contracts/fixtures.json").read_text())
        expected = [json.loads((FOLDER / f"{name}.json").read_text())["evidence"]["evidenceId"] for name in catalog]
        for scenario in ("system", "access"):
            data = json.loads((FOLDER / f"restore-{scenario}.json").read_text())
            log = (FOLDER / f"{scenario}.txt").read_text()
            check_restore(data, scenario, log, expected)
            for key, value in (("verifiedObjects", 0), ("scope", "production"), ("publicEvidenceIds", ["unexpected"]),
                               ("incompleteRejected", ["database", "objects"]),
                               ("validationMs", data["verifiedReadsMs"]), ("snapshotMs", -1)):
                self.assertRaises(ValueError, check_restore, dict(data, **{key: value}), scenario, log, expected)
            self.assertRaises(ValueError, check_restore, data, scenario,
                              log.replace("PASS restored deployment", "missing"), expected)

    def test_workload(self):
        raw = (FOLDER / "throughput.json").read_text()
        original = json.loads(raw)

        def check(data):
            check_load(data, original["revision"], original["evaluator"])

        check(original)
        for key, value in (("revision", "other"), ("evaluator", "other"), ("pairP95Ms", -1),
                           ("completed", 119), ("batches", []), ("assessmentsPerSecond", 7)):
            self.assertRaises(ValueError, check, dict(original, **{key: value}))
        data = json.loads(raw)
        data["databaseSamples"][3]["pending"] = 1
        self.assertRaises(ValueError, check, data)
        data = json.loads(raw)
        data["services"]["api"]["pids.max"] = "max"
        self.assertRaises(ValueError, check, data)

    def test_self(self):
        raw = (FOLDER / "ucap.json").read_text()
        images = json.loads((FOLDER / "provenance.json").read_text())["images"]
        check_self(ROOT, json.loads(raw), images)
        for path in (("evidence", "manifest", "snapshotDigest"),
                     ("evidence", "result", "observations", 0, "detail"),
                     ("assessment", "report", "findings", 1, "state"),
                     ("assessment", "report", "gate")):
            data = json.loads(raw)
            target = data
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = "changed"
            self.assertRaises(ValueError, check_self, ROOT, data, images)

    def test_review(self):
        check = verify["check_review"]
        with tempfile.TemporaryDirectory() as temp:
            tmp = Path(temp)

            def openssl(*args):
                subprocess.run(["openssl", *args], cwd=tmp, check=True, timeout=10)

            for name in ("test", "other"):
                openssl("genpkey", "-algorithm", "Ed25519", "-out", name)
                openssl("pkey", "-in", name, "-pubout", "-out", name + ".pub")
            openssl("pkeyutl", "-sign", "-rawin", "-inkey", "test", "-out", "test.sig",
                    "-in", (FOLDER / "provenance.json").resolve())
            check(FOLDER, tmp / "test.pub", tmp / "test.sig")
            self.assertRaises(subprocess.CalledProcessError, check, FOLDER, tmp / "other.pub", tmp / "test.sig")
            self.assertRaises(ValueError, check, FOLDER, FOLDER / "rehearsal.pub", FOLDER / "provenance.sig")
            shutil.copyfile(FOLDER / "rehearsal.pub", tmp / "copy.pub")
            self.assertRaises(ValueError, check, FOLDER, tmp / "copy.pub", FOLDER / "provenance.sig")


if __name__ == "__main__":
    unittest.main()
