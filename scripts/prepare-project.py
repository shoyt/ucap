"""Guard initial secret creation against existing or partially missing project state."""
import os
from pathlib import Path
import re
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import launcher

MOUNTS = {"db-secret": "/run/db", "api-secret": "/run/api", "worker-secret": "/run/worker",
          "bootstrap-secret": "/run/bootstrap", "keys": "/run/keys"}
REQUIRED = set(MOUNTS) | {"pgdata", "evidence"}
INIT = ["compose", "run", "--no-deps", "--rm", "-T", "provision",
        "node", "deploy/provision.mjs", "initialize"]
VALIDATE = ["compose", "run", "--no-deps", "--rm", "-T", "provision"]


class GuardError(ValueError):
    """Only fixed non-secret operator errors."""


def require(condition, message):
    if not condition:
        raise GuardError(message)


def configured_project(config):
    project = config["name"]
    require(re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,127}", project), "Invalid project identity")
    # Only the existing isolated directory test adds a volume to the base topology.
    extra = {"directory-ca"} if re.fullmatch(r"ucap-ldap-[a-f0-9-]{36}", project) else set()
    if extra:
        require(os.getenv("UCAP_PORT") == "0", "Directory test is not disposable")
    expected = REQUIRED | extra
    volumes = config["volumes"]
    require(set(volumes) == expected, "Unsupported project volume topology")
    for key, volume in volumes.items():
        require(volume["name"] == f"{project}_{key}" and not volume.get("external")
                and volume.get("driver") in (None, "local") and not volume.get("driver_opts"),
                "Unowned or redirected project volume")
    provision = config["services"]["provision"]
    require(provision["command"] == ["node", "deploy/provision.mjs"]
            and provision["image"] == "ucap-local:1a" and provision["pull_policy"] == "never"
            and provision["network_mode"] == "none" and provision["read_only"] is True
            and "ALL" in provision["cap_drop"] and not provision.get("privileged")
            and provision.get("security_opt") == ["no-new-privileges:true"]
            and not provision.get("cap_add") and not provision.get("user")
            and not provision.get("entrypoint") and not provision.get("environment")
            and not provision.get("env_file") and not provision.get("volumes_from")
            and not provision.get("pid") and not provision.get("ipc")
            and not provision.get("userns_mode") and not provision.get("devices")
            and not provision.get("device_cgroup_rules") and not provision.get("ports"),
            "Provision execution boundary changed")
    mounts = provision["volumes"]
    require(len(mounts) == len(MOUNTS)
            and all(record["type"] == "volume" and not record.get("read_only") for record in mounts)
            and {record["source"]: record["target"] for record in mounts} == MOUNTS,
            "Provision mount scope changed")
    return project, {volume["name"]: key for key, volume in volumes.items()}


def volume_names(invoke, project):
    label = f"label=com.docker.compose.project={project}"
    by_name = set(invoke("volume", "ls", "-q", "--filter", f"name=^{project}_").decode().splitlines())
    by_label = set(invoke("volume", "ls", "-q", "--filter", label).decode().splitlines())
    return by_name | by_label


def state(invoke, project, expected):
    names = volume_names(invoke, project)
    require(names <= set(expected), "Unexpected project volume. Preserve existing state.")
    if names:
        require(names == set(expected), "Incomplete project volumes. Restore original volumes.")
        for name, key in sorted(expected.items()):
            rows = launcher.decode(invoke("volume", "inspect", name))
            require(isinstance(rows, list) and len(rows) == 1, "Unknown project volume")
            volume = rows[0]
            labels = volume.get("Labels") or {}
            require(volume["Name"] == name and volume["Driver"] == "local" and volume["Scope"] == "local"
                    and not volume.get("Options") and labels.get("com.docker.compose.project") == project
                    and labels.get("com.docker.compose.volume") == key,
                    "Foreign project volume. Preserve existing state.")
        return "existing"
    label = f"label=com.docker.compose.project={project}"
    require(not invoke("ps", "-aq", "--filter", label).strip()
            and not invoke("network", "ls", "-q", "--filter", label).strip(),
            "Project has residual resources. Preserve existing state.")
    return "fresh"


def project_plan(invoke):
    config = launcher.decode(invoke("compose", "config", "--format", "json", timeout=30))
    project, expected = configured_project(config)
    return project, expected, state(invoke, project, expected)


def prepare(invoke, *, check_only=False):
    project, expected, plan = project_plan(invoke)
    if check_only:
        return plan
    require(invoke("image", "inspect", "--format", "{{.Config.User}}", "ucap-local:1a").strip() == b"1000",
            "Missing or unexpected provision image")
    if plan == "fresh":
        # Create all required resources without starting any service. Recheck
        # ownership before the one permitted initial-generation command.
        invoke("compose", "create", "--no-build", "db", "worker", "api", timeout=90)
        require(project_plan(invoke) == (project, expected, "existing"), "Project identity changed")
        invoke(*INIT, timeout=60)
    # For existing state, never send the initialize argument, even if all
    # required files are empty. Always verify the existing files again.
    require(project_plan(invoke) == (project, expected, "existing"), "Project identity changed")
    invoke(*VALIDATE, timeout=60)
    return plan


def select_local():
    # Reuse the launcher's already-tested pinned local user-owned socket,
    # rejecting remote endpoints and environment overrides before daemon access.
    launcher.DOCKER = launcher.select_local_docker()
    options = launcher.decode(launcher.docker("info", "--format", "{{json .SecurityOptions}}"))
    require(isinstance(options, list) and {"name=rootless", "name=seccomp,profile=builtin"} <= set(options),
            "Rootless protected engine required")
    return launcher.docker


def main():
    require(len(sys.argv) == 2 and sys.argv[1] in ("--check", "--prepare"), "Expected --check or --prepare")
    plan = prepare(select_local(), check_only=sys.argv[1] == "--check")
    print(f"Project guard: {plan} ({sys.argv[1][2:]})")


if __name__ == "__main__":
    try:
        main()
    except GuardError as error:
        sys.exit(f"Project preparation refused: {error}")
    except (launcher.Refused, ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        sys.exit("Project preparation refused. Preserve original volumes and inspect authorized recovery prerequisites.")
