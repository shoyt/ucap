"""Durable host-local scheduler cursor, with no bearer token at rest."""
import fcntl
import json
import os
from pathlib import Path
import stat
import uuid

STATE = "schedule.json"


def private_file(info):
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
        raise ValueError("Expected a private regular file owned by the scheduler")


class Cursor:
    """One lock and one atomically replaced cursor for a single schedule."""
    def __init__(self, path):
        self.path = Path(path)
        self.dir = None
        self.lock = None

    def __enter__(self):
        self.path.mkdir(mode=0o700, exist_ok=True)
        self.dir = os.open(self.path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            info = os.fstat(self.dir)
            if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise ValueError("Expected a private scheduler directory")
            self.lock = os.open(".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW,
                                0o600, dir_fd=self.dir)
            private_file(os.fstat(self.lock))
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return self
        except BaseException:
            self.__exit__(None, None, None)
            raise

    def __exit__(self, *_):
        if self.lock is not None:
            os.close(self.lock)
            self.lock = None
        if self.dir is not None:
            os.close(self.dir)
            self.dir = None

    def read(self):
        try:
            fd = os.open(STATE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.dir)
        except FileNotFoundError:
            return None
        with os.fdopen(fd, "rb") as source:
            private_file(os.fstat(source.fileno()))
            data = source.read(4097)
        if len(data) > 4096:
            raise ValueError("Scheduler cursor too large")
        def unique(pairs):
            result = dict(pairs)
            if len(result) != len(pairs):
                raise ValueError("Duplicate cursor key")
            return result
        value = json.loads(data, object_pairs_hook=unique)
        if value is None:
            raise ValueError("Invalid null scheduler cursor")
        return value

    def write(self, value):
        name = ".cursor-" + uuid.uuid4().hex
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=self.dir)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(value, output, sort_keys=True, separators=(",", ":"))
                output.write("\n")
                output.flush()
                os.fsync(output.fileno())
            os.replace(name, STATE, src_dir_fd=self.dir, dst_dir_fd=self.dir)
            os.fsync(self.dir)
        finally:
            try:
                os.unlink(name, dir_fd=self.dir)
            except FileNotFoundError:
                pass


def validated(value, binding):
    if not isinstance(value, dict) or set(value) != {
            "schema", "binding", "nextWindow", "pendingWindow", "missedWindows", "lastAssessmentId"}:
        raise ValueError("Invalid scheduler cursor")
    if type(value["schema"]) is not int or value["schema"] != 1 or value["binding"] != binding:
        raise ValueError("Schedule identity, scope or interval changed")
    for name in ("nextWindow", "missedWindows"):
        if type(value[name]) is not int or not 0 <= value[name] <= 2**53 - 1:
            raise ValueError("Invalid scheduler counter")
    pending = value["pendingWindow"]
    if pending is not None and (type(pending) is not int or pending != value["nextWindow"]):
        raise ValueError("Invalid pending window")
    last = value["lastAssessmentId"]
    if last is not None and (not isinstance(last, str) or str(uuid.UUID(last)) != last):
        raise ValueError("Invalid prior assessment reference")
    return value


def tick(cursor, binding, window, submit):
    """Commit intent before network IO; only advance after a valid response."""
    value = cursor.read()
    if value is None:
        value = dict(schema=1, binding=binding, nextWindow=window, pendingWindow=None,
                     missedWindows=0, lastAssessmentId=None)
    validated(value, binding)
    if window < value["nextWindow"]:
        return {"action": "waiting", "nextWindow": value["nextWindow"],
                "missedWindows": value["missedWindows"]}
    if value["pendingWindow"] is None:
        # A check runs now, not in the past. Coalesce intervals missed before
        # this durable intent. Retain the count rather than manufacturing history.
        value["missedWindows"] += window - value["nextWindow"]
        value["nextWindow"] = value["pendingWindow"] = window
        validated(value, binding)
        cursor.write(value)
    pending = value["pendingWindow"]
    result = submit(pending)
    assessment = result.get("assessmentId")
    if not isinstance(assessment, str) or str(uuid.UUID(assessment)) != assessment:
        raise ValueError("Invalid submission response")
    value["lastAssessmentId"] = assessment
    value["nextWindow"] = pending + 1
    value["pendingWindow"] = None
    validated(value, binding)
    cursor.write(value)
    return {**result, "action": "submitted", "nextWindow": value["nextWindow"],
            "missedWindows": value["missedWindows"]}
