"""Development probes for the bounded evaluator collector (not sandbox evidence)."""
import base64
import gzip
import hashlib
import copy
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from evaluator_coverage import capture, decode_capture, FRAME, inventory, MAX_RAW, PRELOAD, observation_digest
from verify_results import check_evaluator_coverage


def frame(raw):
    return FRAME + base64.b64encode(gzip.compress(raw)) + b"\n"


class EvaluatorCoverage(unittest.TestCase):
    def test_process_and_malformed_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            for name in ("config.mjs", "static.mjs"):
                shutil.copyfile(ROOT / "evaluator" / name, base / name)
            # The actual sandbox-only entrypoint cannot run on this local host.
            (base / "evaluate.mjs").write_text(
                'import { inspectConfig } from "./config.mjs";\n'
                'import { inspectStatic } from "./static.mjs";\n'
                'inspectConfig(() => null); inspectStatic(() => null);\n'
                'process.stdout.write("normal-output");\n'
            )
            trusted = (ROOT / PRELOAD).read_text().replace('"/app"', json.dumps(directory))
            stdout, stderr = capture(["node", "--import=data:text/javascript," + quote(trusted, safe=""),
                                      str(base / "evaluate.mjs")], os.environ)
            self.assertEqual(stdout, b"normal-output")
            self.assertLessEqual(len(stderr), 8192)
            expected = inventory(base)
            prefix = base.as_uri() + "/"
            records = decode_capture(stderr, expected, prefix)
            self.assertEqual(set(records), {f"evaluator/{name}" for name in expected})
            self.assertTrue(any(r["count"] == 0 for s in records.values() for f in s["functions"] for r in f["ranges"]))
            raw = json.loads(gzip.decompress(base64.b64decode(stderr[len(FRAME):-1])))
            for bad in (stderr + b"extra\n", FRAME + b"%%%\n", frame(b" " * (MAX_RAW + 1)),
                        FRAME + base64.b64encode(gzip.compress(b"{}")[:-1]) + b"\n",
                        FRAME + base64.b64encode(gzip.compress(b"{}") + gzip.compress(b"{}")) + b"\n"):
                with self.assertRaises((ValueError, OSError)):
                    decode_capture(bad, expected, prefix)
            wrong = json.loads(json.dumps(raw))
            wrong["sources"]["evaluate.mjs"]["sha256"] = "0" * 64
            with self.assertRaises(ValueError):
                decode_capture(frame(json.dumps(wrong).encode()), expected, prefix)
            wrong = json.loads(json.dumps(raw))
            wrong["result"][0]["functions"][0]["ranges"][0]["endOffset"] = 2**40
            with self.assertRaises(ValueError):
                decode_capture(frame(json.dumps(wrong).encode()), expected, prefix)
            wrong = json.loads(json.dumps(raw))
            wrong["result"][0]["url"] = "file:///foreign/sensitive.mjs"
            with self.assertRaises(ValueError):
                decode_capture(frame(json.dumps(wrong).encode()), expected, prefix)
        for code in ('process.stdout.write("x".repeat(65537))',
                     'process.stderr.write("x".repeat(8193))', 'process.exit(7)'):
            with self.assertRaises(ValueError):
                capture(["node", "-e", code], os.environ)


    def test_independent_report_verifier(self):
        previous = Path.cwd()
        os.chdir(ROOT)
        try:
            with tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                catalog = {"test": "sha256:" + "1" * 64}
                image = "sha256:" + "2" * 64
                value = {"version": 1, "observations": []}
                sources = {f"evaluator/{name}": data["sha256"]
                           for name, data in inventory(ROOT / "evaluator").items()}
                scripts = {path: {"sha256": digest, "functions": [
                    {"functionName": "", "isBlockCoverage": True,
                     "ranges": [{"startOffset": 0, "endOffset": 1, "count": 1}]}]}
                           for path, digest in sources.items()}
                (folder / "coverage-vitest-inventory.json").write_text(json.dumps(
                    {"files": {path: {"sha256": digest} for path, digest in sources.items()}}))
                (folder / "isolation.ndjson").write_text(json.dumps(
                    {"fixture": "test", "snapshotDigest": catalog["test"], "image": image, **value}) + "\n")
                report = {"scope": "disposable-exact-sandbox-evaluator-raw-v8", "qualifies": False,
                          "image": image, "sourceInventory": sources,
                          "preloadSha256": hashlib.sha256((ROOT / PRELOAD).read_bytes()).hexdigest(),
                          "fixtures": {"test": {"snapshotDigest": catalog["test"],
                                                "observationSha256": observation_digest(value), "scripts": scripts}}}
                file = folder / "evaluator-coverage.json"
                file.write_text(json.dumps(report))
                check_evaluator_coverage(folder, catalog)
                for mutate in (
                    lambda r: r.update(qualifies=True),
                    lambda r: r.update(image="sha256:" + "3" * 64),
                    lambda r: r.update(preloadSha256="0" * 64),
                    lambda r: r["fixtures"]["test"].update(observationSha256="0" * 64),
                    lambda r: r["fixtures"]["test"]["scripts"].pop("evaluator/static.mjs"),
                    lambda r: r["fixtures"]["test"]["scripts"]["evaluator/evaluate.mjs"]["functions"][0]["ranges"][0].update(count=0),
                    lambda r: r["fixtures"]["test"]["scripts"]["evaluator/evaluate.mjs"]["functions"][0]["ranges"][0].update(endOffset=2**40),
                ):
                    bad = copy.deepcopy(report)
                    mutate(bad)
                    file.write_text(json.dumps(bad))
                    with self.assertRaises(ValueError):
                        check_evaluator_coverage(folder, catalog)
        finally:
            os.chdir(previous)


if __name__ == "__main__":
    unittest.main()
