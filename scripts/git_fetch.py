"""Restricted synthetic Git-over-HTTPS fetcher, separate from evaluator.

No API input selects a host, repository path, credential, or executable.
Only the disposable loopback fixture is enabled; real provider egress and
credential enrollment require a separately qualified, approved profile.
"""
import fcntl
import os
from pathlib import Path
import signal
import subprocess
import tempfile

import git_source

GIT = "/usr/bin/git"
LIMIT = "/usr/bin/prlimit"


def require(condition):
    if not condition:
        raise ValueError("Synthetic Git fetch refused")


def git(stage, *args):
    # Never inherit proxy variables, credential helpers, Git overrides,
    # agent sockets, user/home config, or live authentication material.
    env = {"PATH": "/usr/bin:/bin", "HOME": str(stage), "LC_ALL": "C",
           "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
           "GIT_TERMINAL_PROMPT": "0", "GIT_ASKPASS": "/bin/false"}
    command = [LIMIT, "--as=402653184", "--fsize=8388608", "--cpu=10", "--nofile=128", "--",
               GIT, "-c", "protocol.allow=never", "-c", "protocol.https.allow=always",
               "-c", "credential.helper=", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true",
               "-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true",
               "-c", "fetch.unpackLimit=1", "-c", "gc.auto=0", *args]
    with subprocess.Popen(command, env=env, cwd=stage, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True) as child:
        try:
            require(child.wait(timeout=20) == 0)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait()
            raise ValueError("Synthetic Git fetch timed out") from None


def fetch(root, port, ca, fixture="git-good"):
    # Endpoint path, host, source identity and commit are fixed in trusted
    # policy. The caller cannot provide a URL/ref or authentication header.
    require(type(port) is int and 1 <= port <= 65535 and fixture in git_source.FIXTURES)
    root, ca = Path(root), Path(ca)
    require(ca.is_file() and ca == ca.resolve() and ca.stat().st_size <= 64 * 1024)
    metadata = git_source.descriptor(root, fixture)
    local = root / ".local"
    local.mkdir(mode=0o700, exist_ok=True)
    target = local / git_source.FIXTURES[fixture]
    with git_source.directory(root) as base, git_source.directory(".local", base) as parent:
        fcntl.flock(parent, fcntl.LOCK_EX)
        require(not target.exists() and not target.is_symlink())
        with tempfile.TemporaryDirectory(prefix=".synthetic-fetch-", dir=local) as temp:
            stage = Path(temp)
            (stage / ".local").mkdir(mode=0o700)
            store = stage / ".local" / git_source.FIXTURES[fixture]
            git(stage, "init", "--bare", "--template=", "--object-format=sha1", str(store))
            # No tags, working tree, hooks, submodules, dynamic ref, or
            # untrusted URL. The source adapter validates the fetched pack.
            git(stage, "--git-dir=" + str(store), "-c", "http.sslCAInfo=" + str(ca),
                "fetch", "--no-tags", "--depth=1", "--no-recurse-submodules",
                "--no-write-fetch-head", f"https://127.0.0.1:{port}/repo.git", metadata["commit"])
            data = git_source.read(stage, metadata, fixture)
            require(not target.exists() and not target.is_symlink())
            store.rename(target)
            require(git_source.read(root, metadata, fixture) == data)
            return data
