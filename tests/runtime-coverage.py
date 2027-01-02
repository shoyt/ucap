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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_coverage import expected_scripts, normalize, ROOT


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


if __name__ == "__main__":
    unittest.main()
