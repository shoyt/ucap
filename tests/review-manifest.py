"""Test immutable review inventory without accessing another repository."""
import hashlib
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

manifest = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/review-manifest.py"))["manifest"]


class Review(unittest.TestCase):
    def test_exact_tree_only(self):
        with tempfile.TemporaryDirectory() as root:
            repo = Path(root)
            def git(*args):
                return subprocess.check_output(["git", "-C", root, *args], stderr=subprocess.DEVNULL).decode().strip()
            git("init")
            git("config", "user.name", "Synthetic")
            git("config", "user.email", "synthetic@example.invalid")
            (repo / "source.txt").write_bytes(b"committed source\n")
            (repo / "image.bin").write_bytes(b"\x00\xff")
            (repo / "link").symlink_to("/not-accessed")
            git("add", "source.txt", "image.bin", "link")
            git("commit", "-m", "fixture")
            sha = git("rev-parse", "HEAD")
            (repo / "source.txt").write_bytes(b"uncommitted change")
            (repo / "private-token.txt").write_text("not tracked")
            result = manifest(repo, sha)
            self.assertTrue(result["inventoryComplete"])
            self.assertFalse(result["reviewComplete"])
            entries = {e["path"]: e for e in result["entries"]}
            self.assertEqual(set(entries), {"source.txt", "image.bin", "link"})
            self.assertEqual(entries["source.txt"]["sha256"], hashlib.sha256(b"committed source\n").hexdigest())
            self.assertEqual(entries["image.bin"]["disposition"], "binary-inspection-required")
            self.assertEqual(entries["link"]["disposition"], "symlink-text-only")
            for ref in ("HEAD", sha[:8], "-" * 40):
                with self.assertRaises(ValueError):
                    manifest(repo, ref)
            with self.assertRaises(ValueError):
                manifest(repo, entries["source.txt"]["gitObject"])


if __name__ == "__main__":
    unittest.main()
