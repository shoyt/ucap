"""Real Bash trace tests for source-only retention and exit behavior."""
import copy
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from shell_coverage import capture, inventory, ROOT
sys.path.insert(0, str(ROOT / "scripts"))
from verify_results import check_shell_coverage


class ShellTrace(unittest.TestCase):
    def test_nested_scripts_function_branch_and_status(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            (root / "scripts/main.sh").write_text(
                "set -euo pipefail\n"
                "use_secret() {\n"
                "  : \"$FIXTURE_SECRET\"\n"
                "}\n"
                "use_secret\n"
                "if false; then\n"
                "  : never-executed\n"
                "fi\n"
                "bash scripts/child.sh\n"
                "exit 7\n")
            (root / "scripts/child.sh").write_text("set -euo pipefail\n: child\n")
            (root / "scripts/unused.sh").write_text(": unused\n")
            env = {**os.environ, "FIXTURE_SECRET": "fixture-secret-not-retained"}
            status, result = capture(root, ["scripts/main.sh"], env)
            self.assertEqual(status, 7)
            main = result["files"]["scripts/main.sh"]["executedLines"]
            self.assertIn(3, main)
            self.assertIn(5, main)
            self.assertIn(9, main)
            self.assertNotIn(7, main)
            self.assertIn(2, result["files"]["scripts/child.sh"]["executedLines"])
            self.assertGreater(result["files"]["scripts/main.sh"]["terminalEvents"], 0)
            self.assertGreater(result["files"]["scripts/child.sh"]["terminalEvents"], 0)
            self.assertTrue(all(line <= 10 for line in main))
            self.assertEqual(result["files"]["scripts/unused.sh"]["executedLines"], [])
            self.assertNotIn(env["FIXTURE_SECRET"], json.dumps(result))
            self.assertNotIn("never-executed", json.dumps(result))

    def test_reject_tampered_shell_proof(self):
        expected = inventory(ROOT)
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            reports = {}
            for suite, required in (
                ("system", {"scripts/start.sh", "scripts/assess.sh", "scripts/runner.sh"}),
                ("access", {"scripts/diagnose.sh"}),
            ):
                reports[suite] = {"scope": "disposable-host-shell-executed-lines", "qualifies": False,
                                  "suite": suite, "traceEvents": len(required),
                                  "files": {path: {**data, "executedLines": [1] if path in required else [], "terminalEvents": 0}
                                            for path, data in expected.items()}}

            def write(suite, value):
                (folder / f"shell-coverage-{suite}.json").write_text(json.dumps(value))

            for suite, report in reports.items():
                write(suite, report)
            check_shell_coverage(folder)
            for change in (
                lambda value: value.update(qualifies=True),
                lambda value: value["files"].pop("scripts/start.sh"),
                lambda value: value["files"]["scripts/start.sh"].update(sha256="0"*64),
                lambda value: value["files"]["scripts/start.sh"].update(executedLines=[0]),
                lambda value: value["files"]["scripts/start.sh"].update(executedLines=[]),
            ):
                changed = copy.deepcopy(reports["system"])
                change(changed)
                write("system", changed)
                with self.assertRaises(ValueError):
                    check_shell_coverage(folder)
            write("system", reports["system"])
            check_shell_coverage(folder)


if __name__ == "__main__":
    unittest.main()
