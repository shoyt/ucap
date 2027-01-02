"""Regression for exact-build raw V8 extraction, including a real Node process."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import expected_scripts, normalize, normalize_children, child_materials, ROOT, CHILD_PRELOAD, CHILD_DRAIN


class RuntimeCoverage(unittest.TestCase):
    def test_first_party_only(self):
        expected = {"apps/api/dist/main.js": ("a"*64, 10)}
        fn = {"functionName": "", "isBlockCoverage": True,
              "ranges": [{"startOffset": 0, "endOffset": 10, "count": 1}]}
        script = {"url": "file:///opt/ucap/apps/api/dist/main.js", "functions": [fn]}
        foreign = {"url": "file:///opt/ucap/node_modules/example/index.js", "functions": [fn]}
        raw = {"result": [script, foreign], "source-map-cache": {"sensitive": "not retained"}}
        records = normalize(raw, expected)
        self.assertEqual(set(records), set(expected))
        self.assertEqual(records["apps/api/dist/main.js"]["functions"], [fn])
        with self.assertRaises(ValueError):
            normalize({"result": [script, script]}, expected)
        fn["ranges"][0]["endOffset"] = 11
        with self.assertRaises(ValueError):
            normalize(raw, expected)

    def test_real_node_snapshot(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            entry = root / "apps/api/dist/main.js"
            entry.parent.mkdir(parents=True)
            entry.write_text('export function branch(x) { return x ? "✔" : "✘"; }\n'
                             'branch(true); console.log("ready"); setInterval(()=>{},100);\n')
            # Exactly the coverage-only preload used by the Compose test profile.
            preload = 'data:text/javascript,import%20%7BtakeCoverage%7D%20from%22node%3Av8%22%3Bprocess.on(%22SIGUSR2%22%2CtakeCoverage)'
            env = dict(os.environ, NODE_V8_COVERAGE=str(root / "coverage"))
            with subprocess.Popen(["node", "--import=" + preload, str(entry)], env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
                try:
                    self.assertEqual(child.stdout.readline().strip(), "ready")
                    child.send_signal(signal.SIGUSR2)
                    for _ in range(30):
                        time.sleep(.1)
                        files = list((root / "coverage").glob("coverage-*.json"))
                        if files:
                            break
                    self.assertEqual(len(files), 1)
                    records = normalize(json.loads(files[0].read_text()), expected_scripts(root),
                                        root.as_uri() + "/")
                    ranges = [r for fn in records["apps/api/dist/main.js"]["functions"] for r in fn["ranges"]]
                    self.assertTrue(any(r["count"] == 0 for r in ranges), "Untaken branch must remain uncovered")
                    self.assertTrue(any(r["count"] > 0 for r in ranges), "Executed code must be recorded")
                finally:
                    child.terminate()
                    child.wait(timeout=5)


    def test_real_worker_child_capture_drain_and_bounds(self):
        child_materials(ROOT)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            out = root / "child-v8"
            entry = root / "apps/worker/dist/claim.js"
            helper = root / "packages/core/dist/probe.js"
            entry.parent.mkdir(parents=True)
            helper.parent.mkdir(parents=True)
            helper.write_text('export function branch(x) { return x ? "yes" : "no"; }\n')
            entry.write_text('import {branch} from "../../../packages/core/dist/probe.js";\n'
                             'console.log(branch(process.env.TEST_SECRET !== undefined));\n'
                             'if(process.argv[2] === "fail") process.exitCode=1;\n')
            ignored = entry.with_name("main.js")
            ignored.write_text('console.log("ignored");\n')

            def relocated(path):
                return (ROOT / path).read_text().replace('"/opt/ucap"', json.dumps(str(root))).replace(
                    '"/tmp/ucap-child-v8"', json.dumps(str(out)))

            preload = "--import=data:text/javascript," + quote(relocated(CHILD_PRELOAD), safe="")
            env = {**os.environ, "NODE_OPTIONS": preload, "TEST_SECRET": "fixture-value-not-retained"}
            for command, status in (([str(entry)], 0), ([str(entry)], 0), ([str(entry), "fail"], 1),
                                    ([str(ignored)], 0)):
                result = subprocess.run(["node", *command], env=env, timeout=10, capture_output=True)
                self.assertEqual(result.returncode, status)
                self.assertEqual(result.stderr, b"")
                self.assertEqual(result.stdout, b"ignored\n" if command[0] == str(ignored) else b"yes\n")
            self.assertEqual(len(list(out.glob("*.json"))), 3)

            def drain():
                return subprocess.run(["node", "--input-type=module", "-e", relocated(CHILD_DRAIN)],
                                      env=env, timeout=10, capture_output=True)

            batch = drain()
            self.assertEqual(batch.returncode, 0)
            self.assertNotIn(env["TEST_SECRET"].encode(), batch.stdout)
            expected = expected_scripts(root)
            data = normalize_children(batch.stdout, expected, root.as_uri() + "/")
            self.assertEqual(data["captureCount"], 3)
            self.assertEqual(sorted(len(group["captures"]) for group in data["groups"]), [1, 2])
            self.assertEqual({group["exitCode"] for group in data["groups"]}, {0, 1})
            for group in data["groups"]:
                self.assertEqual(set(group["scripts"]), {"apps/worker/dist/claim.js", "packages/core/dist/probe.js"})
                ranges = [r for fn in group["scripts"]["packages/core/dist/probe.js"]["functions"] for r in fn["ranges"]]
                self.assertTrue(any(r["count"] == 0 for r in ranges))
                self.assertTrue(any(r["count"] > 0 for r in ranges))
            self.assertEqual(drain().stdout, b"")
            with self.assertRaises(ValueError):
                normalize_children(batch.stdout + batch.stdout, expected, root.as_uri() + "/")
            row = json.loads(batch.stdout.splitlines()[0])
            row["result"][0]["url"] = root.as_uri() + "/node_modules/foreign.js"
            with self.assertRaises(ValueError):
                normalize_children(json.dumps(row).encode(), expected, root.as_uri() + "/")
            (out / "unexpected.json").write_text("{}")
            result = drain()
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
