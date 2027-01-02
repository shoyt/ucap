"""Independent Git-produced pack tests and hostile decoder negative controls."""
import hashlib
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import git_pack
import git_source
import launcher


def entry(kind, value, base=b""):
    size = len(value)
    header = bytearray([(kind << 4) | (size & 15)])
    size >>= 4
    while size:
        header[-1] |= 128
        header.append(size & 127)
        size >>= 7
    return bytes(header) + base + zlib.compress(value)


def pack(entries, count=None, version=2):
    data = b"PACK" + struct.pack(">II", version, len(entries) if count is None else count) + b"".join(entries)
    return data + hashlib.sha1(data).digest()


class Pack(unittest.TestCase):
    def test_real_git_pack_and_launcher_source(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            data = launcher.fixture("good")
            meta, objects = git_source.synthetic_objects(data)
            git_source.provision(root, meta, data)
            store = root / ".local" / git_source.STORE

            def git(*args, data=None):
                return subprocess.check_output(["/usr/bin/git", "--git-dir=" + str(store), *args],
                                               input=data, stderr=subprocess.DEVNULL)

            def packed(ids):
                raw = git("pack-objects", "--stdout", "--window=0",
                          data=("\n".join(ids) + "\n").encode("ascii"))
                path = store / "objects/pack" / f"pack-{raw[-20:].hex()}.pack"
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(raw)
                return path, raw

            path, raw = packed(objects)
            self.assertEqual(set(git_pack.read_pack(raw)), set(objects))
            git("-c", "pack.writeReverseIndex=false", "index-pack", str(path))
            for oid in objects:
                (store / "objects" / oid[:2] / oid[2:]).unlink()
            self.assertEqual(git_source.read(root, meta), data)
            (root / "contracts").mkdir()
            for name in ("fixtures.json", "repository-sources.json"):
                (root / "contracts" / name).write_bytes((launcher.ROOT / "contracts" / name).read_bytes())
            stage = root / "staged"
            launcher.prepare({"fixture": "git-good", "snapshotDigest": git_source.snapshot_digest(meta, data)}, stage, root)
            for name in git_source.NAMES:
                self.assertEqual((stage / name).read_bytes(), data[name])
            stage.chmod(0o700)
            for name in git_source.NAMES:
                self.assertEqual(git("show", meta["commit"] + ":" + name), data[name])
            git_source.provision(root, meta, data)  # existing pack verified, never overwritten
            self.assertEqual(path.read_bytes(), raw)
            path.write_bytes(raw[:-1] + bytes([raw[-1] ^ 255]))
            with self.assertRaises(ValueError):
                git_source.read(root, meta)
            path.write_bytes(raw)
            backup = root / "outside"
            path.rename(backup)
            path.symlink_to(backup)
            with self.assertRaises((ValueError, OSError)):
                git_source.read(root, meta)
            path.unlink()
            backup.rename(path)
            self.assertEqual(git_source.read(root, meta), data)
            # Extra objects are forbidden even if the approved five objects
            # are unchanged. The fixture is not a general history import.
            extra = git("hash-object", "-w", "--stdin", data=b"unapproved object").decode().strip()
            packed([*objects, extra])
            path.unlink()
            path.with_suffix(".idx").unlink()
            with self.assertRaises(ValueError):
                git_source.read(root, meta)

    def test_offset_and_reference_deltas(self):
        base = b"abcdefgh"
        first = entry(3, base)
        # copy 8 bytes from offset 0, then insert one literal
        delta = bytes([8, 9, 0x90, 8, 1]) + b"!"
        for kind, ref in ((6, bytes([len(first)])), (7, bytes.fromhex(git_pack.git_oid("blob", base)))):
            decoded = git_pack.read_pack(pack([first, entry(kind, delta, ref)]))
            self.assertEqual(decoded[git_pack.git_oid("blob", base + b"!")], ("blob", base + b"!"))

    def test_reject_deltas_outside_bounds(self):
        base = b"abcdefgh"
        first = entry(3, base)
        oid = bytes.fromhex(git_pack.git_oid("blob", base))
        for delta in (bytes([9, 1, 1])+b"x",  # incorrect base size
                      bytes([8, 1, 0]),  # reserved opcode
                      bytes([8, 1, 0x91, 8, 1]),  # out-of-range copy
                      bytes([8, 1, 2])+b"xx",  # output exceeds declared size
                      bytes([8, 2, 1])+b"x",  # truncated result
                      bytes([8, 1, 0x90]),  # missing copy size
                      bytes([128, 128, 128, 128, 128])):
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                git_pack.read_pack(pack([first, entry(7, delta, oid)]))
        with self.assertRaises(ValueError):
            git_pack.read_pack(pack([first, entry(7, b"\x08\x01\x01x", bytes(20))]))
        with self.assertRaises(ValueError):
            git_pack.read_pack(pack([first, entry(6, b"\x08\x01\x01x", b"\x00")]))

    def test_aggregate_and_delta_depth_budgets(self):
        base = b"x"
        entries = [entry(3, base)]
        for depth in range(git_pack.MAX_DELTA_DEPTH + 1):
            delta = bytes([len(base), len(base)+1, 0x90, len(base), 1])+b"x"
            entries.append(entry(7, delta, bytes.fromhex(git_pack.git_oid("blob", base))))
            base += b"x"
        self.assertEqual(len(git_pack.read_pack(pack(entries[:-1]))), git_pack.MAX_DELTA_DEPTH + 1)
        with self.assertRaises(ValueError):
            git_pack.read_pack(pack(entries))
        # Highly compressed distinct bodies still exceed aggregate expansion.
        large = [entry(3, bytes([n]) * git_pack.MAX_OBJECT)
                 for n in range(git_pack.MAX_EXPANDED // git_pack.MAX_OBJECT + 1)]
        with self.assertRaises(ValueError):
            git_pack.read_pack(pack(large))

    def test_pack_envelope_and_limits(self):
        base = entry(3, b"abcdef")
        valid = pack([base])
        for bad in (valid[:-1], valid + b"x", pack([base], count=0),
                    pack([base], count=65), pack([base], count=2),
                    pack([base], version=1), pack([entry(4, b"tag")]),
                    pack([base, base]), pack([base + b"x"]),
                    pack([entry(3, b"x" * (git_pack.MAX_OBJECT + 1))])):
            with self.subTest(length=len(bad)), self.assertRaises((ValueError, zlib.error)):
                git_pack.read_pack(bad)


if __name__ == "__main__":
    unittest.main()
