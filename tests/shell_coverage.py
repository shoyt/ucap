"""Collect only pathname and executed line evidence from trusted Bash tests.

No command text, arguments, environment values, stdout/stderr content, or
raw trace is retained. Normal deployments are never instrumented.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
HOOK = ROOT / "tests/shell-trace-env.sh"
EVENT_LIMIT = 1_000_000
LINE = re.compile(r"(?:scripts|db)/[a-zA-Z0-9_-]+\.sh")
SUITES = {"system": "tests/system.sh", "access": "tests/access.sh"}


def require(valid, message):
    if not valid:
        raise ValueError(message)


def inventory(root):
    result = {}
    for folder in ("scripts", "db"):
        for path in sorted((root / folder).glob("*.sh")):
            require(path.is_file() and not path.is_symlink(), "Unexpected shell source")
            relative = path.relative_to(root).as_posix()
            require(LINE.fullmatch(relative), "Unexpected shell source path")
            data = path.read_bytes()
            result[relative] = {"sha256": hashlib.sha256(data).hexdigest(),
                                "maxLine": data.count(b"\n") + 1}
    require(result, "No shell source inventory")
    return result


def capture(root, command, environment=None):
    root = root.resolve()
    expected = inventory(root)
    observed = {path: set() for path in expected}
    env = dict(os.environ if environment is None else environment)
    # Prevent ambient xtrace settings from directing command text to the pipe.
    for name in ("BASH_XTRACEFD", "SHELLOPTS", "BASHOPTS", "PS4", "ENV"):
        env.pop(name, None)
    read_fd, write_fd = os.pipe()
    env.update(BASH_ENV=str(HOOK), UCAP_SHELL_COVERAGE_FD=str(write_fd),
               UCAP_SHELL_COVERAGE_ROOT=str(root))
    proc = None
    pending = b""
    invalid = False
    events = 0
    try:
        proc = subprocess.Popen(["bash", *command], cwd=root, env=env, pass_fds=(write_fd,))
        os.close(write_fd)
        write_fd = -1
        with selectors.DefaultSelector() as selector:
            selector.register(read_fd, selectors.EVENT_READ)
            exit_deadline = None
            while True:
                if proc.poll() is not None:
                    if exit_deadline is None:
                        exit_deadline = time.monotonic() + 3
                    if time.monotonic() >= exit_deadline:
                        invalid = True
                        break
                if not selector.select(timeout=.2):
                    continue
                chunk = os.read(read_fd, 65536)
                if not chunk:
                    break
                pending += chunk
                rows = pending.split(b"\n")
                pending = rows.pop()
                if len(pending) > 1024:
                    invalid = True
                    pending = b""
                for row in rows:
                    events += 1
                    if events > EVENT_LIMIT or len(row) > 1024:
                        invalid = True
                        continue
                    try:
                        path, number = row.decode("utf-8").split("\t")
                        if path.startswith(str(root) + "/"):
                            path = path[len(str(root)) + 1:]
                        elif path.startswith("./"):
                            path = path[2:]
                        require(path in expected and LINE.fullmatch(path)
                                and number.isascii() and number.isdecimal(), "Unexpected shell trace")
                        line = int(number)
                        require(1 <= line <= expected[path]["maxLine"], "Shell trace outside source")
                        observed[path].add(line)
                    except (UnicodeError, ValueError):
                        invalid = True
        status = proc.wait()
        require(not invalid and not pending and inventory(root) == expected, "Invalid or changed shell trace")
        result = {path: {**data, "executedLines": sorted(observed[path])} for path, data in expected.items()}
        require(events > 0 and any(observed.values()), "Missing shell execution")
        return status, {"traceEvents": events, "files": result}
    finally:
        os.close(read_fd)
        if write_fd >= 0:
            os.close(write_fd)


def main(output, suite):
    require(suite in SUITES and output.name == f"shell-coverage-{suite}.json"
            and os.environ.get("UCAP_RUNTIME_COVERAGE") == "1", "Disposable shell coverage only")
    status, result = capture(ROOT, [SUITES[suite]])
    if status:
        return status if status > 0 else 128 - status
    required = ({"scripts/start.sh", "scripts/assess.sh", "scripts/runner.sh"} if suite == "system"
                else {"scripts/diagnose.sh"})
    require(all(result["files"][path]["executedLines"] for path in required),
            "Missing deployed host script execution")
    output.write_text(json.dumps({"scope": "disposable-host-shell-executed-lines",
                                  "qualifies": False, "suite": suite, **result}, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3:
            raise ValueError("Expected output and suite")
        sys.exit(main(Path(sys.argv[1]), sys.argv[2]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Disposable host shell trace could not be verified")
