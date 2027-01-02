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


def config(project=PROJECT, extra=()):
    return {"name": project, "volumes": {name: {"name": f"{project}_{name}"}
                                        for name in guard.REQUIRED | set(extra)},
            "services": {"provision": {
                "command": ["node", "deploy/provision.mjs"], "image": "ucap-local:1a",
                "pull_policy": "never", "network_mode": "none", "read_only": True,
                "cap_drop": ["ALL"], "volumes": [{"type": "volume", "source": name, "target": target}
                                                  for name, target in guard.MOUNTS.items()]}}}


class Docker:
    def __init__(self):
        self.config = config()
        self.calls = []
        self.volumes = {}
        self.containers = b""
        self.networks = b""
        self.fail_validation = False

    def create(self, key):
        name = f"{PROJECT}_{key}"
        self.volumes[name] = {"Name": name, "Driver": "local", "Scope": "local",
                              "Labels": {"com.docker.compose.project": PROJECT,
                                         "com.docker.compose.volume": key}}

    def complete(self):
        for key in guard.REQUIRED:
            self.create(key)

    def __call__(self, *args, **_kwargs):
        self.calls.append(args)
        if args[:2] == ("compose", "config"):
            return json.dumps(self.config).encode()
        if args[:2] == ("volume", "ls"):
            return "\n".join(self.volumes).encode()
        if args[:2] == ("volume", "inspect"):
            return json.dumps([self.volumes[args[2]]]).encode()
        if args[:2] == ("ps", "-aq"):
            return self.containers
        if args[:2] == ("network", "ls"):
            return self.networks
        if args[:2] == ("image", "inspect"):
            return b"1000"
        if args[:2] == ("compose", "create"):
            self.complete()
            return b""
        if list(args) == guard.INIT:
            return b""
        if list(args) == guard.VALIDATE:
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
            ["compose", "create", "--no-build", "db", "worker", "api"], guard.INIT, guard.VALIDATE])
        docker.calls.clear()
        self.assertEqual(guard.prepare(docker), "existing")
        self.assertEqual(docker.mutations(), [guard.VALIDATE])

    def test_each_volume_loss_and_all_secret_loss_refuse_before_mutation(self):
        for missing in [{name} for name in guard.REQUIRED] + [set(guard.MOUNTS), {"pgdata", "evidence"}]:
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
        self.assertEqual(docker.mutations(), [guard.VALIDATE])

    def test_foreign_volume_and_residual_project_refuse(self):
        for residual in ("containers", "networks"):
            docker = Docker()
            setattr(docker, residual, b"synthetic")
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])
        for defect in ("foreign-label", "foreign-driver", "foreign-options", "unknown-volume"):
            docker = Docker()
            docker.complete()
            name = f"{PROJECT}_pgdata"
            if defect == "foreign-label":
                docker.volumes[name]["Labels"]["com.docker.compose.project"] = "other"
            elif defect == "foreign-driver":
                docker.volumes[name]["Driver"] = "remote"
            elif defect == "foreign-options":
                docker.volumes[name]["Options"] = {"device": "other"}
            else:
                docker.create("unexpected")
            with self.assertRaises(guard.GuardError):
                guard.prepare(docker)
            self.assertEqual(docker.mutations(), [])

    def test_effective_config_rejects_external_and_changed_provision_boundary(self):
        for change in (
            lambda value: value.update(name="bad/project"),
            lambda value: value["volumes"]["pgdata"].update(external=True),
            lambda value: value["volumes"]["keys"].update(name="shared"),
            lambda value: value["volumes"]["keys"].update(driver_opts={"device": "other"}),
            lambda value: value["volumes"].pop("evidence"),
            lambda value: value["services"]["provision"].update(network_mode="host"),
            lambda value: value["services"]["provision"].update(command=["node", "other"]),
            lambda value: value["services"]["provision"].update(privileged=True),
            lambda value: value["services"]["provision"]["volumes"][0].update(type="bind"),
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


if __name__ == "__main__":
    unittest.main()
