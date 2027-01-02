"""Prove isolated child-process measurement before applying it to a hosted suite."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class ProcessCoverage(unittest.TestCase):
    def test_isolated_child_from_other_cwd_and_source_bounds(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            src = root / "scripts"
            src.mkdir()
            (src / "parent.py").write_text(
                "import subprocess, sys\n"
                "from pathlib import Path\n"
                "if sys.argv[1] == 'fixture':\n"
                "    subprocess.run([sys.executable, '-I', '-B', str(Path(__file__).with_name('child.py'))], check=True)\n"
                "else:\n"
                "    raise RuntimeError('unused')\n")
            (src / "child.py").write_text("value = 1\nassert value == 1\n")
            (src / "unused.py").write_text("raise RuntimeError('unused')\n")
            rc = root / "coverage.rc"
            rc.write_text("[run]\nbranch = True\nparallel = True\ncore = pytrace\nsource = " + str(src)
                          + "\n[report]\nexclude_lines =\npartial_branches =\n")
            env = {**os.environ, "COVERAGE_PROCESS_START": str(rc),
                   "COVERAGE_FILE": str(root / ".coverage"), "COVERAGE_RCFILE": str(rc),
                   "UCAP_PYTHON_COVERAGE_ROOT": str(root)}
            subprocess.run([sys.executable, "-I", "-B", str(src / "parent.py"), "fixture"],
                           cwd=root.parent, env=env, check=True)
            env.pop("COVERAGE_PROCESS_START")
            for command in (["combine"], ["json", "-o", "report.json"]):
                subprocess.run([sys.executable, "-I", "-B", "-m", "coverage", *command],
                               cwd=root, env=env, check=True, capture_output=True)
            report = json.loads((root / "report.json").read_text())
            self.assertEqual(set(report["files"]), {"scripts/parent.py", "scripts/child.py", "scripts/unused.py"})
            self.assertEqual(report["files"]["scripts/child.py"]["executed_lines"], [1, 2])
            self.assertEqual(report["files"]["scripts/parent.py"]["executed_lines"], [1, 2, 3, 4])
            self.assertIn([3, 4], report["files"]["scripts/parent.py"]["executed_branches"])
            self.assertIn([3, 6], report["files"]["scripts/parent.py"]["missing_branches"])
            self.assertEqual(report["files"]["scripts/unused.py"]["executed_lines"], [])


if __name__ == "__main__":
    unittest.main()
