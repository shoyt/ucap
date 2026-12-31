"""Mutation checks using copies of the recorded synthetic proof. Never run the target."""
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
PROOF = ROOT / "docs/assurance/1c/proof"
check = runpy.run_path(str(ROOT / "scripts/verify-1c.py"))["check"]


class Binding(unittest.TestCase):
    def test_recorded_proof(self):
        check(PROOF)

    def test_rejections(self):
        for name, path, value in (
            ("mcp", ("rows", 4, "status"), 200),
            ("mcp", ("rows", 5, "status"), 200),
            ("mcp", ("targetSha256",), "0" * 64),
            ("ai-advice", ("tools",), ["reset"]),
            ("ai-advice", ("recommendations", 0, "decision"), "suggested"),
            ("ai-drift", ("expired", "gate"), "pass"),
            ("ai-drift", ("original", "assessment"), "wrong"),
            ("ai-bad", ("assessment", "report", "findings", 1, "state"), "verified"),
            ("ai-good", ("evidence", "result", "observations", 0, "outcome"), "failed"),
        ):
            with self.subTest(name=name, field=path), TemporaryDirectory() as work:
                folder = Path(work)
                for source in PROOF.glob("*.json"):
                    (folder / source.name).write_bytes(source.read_bytes())
                target = folder / (name + ".json")
                data = json.loads(target.read_text())
                item = data
                for key in path[:-1]:
                    item = item[key]
                item[path[-1]] = value
                target.write_text(json.dumps(data))
                with self.assertRaises(ValueError):
                    check(folder)


if __name__ == "__main__":
    unittest.main()
