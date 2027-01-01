"""Read-only Linux preflight. Safe to stream on stdin to a trusted SSH destination."""
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys

DOCKER = "/usr/bin/docker"


def docker(*args):
    try:
        return subprocess.check_output(
            [DOCKER, *args], text=True, timeout=10, stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return ""


def inspect_host():
    uid = os.getuid()
    checks = {
        "linux": platform.system() == "Linux",
        "regularUser": uid != 0,
        "python311": sys.version_info >= (3, 11),
        "tools": all(shutil.which(name) for name in
                     ("bash", "tar", "curl", "openssl", "gpg", "gpgconf", "git", "sha256sum")),
        "dockerCli": os.access(DOCKER, os.X_OK),
    }
    if not all(checks[name] for name in ("linux", "regularUser", "dockerCli")):
        return checks
    checks["rootlessContext"] = (not os.getenv("DOCKER_HOST") and docker("context", "show") == "rootless")
    if not checks["rootlessContext"]:
        return checks
    endpoint = docker("context", "inspect", "rootless", "--format", "{{.Endpoints.docker.Host}}")
    socket = Path(endpoint.removeprefix("unix://"))
    try:
        checks["localUserSocket"] = (endpoint.startswith("unix:///") and socket.is_socket()
                                     and socket.stat().st_uid == uid)
    except OSError:
        checks["localUserSocket"] = False
    if not checks["localUserSocket"]:
        return checks
    # Only query the local socket validated above. Never follow an SSH or TCP context.
    def local(*args):
        return docker("--host", endpoint, *args)

    checks["compose"] = bool(local("compose", "version", "--short"))
    checks["buildx"] = bool(local("buildx", "version"))
    raw = local("info", "--format", "{{.OSType}} {{.Architecture}} {{.CgroupDriver}} {{.CgroupVersion}}")
    fields = raw.split()
    checks["linuxEngine"] = len(fields) == 4 and fields[0] == "linux"
    checks["supportedArchitecture"] = len(fields) == 4 and fields[1] in ("x86_64", "amd64", "aarch64", "arm64")
    checks["systemdCgroupV2"] = fields[2:] == ["systemd", "2"]
    try:
        options = json.loads(local("info", "--format", "{{json .SecurityOptions}}"))
    except ValueError:
        options = []
    checks["rootlessSeccomp"] = (isinstance(options, list) and "name=rootless" in options
                                  and "name=seccomp,profile=builtin" in options)
    return checks


if __name__ == "__main__":
    checks = inspect_host()
    print(json.dumps({"scope": "read-only prerequisites", "checks": checks}, sort_keys=True))
    sys.exit(0 if all(checks.values()) else 1)
