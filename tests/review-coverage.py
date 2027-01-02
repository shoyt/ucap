"""Synthetic Git records exercise structural coverage, not a real independent review."""
import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
manifest = runpy.run_path(str(ROOT / "scripts/review-manifest.py"))["manifest"]
tool = runpy.run_path(str(ROOT / "scripts/verify-review-coverage.py"))


def encode(value):
    return json.dumps(value, sort_keys=True).encode()


class ReviewCoverage(unittest.TestCase):
    def reference(self, repo, external=False):
        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.DEVNULL).decode().strip()
        git("init")
        git("config", "user.name", "Synthetic")
        git("config", "user.email", "synthetic@example.invalid")
        (repo / "source.txt").write_text("committed source")
        (repo / "image.bin").write_bytes(b"\x00\xff")
        (repo / "link").symlink_to("/not-accessed")
        git("add", "source.txt", "image.bin", "link")
        git("commit", "-m", "synthetic review")
        if external:
            git("update-index", "--add", "--cacheinfo", f"160000,{git('rev-parse', 'HEAD')},external")
            git("commit", "-m", "synthetic external object")
        inventory = manifest(repo, git("rev-parse", "HEAD"))
        data = encode(inventory)
        review = {"schema": 1, "commit": inventory["commit"], "manifestSha256": hashlib.sha256(data).hexdigest(),
                  "entries": [{"path": entry["path"], "gitObject": entry["gitObject"], "sha256": entry.get("sha256"),
                               "status": tool["REVIEWED"].get(entry["disposition"], "unreviewed"),
                               "reason": "external-object" if entry["disposition"] == "unreviewed-external-object" else None}
                              for entry in inventory["entries"]]}
        return data, review

    def test_exact_coverage_and_negative_records(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            data, review = self.reference(repo)
            (repo / "untracked-token").write_text("not included")
            (repo / "source.txt").write_text("changed worktree")
            summary = tool["verify"](repo, data, encode(review))
            self.assertTrue(summary["declaredComplete"])
            self.assertFalse(summary["qualifies"])
            self.assertFalse(summary["independentReviewVerified"])
            self.assertEqual(summary["declaredReviewed"], 3)
            manifest_path, record_path = repo / "manifest.json", repo / "review.json"
            manifest_path.write_bytes(data)
            record_path.write_bytes(encode(review))
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(tool["main"]([str(manifest_path), str(record_path), "--repo", str(repo)]), 0)
            self.assertTrue(json.loads(out.getvalue())["declaredComplete"])
            partial = copy.deepcopy(review)
            partial["entries"][0].update(status="unreviewed", reason="not-examined")
            summary = tool["verify"](repo, data, encode(partial))
            self.assertFalse(summary["declaredComplete"])
            self.assertEqual(summary["unreviewed"], 1)
            for change in (
                lambda value: value.update(schema=True),
                lambda value: value.update(commit="0"*40),
                lambda value: value.update(manifestSha256="0"*64),
                lambda value: value["entries"].pop(),
                lambda value: value["entries"].__setitem__(1, value["entries"][0]),
                lambda value: value["entries"][0].update(path="../outside"),
                lambda value: value["entries"][0].update(gitObject="0"*40),
                lambda value: value["entries"][0].update(sha256="0"*64),
                lambda value: value["entries"][0].update(status="reviewed-text"),
                lambda value: value["entries"][0].update(reason="arbitrary text"),
                lambda value: value["entries"][0].update(status="unreviewed", reason=None),
                lambda value: value["entries"][0].update(secret="forbidden field"),
            ):
                changed = copy.deepcopy(review)
                change(changed)
                with self.assertRaises(ValueError):
                    tool["verify"](repo, data, encode(changed))
            false_inventory = json.loads(data)
            false_inventory["entries"].pop()
            forged = encode(false_inventory)
            changed = {**review, "manifestSha256": hashlib.sha256(forged).hexdigest()}
            with self.assertRaises(ValueError):
                tool["verify"](repo, forged, encode(changed))
            for invalid in (b"", b'{"x":1,"x":2}', b'{"x":NaN}', b"\xff"):
                with self.assertRaises(ValueError):
                    tool["parse"](invalid)

    def test_external_object_and_cli_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            data, review = self.reference(repo, external=True)
            summary = tool["verify"](repo, data, encode(review))
            self.assertFalse(summary["declaredComplete"])
            self.assertEqual(summary["unreviewed"], 1)
            altered = copy.deepcopy(review)
            external = next(record for record in altered["entries"] if record["path"] == "external")
            external.update(status="reviewed-text", reason=None)
            with self.assertRaises(ValueError):
                tool["verify"](repo, data, encode(altered))
            m, r = repo / "manifest.json", repo / "review.json"
            m.write_bytes(data)
            r.write_bytes(encode(review))
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(tool["main"]([str(m), str(r), "--repo", str(repo)]), 3)
            self.assertFalse(json.loads(out.getvalue())["declaredComplete"])
            r.unlink()
            r.symlink_to(m)
            with contextlib.redirect_stderr(io.StringIO()) as error:
                self.assertEqual(tool["main"]([str(m), str(r), "--repo", str(repo)]), 2)
            self.assertNotIn(str(m), error.getvalue())
            r.unlink()
            r.write_bytes(b"")
            with self.assertRaises(ValueError):
                tool["read_input"](r)
            fifo = repo / "special"
            os.mkfifo(fifo)
            with self.assertRaises(ValueError):
                tool["read_input"](fifo)
            with self.assertRaises(ValueError):
                tool["parse"](b" " * (tool["LIMIT"] + 1))


if __name__ == "__main__":
    unittest.main()
