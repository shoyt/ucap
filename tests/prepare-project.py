"""Pure installer plan and initialization ordering tests. No daemon access."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("prepare_project", ROOT / "scripts/prepare-project.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
PROJECT = "ucap-test-00000000-0000-4000-8000-000000000000"
MOUNTS = {"db-secret": "/run/db", "api-secret": "/run/api", "worker-secret": "/run/worker",
          "bootstrap-secret": "/run/bootstrap", "keys": "/run/keys"}
REQUIRED = set(MOUNTS) | {"pgdata", "evidence"}
CREATE = ["compose", "create", "--no-build", "db", "worker", "api"]
VALIDATE = ["compose", "run", "--no-deps", "--rm", "-T", "provision"]
INIT = VALIDATE + ["node", "deploy/provision.mjs", "initialize"]


def config(project=PROJECT, extra=()):
    return {"name": project, "volumes": {name: {"name": f"{project}_{name}"}
                                        for name in REQUIRED | set(extra)},
            "services": {"provision": {
                "command": ["node", "deploy/provision.mjs"], "image": "ucap-local:1a",
                "pull_policy": "never", "network_mode": "none", "read_only": True,
                "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"], "volumes": [{"type": "volume", "source": name, "target": target}
                                                  for name, target in MOUNTS.items()]}}}


class Docker:
    def __init__(self):
        self.config = config()
        self.calls = []
        self.volumes = {}
        self.containers = b""
        self.networks = b""
        self.fail_validation = False
        self.image_user = b"1000"
        self.after_create = None
        self.after_init = None
        self.inspect_override = None

    def create(self, key):
        name = f"{PROJECT}_{key}"
        self.volumes[name] = {"Name": name, "Driver": "local", "Scope": "local",
                              "Labels": {"com.docker.compose.project": PROJECT,
                                         "com.docker.compose.volume": key}}

    def complete(self):
        for key in REQUIRED:
            self.create(key)

    def __call__(self, *args, **_kwargs):
        self.calls.append(args)
        if args[:2] == ("compose", "config"):
            return json.dumps(self.config).encode()
        if args[:2] == ("volume", "ls"):
            if args[-1].startswith("name="):
                names = [name for name in self.volumes if name.startswith(PROJECT + "_")]
            elif args[-1] == f"label=com.docker.compose.project={PROJECT}":
                names = [name for name, row in self.volumes.items()
                         if row["Labels"].get("com.docker.compose.project") == PROJECT]
            else:
                raise AssertionError("Unexpected volume discovery filter")
            return "\n".join(names).encode()
        if args[:2] == ("volume", "inspect"):
            normal = [self.volumes[args[2]]]
            rows = (normal * 2 if self.inspect_override == "duplicate" else
                    normal if self.inspect_override is None else self.inspect_override)
            return json.dumps(rows).encode()
        if args[:2] == ("ps", "-aq"):
            return self.containers
        if args[:2] == ("network", "ls"):
            return self.networks
        if args[:2] == ("image", "inspect"):
            return self.image_user
        if args[:2] == ("compose", "create"):
            self.complete()
            if self.after_create:
                self.after_create()
            return b""
        if list(args) == INIT:
            if self.after_init:
                self.after_init()
            return b""
        if list(args) == VALIDATE:
            if self.fail_validation:
                raise subprocess.CalledProcessError(1, args)
            return b""
        raise AssertionError("Unexpected synthetic Docker command")

    def mutations(self):
        return [list(args) for args in self.calls if args[:2] in (("compose", "create"), ("compose", "run"))]


class ProjectGuard(unittest.TestCase):
    def test_fresh_check_is_read_only_and_prepare_initializes_once(self):
        docker = Docker()
        self.assertEqual(guard.prepare(docker, check_only=True), "fresh")
        self.assertEqual(docker.mutations(), [])
        self.assertEqual(guard.prepare(docker), "fresh")
        self.assertEqual(docker.mutations(), [
            CREATE, INIT, VALIDATE])
        docker.calls.clear()
        self.assertEqual(guard.prepare(docker), "existing")
        self.assertEqual(docker.mutations(), [VALIDATE])

    def test_each_volume_loss_and_all_secret_loss_refuse_before_mutation(self):
        for missing in [{name} for name in REQUIRED] + [set(MOUNTS), {"pgdata", "evidence"}]:
            docker = Docker()
            docker.complete()
            for name in missing:
                docker.volumes.pop(f"{PROJECT}_{name}")
            before = copy.deepcopy(docker.volumes)
            for check in (False, True):
                with self.assertRaisesRegex(guard.GuardError, "Incomplete project volumes"):
                    guard.prepare(docker, check_only=check)
            self.assertEqual(docker.mutations(), [])
            self.assertEqual(docker.volumes, before)

    def test_even_complete_volume_objects_never_authorize_reinitialization(self):
        docker = Docker()
        docker.complete()
        docker.fail_validation = True
        with self.assertRaises(subprocess.CalledProcessError):
            guard.prepare(docker)
        self.assertEqual(docker.mutations(), [VALIDATE])

    def test_foreign_volume_and_residual_project_refuse(self):
        for residual in ("containers", "networks"):
            docker = Docker()
            setattr(docker, residual, b"synthetic")
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])
        for defect in ("foreign-label", "foreign-driver", "foreign-options", "unknown-volume",
                       "foreign-scope", "foreign-key-label", "foreign-name", "labeled-alias"):
            docker = Docker()
            docker.complete()
            name = f"{PROJECT}_pgdata"
            if defect == "foreign-label":
                docker.volumes[name]["Labels"]["com.docker.compose.project"] = "other"
            elif defect == "foreign-driver":
                docker.volumes[name]["Driver"] = "remote"
            elif defect == "foreign-options":
                docker.volumes[name]["Options"] = {"device": "other"}
            elif defect == "foreign-scope":
                docker.volumes[name]["Scope"] = "global"
            elif defect == "foreign-key-label":
                docker.volumes[name]["Labels"]["com.docker.compose.volume"] = "evidence"
            elif defect == "foreign-name":
                docker.volumes[name]["Name"] = "other"
            elif defect == "labeled-alias":
                docker.volumes["unrelated"] = copy.deepcopy(docker.volumes[name])
            else:
                docker.create("unexpected")
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])

    def test_effective_config_rejects_external_and_changed_provision_boundary(self):
        with self.assertRaises(guard.GuardError):
            guard.configured_project(config("bad/project"))
        for change in (
            lambda value: value["volumes"]["pgdata"].update(external=True),
            lambda value: value["volumes"]["keys"].update(name="shared"),
            lambda value: value["volumes"]["keys"].update(driver_opts={"device": "other"}),
            lambda value: value["volumes"]["keys"].update(driver="remote"),
            lambda value: value["volumes"].pop("evidence"),
            lambda value: value["services"]["provision"].update(network_mode="host"),
            lambda value: value["services"]["provision"].update(command=["node", "other"]),
            lambda value: value["services"]["provision"].update(privileged=True),
            lambda value: value["services"]["provision"].update(read_only=False),
            lambda value: value["services"]["provision"].update(cap_drop=[]),
            lambda value: value["services"]["provision"].update(image="other"),
            lambda value: value["services"]["provision"].update(pull_policy="always"),
            lambda value: value["services"]["provision"].update(security_opt=["seccomp:unconfined"]),
            lambda value: value["services"]["provision"].update(cap_add=["SYS_ADMIN"]),
            lambda value: value["services"]["provision"].update(user="0"),
            lambda value: value["services"]["provision"].update(entrypoint=["other"]),
            lambda value: value["services"]["provision"].update(environment={"NODE_OPTIONS": "other"}),
            lambda value: value["services"]["provision"].update(env_file=["other"]),
            lambda value: value["services"]["provision"].update(volumes_from=["other"]),
            lambda value: value["services"]["provision"].update(pid="host"),
            lambda value: value["services"]["provision"].update(ipc="host"),
            lambda value: value["services"]["provision"].update(userns_mode="host"),
            lambda value: value["services"]["provision"].update(devices=["other"]),
            lambda value: value["services"]["provision"].update(device_cgroup_rules=["other"]),
            lambda value: value["services"]["provision"].update(ports=["other"]),
            lambda value: value["services"]["provision"]["volumes"][0].update(type="bind"),
            lambda value: value["services"]["provision"]["volumes"][0].update(read_only=True),
            lambda value: value["services"]["provision"]["volumes"][0].update(target="/other"),
            lambda value: value["services"]["provision"]["volumes"].append(
                copy.deepcopy(value["services"]["provision"]["volumes"][0])),
        ):
            docker = Docker()
            change(docker.config)
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])
        project = "ucap-ldap-00000000-0000-4000-8000-000000000000"
        with patch.dict(os.environ, {"UCAP_PORT": "0"}):
            self.assertEqual(guard.configured_project(config(project, {"directory-ca"}))[0], project)
        with patch.dict(os.environ, {"UCAP_PORT": "3710"}):
            with self.assertRaises(guard.GuardError):
                guard.configured_project(config(project, {"directory-ca"}))

    def test_name_and_label_discovery_both_required(self):
        for named in (True, False):
            docker = Docker()
            docker.complete()
            if named:
                docker.create("unexpected")
                docker.volumes[f"{PROJECT}_unexpected"]["Labels"]["com.docker.compose.project"] = "foreign"
            else:
                docker.volumes["different-name"] = copy.deepcopy(docker.volumes[f"{PROJECT}_pgdata"])
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])

    def test_invalid_inspection_or_unexpected_image_never_mutates(self):
        for rows in ([], {}, "duplicate"):
            docker = Docker()
            docker.complete()
            docker.inspect_override = rows
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])
        for image in (b"0", b"", b"root", b"1000:1000"):
            docker = Docker()
            docker.image_user = image
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])

    def test_rechecks_after_create_and_before_validate(self):
        for stage in ("after_create", "after_init"):
            docker = Docker()
            def change():
                docker.volumes.pop(f"{PROJECT}_keys")
            setattr(docker, stage, change)
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [CREATE] if stage == "after_create" else [CREATE, INIT])

    def test_local_daemon_requires_rootless_seccomp(self):
        for options in ([], ["name=rootless"], ["name=seccomp,profile=builtin"], {"other": True},
                        ["name=rootless", "name=seccomp,profile=unconfined"]):
            with patch.object(guard.launcher, "select_local_docker", return_value="synthetic"), \
                    patch.object(guard.launcher, "docker", return_value=json.dumps(options).encode()):
                with self.assertRaises(guard.GuardError):
                    guard.select_local()
        with patch.object(guard.launcher, "select_local_docker", return_value="synthetic") as select, \
                patch.object(guard.launcher, "docker",
                             return_value=b'["name=rootless","name=seccomp,profile=builtin"]') as invoke:
            self.assertIs(guard.select_local(), invoke)
            select.assert_called_once_with()
            invoke.assert_called_once_with("info", "--format", "{{json .SecurityOptions}}")


if __name__ == "__main__":
    unittest.main()
