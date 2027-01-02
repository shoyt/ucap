"""Host read-only Git source negative controls; no Docker or network."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import launcher
import git_source


class Source(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = launcher.fixture("good")
        self.meta = git_source.descriptor(launcher.ROOT)
        git_source.provision(self.root, self.meta, self.data)
        self.store = self.root / ".local" / git_source.STORE

    def object_path(self, oid):
        return self.store / "objects" / oid[:2] / oid[2:]

    def read(self, meta=None):
        return git_source.read(self.root, meta or self.meta)

    def test_real_git_commit_and_content(self):
        def git(*args):
            return subprocess.check_output(["/usr/bin/git", "--git-dir=" + str(self.store), *args],
                                           stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.assertEqual(git("cat-file", "-t", self.meta["commit"]), b"commit\n")
        self.assertEqual(git("rev-parse", self.meta["commit"]+"^{tree}").decode().strip(), self.meta["tree"])
        for name in git_source.NAMES:
            self.assertEqual(git("show", self.meta["commit"] + ":" + name), self.data[name])
        self.assertEqual(self.read(), self.data)
        self.assertNotEqual(git_source.snapshot_digest(self.meta, self.data), launcher.digest(self.data))
        original = self.object_path(self.meta["commit"]).read_bytes()
        git_source.provision(self.root, self.meta, self.data)
        self.assertEqual(self.object_path(self.meta["commit"]).read_bytes(), original)

    def test_refs_config_and_alternates_are_ignored(self):
        (self.store / "HEAD").write_text("ref: refs/heads/unapproved\n")
        (self.store / "config").write_text("[include]\npath=/not-accessed\n")
        info = self.store / "objects/info"
        info.mkdir()
        (info / "alternates").write_text("/not-accessed\n")
        self.assertEqual(self.read(), self.data)
        path = self.object_path(self.meta["tree"])
        path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.read()

    def test_commit_and_content_binding(self):
        for field in ("commitSha256", "contentDigest", "tree"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.read({**self.meta, field: "0" * len(self.meta[field])})
        with self.assertRaises(FileNotFoundError):
            self.read({**self.meta, "commit": "0"*40})
        self.assertNotEqual(git_source.snapshot_digest(self.meta, self.data),
                            git_source.snapshot_digest({**self.meta, "commit": "a"*40}, self.data))

    def test_corrupt_objects_and_refuse_repair(self):
        path = self.object_path(self.meta["commit"])
        original = path.read_bytes()
        for corrupt in (b"not zlib", original + b"junk", zlib.compress(b"commit 1\0x"),
                        zlib.compress(b"x" * 1000000)):
            path.write_bytes(corrupt)
            with self.assertRaises((ValueError, zlib.error)):
                self.read()
            with self.assertRaises((ValueError, zlib.error)):
                git_source.provision(self.root, self.meta, self.data)
            self.assertEqual(path.read_bytes(), corrupt)
        path.write_bytes(original)
        self.assertEqual(self.read(), self.data)

    def test_symlink_hardlink_permissions_and_fifo(self):
        path = self.object_path(self.meta["commit"])
        other = self.root / "outside"
        other.write_bytes(path.read_bytes())
        original = other.read_bytes()
        for action in (lambda: path.symlink_to(other), lambda: path.hardlink_to(other),
                       lambda: os.mkfifo(path)):
            path.unlink()
            action()
            with self.assertRaises((OSError, ValueError)):
                self.read()
        path.unlink()
        path.write_bytes(original)
        path.chmod(0o666)
        with self.assertRaises(ValueError):
            self.read()
        self.assertEqual(other.read_bytes(), original)

    def test_tree_path_and_mode_policy(self):
        raw = b"".join(b"100644 " + name.encode() + b"\0" + bytes(20) for name in git_source.NAMES)
        self.assertEqual(set(git_source.parse_tree(raw)), set(git_source.NAMES))
        for malformed in (
            raw.replace(b"100644", b"120000", 1),  # symbolic link
            raw.replace(b"100644", b"160000", 1),  # gitlink / submodule
            raw.replace(b"100644", b"100755", 1),  # executable
            raw.replace(b"Dockerfile", b"../Dockerfile", 1),
            raw.replace(b"Dockerfile", b"package.json", 1),
            raw + b"100644 extra\0" + bytes(20), raw[:-1], b"", raw + b"invalid",
        ):
            with self.subTest(malformed=malformed[:40]), self.assertRaises(ValueError):
                git_source.parse_tree(malformed)

    def test_wrong_object_header_and_large_body(self):
        objects = self.store / "objects"
        for raw in (b"blob 999\0short", b"tree 0\0", b"blob 100\0"+b"x"*100):
            oid = hashlib.sha1(raw).hexdigest()
            path = self.object_path(oid)
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(zlib.compress(raw))
            with git_source.directory(objects) as fd, self.assertRaises(ValueError):
                git_source.read_object(fd, oid, "blob", 32)

    def test_unapproved_seed_is_not_installed(self):
        changed = dict(self.data)
        changed["Dockerfile"] = b"FROM scratch\nUSER 0\n"
        with self.assertRaises(ValueError):
            git_source.provision(self.root, self.meta, changed)
        self.assertEqual(self.read(), self.data)


if __name__ == "__main__":
    unittest.main()
