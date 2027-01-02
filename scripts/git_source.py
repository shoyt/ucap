"""Read a pinned, bounded synthetic Git repository without invoking Git.

Only loose SHA-1 objects in one approved local store are supported. The
trusted catalog also pins the commit SHA-256 and exact content digest.
No refs, configuration, alternates, packs, filters, archives or checkout
are consulted. The caller stages the returned bytes in the sandbox.
"""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import zlib

NAMES = ("Dockerfile", "package-lock.json", "package.json")
LIMIT = 1024 * 1024
STORE = "git-good.git"
IDENTITY = "ucap.synthetic.git.good.v1"


def require(ok):
    if not ok:
        raise ValueError("Unapproved or invalid Git source")


def content_digest(data):
    pairs = [[name, hashlib.sha256(data[name]).hexdigest()] for name in sorted(data)]
    return hashlib.sha256(json.dumps(pairs, separators=(",", ":")).encode()).hexdigest()


def snapshot_digest(metadata, data):
    require(content_digest(data) == metadata["contentDigest"])
    fields = [metadata[k] for k in ("repositoryId", "commit", "commitSha256", "tree", "contentDigest")]
    return hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()


def descriptor(root):
    def unique(pairs):
        value = dict(pairs)
        require(len(value) == len(pairs))
        return value
    catalog = json.loads((root / "contracts/repository-sources.json").read_text(),
                         object_pairs_hook=unique)
    value = catalog["git-good"]
    require(set(catalog) == {"git-good"} and set(value) == {
        "repositoryId", "commit", "commitSha256", "tree", "contentDigest"})
    require(value["repositoryId"] == IDENTITY)
    for name in ("commit", "tree"):
        require(re.fullmatch("[0-9a-f]{40}", value[name]))
    for name in ("commitSha256", "contentDigest"):
        require(re.fullmatch("[0-9a-f]{64}", value[name]))
    return value


def object_bytes(kind, body):
    return kind.encode("ascii") + b" " + str(len(body)).encode("ascii") + b"\0" + body


def synthetic_objects(data):
    """Deterministic trusted seed, not a general Git import or checkout."""
    require(set(data) == set(NAMES) and all(len(value) <= LIMIT for value in data.values()))
    objects = {}

    def add(kind, body):
        raw = object_bytes(kind, body)
        oid = hashlib.sha1(raw).hexdigest()
        objects[oid] = raw
        return oid

    tree = b"".join(b"100644 " + name.encode("ascii") + b"\0" +
                    bytes.fromhex(add("blob", data[name])) for name in sorted(data))
    tree_id = add("tree", tree)
    commit = (f"tree {tree_id}\nauthor UCAP Fixture <synthetic@example.invalid> 0 +0000\n"
              "committer UCAP Fixture <synthetic@example.invalid> 0 +0000\n\n"
              "Approved immutable synthetic repository\n").encode("ascii")
    commit_id = add("commit", commit)
    metadata = dict(repositoryId=IDENTITY, commit=commit_id,
                    commitSha256=hashlib.sha256(objects[commit_id]).hexdigest(),
                    tree=tree_id, contentDigest=content_digest(data))
    return metadata, objects


@contextlib.contextmanager
def directory(name, parent=None):
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
    try:
        info = os.fstat(fd)
        require(info.st_uid == os.getuid() and not info.st_mode & 0o022)
        if parent is not None:
            require(mount(fd) == mount(parent))
        yield fd
    finally:
        os.close(fd)


def mount(fd):
    for line in Path(f"/proc/self/fdinfo/{fd}").read_text().splitlines():
        if line.startswith("mnt_id:"):
            return int(line.split()[1])
    raise ValueError("Cannot verify source mount")


def read_object(objects, oid, kind, limit):
    require(re.fullmatch("[0-9a-f]{40}", oid))
    with directory(oid[:2], objects) as prefix:
        fd = os.open(oid[2:], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=prefix)
        with os.fdopen(fd, "rb") as stream:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and
                    before.st_uid == os.getuid() and not before.st_mode & 0o022)
            require(mount(fd) == mount(prefix))
            # zlib overhead for bounded incompressible data is small. Limit
            # both the compressed read and the decompressed object.
            cap = limit + 4096
            require(before.st_size <= cap)
            compressed = stream.read(cap + 1)
            after = os.fstat(fd)
            require(len(compressed) == after.st_size == before.st_size and
                    before.st_ctime_ns == after.st_ctime_ns and after.st_nlink == 1)
    decoder = zlib.decompressobj()
    raw = decoder.decompress(compressed, limit + 65)
    require(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail)
    require(hashlib.sha1(raw).hexdigest() == oid)
    header, separator, body = raw.partition(b"\0")
    require(separator and header == f"{kind} {len(body)}".encode("ascii") and len(body) <= limit)
    return raw, body


def parse_tree(data):
    entries = {}
    while data:
        header, separator, rest = data.partition(b"\0")
        require(separator and len(rest) >= 20)
        mode, blank, name = header.partition(b" ")
        require(mode == b"100644" and blank and name in [n.encode("ascii") for n in NAMES])
        path = name.decode("ascii")
        require(path not in entries)
        entries[path] = rest[:20].hex()
        data = rest[20:]
    require(list(entries) == sorted(NAMES))
    return entries


def read(root, metadata):
    # The store name and paths never originate in an API request or Git config.
    with directory(root) as base, directory(".local", base) as local, \
            directory(STORE, local) as repository, directory("objects", repository) as objects:
        raw, commit = read_object(objects, metadata["commit"], "commit", 4096)
        require(hashlib.sha256(raw).hexdigest() == metadata["commitSha256"])
        require(commit.startswith(f'tree {metadata["tree"]}\n'.encode("ascii")))
        _, tree = read_object(objects, metadata["tree"], "tree", 4096)
        entries = parse_tree(tree)
        data = {name: read_object(objects, oid, "blob", LIMIT)[1] for name, oid in entries.items()}
        require(all(not value.startswith(b"version https://git-lfs.github.com/spec/v1\n")
                    for value in data.values()))
        snapshot_digest(metadata, data)
        return data


def provision(root, metadata, data):
    actual, objects = synthetic_objects(data)
    require(actual == metadata)
    local = root / ".local"
    local.mkdir(mode=0o700, exist_ok=True)
    with directory(root) as base, directory(".local", base) as parent:
        fcntl.flock(parent, fcntl.LOCK_EX)
        target = local / STORE
        if target.exists() or target.is_symlink():
            # Never repair or replace an existing untrusted or mismatched store.
            require(read(root, metadata) == data)
            return
        with tempfile.TemporaryDirectory(prefix=".synthetic-git-", dir=local) as temporary:
            stage = Path(temporary) / STORE
            stage.mkdir(mode=0o700)
            (stage / "objects").mkdir(mode=0o700)
            (stage / "refs").mkdir(mode=0o700)
            (stage / "refs/heads").mkdir(mode=0o700)
            (stage / "HEAD").write_text(metadata["commit"] + "\n", encoding="ascii")
            (stage / "config").write_text("[core]\nrepositoryformatversion = 0\nbare = true\n", encoding="ascii")
            for oid, raw in objects.items():
                path = stage / "objects" / oid[:2]
                path.mkdir(mode=0o700, exist_ok=True)
                object_path = path / oid[2:]
                with object_path.open("xb") as stream:
                    stream.write(zlib.compress(raw))
                object_path.chmod(0o600)
            # Existing nonempty stores cannot be overwritten by rename.
            require(not target.exists() and not target.is_symlink())
            stage.rename(target)
        require(read(root, metadata) == data)
