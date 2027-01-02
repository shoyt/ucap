"""WSL-side negative tests. They never claim work or contact the Compose deployment."""
import json
import os
import stat
import subprocess
from types import SimpleNamespace
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import launcher
import git_source


class Staging(unittest.TestCase):
    def test_pinned_snapshots(self):
        for name, expected in launcher.decode(launcher.CATALOG.read_bytes()).items():
            with self.subTest(fixture=name), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / 'fixture'
                root = launcher.ROOT
                if name in git_source.FIXTURES:
                    root = Path(tmp) / 'repository'
                    root.mkdir()
                    (root / 'contracts').mkdir()
                    for filename in ('fixtures.json', 'repository-sources.json'):
                        (root / 'contracts' / filename).write_bytes((launcher.ROOT / 'contracts' / filename).read_bytes())
                    git_source.provision(root, git_source.descriptor(root, name), launcher.fixture(name.removeprefix('git-')), name)
                launcher.prepare({'fixture':name,'snapshotDigest':expected}, path, root)
                self.assertEqual(launcher.source_digest(name, launcher.fixture(name, root), root), expected)
                path.chmod(0o700)

    def test_scope(self):
        for name in ('', '..', '../good', '/tmp', 'ucap/../bad', 'GOOD', 'good.zip', 'good'):
            with self.subTest(fixture=name), self.assertRaises(launcher.Refused):
                launcher.prepare({'fixture':name,'snapshotDigest':'0'*64}, None)

    def test_file_types_and_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture = root / 'tests/fixtures/incomplete'
            fixture.mkdir(parents=True)
            sample = fixture / 'package.json'
            other = root / 'other'
            other.write_text('{}')
            for action in (lambda: sample.symlink_to(other),
                           lambda: sample.hardlink_to(other),
                           lambda: os.mkfifo(sample),
                           lambda: sample.write_bytes(b'a' * (launcher.LIMIT + 1))):
                action()
                with self.assertRaises(launcher.Refused):
                    launcher.fixture('incomplete', root)
                sample.unlink()
            sample.write_text('{}')
            (fixture / 'extra.zip').touch()
            with self.assertRaises(launcher.Refused):
                launcher.fixture('incomplete', root)
            sample.unlink()
            (fixture / 'extra.zip').unlink()
            fixture.rmdir()
            fixture.symlink_to(root)
            with self.assertRaises(OSError):
                launcher.fixture('incomplete', root)


class Transport(unittest.TestCase):
    def test_evaluator_contract(self):
        cases = json.loads(Path(__file__).with_name("evaluator-cases.json").read_text())
        for case in cases:
            with self.subTest(name=case["name"]):
                raw = json.dumps(case["result"]).encode()
                if case["valid"]:
                    self.assertEqual(launcher.validate(raw), case["result"])
                else:
                    with self.assertRaises(launcher.Refused):
                        launcher.validate(raw)

    def test_ai_scope(self):
        observations = [dict(procedure=p, outcome="failed", detail="Synthetic")
                        for p in sorted(launcher.AI_PROCEDURES)]
        raw = json.dumps(dict(version=1, observations=observations)).encode()
        self.assertEqual(launcher.validate(raw, "ai-good")["observations"], observations)
        with self.assertRaises(launcher.Refused):
            launcher.validate(raw, "good")
        observations[0]["procedure"] = "container-user"
        with self.assertRaises(launcher.Refused):
            launcher.validate(json.dumps(dict(version=1, observations=observations)).encode(), "ai-bad")

    def test_reject_bad_messages(self):
        obs = {'procedure':'container-user', 'outcome':'verified', 'detail':'text'}
        for bad in [b'\xff', b'{}', b'{"version":1,"version":1}', b'{']:
            with self.assertRaises((ValueError, launcher.Refused)):
                launcher.validate(bad)
        for extra in ({}, {'procedure':'injected'}, {'procedure':'lock-consistency','unknown':1},
                      {'procedure':'lock-consistency','detail':'a'*513},
                      {'procedure':'lock-consistency','detail':'\n'},
                      {'procedure':'lock-consistency','outcome':'accepted'}):
            raw = json.dumps({'version':1, 'observations':[obs,{**obs,**extra}]}).encode()
            with self.assertRaises(launcher.Refused):
                launcher.validate(raw)

    def test_boundaries(self):
        for code in ('import sys;sys.stdout.write("x"*65537)',
                     'import sys;sys.stderr.write("x"*8193)',
                     'import sys;sys.exit(9)'):
            with self.assertRaises(launcher.Refused):
                launcher.bounded_capture([sys.executable,'-I','-c',code], lambda: True)

    def test_timeout_and_lease_loss(self):
        for limit, renewal in ((0.3,10), (10,0.2)):
            with patch.object(launcher,'DEADLINE',limit), patch.object(launcher,'HEARTBEAT',renewal):
                with self.assertRaises(launcher.Refused):
                    launcher.bounded_capture(['/usr/bin/sleep','30'], lambda: False)

    def test_local_endpoint_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'docker.sock'
            path.touch()
            socket_info = SimpleNamespace(st_mode=stat.S_IFSOCK | 0o600, st_uid=os.getuid())
            endpoint = ('unix://' + str(path)).encode()
            with patch.dict(os.environ, {}, clear=True), \
                 patch.object(launcher.subprocess, 'run') as run, \
                 patch.object(Path, 'lstat', return_value=socket_info):
                run.return_value.stdout = endpoint
                command = launcher.select_local_docker()
                self.assertEqual(command, [launcher.DOCKER_CLI, '--host', endpoint.decode()])
                with patch.object(launcher, 'DOCKER', command):
                    self.assertEqual(launcher.docker_command(), command)
                self.assertEqual(run.call_args.args[0][1:4], ['context', 'inspect', 'rootless'])
                for unsafe in (b'ssh://example.invalid', b'tcp://example.invalid:2375',
                               b'unix:///missing/socket', b'unix://relative'):
                    run.return_value.stdout = unsafe
                    with self.assertRaises((launcher.Refused, OSError)):
                        launcher.select_local_docker()
                run.return_value.stdout = endpoint
                with patch.object(launcher.os, 'getuid', return_value=os.getuid() + 1), \
                     self.assertRaises(launcher.Refused):
                    launcher.select_local_docker()
                run.reset_mock()
                with patch.dict(os.environ, {'DOCKER_HOST': 'tcp://example.invalid'}), \
                     self.assertRaises(launcher.Refused):
                    launcher.select_local_docker()
                run.assert_not_called()
                socket_info.st_mode = stat.S_IFREG | 0o600
                with patch.object(launcher, 'DOCKER', command), self.assertRaises(launcher.Refused):
                    launcher.docker_command()

    def test_wrong_runtime(self):
        for info in [{'OSType':'windows'}, {'OSType':'linux','CgroupDriver':'none'},
                     {'OSType':'linux','CgroupDriver':'systemd','CgroupVersion':'2','SecurityOptions':[]}]:
            with patch.object(launcher, 'select_local_docker', return_value=['synthetic']), \
                 patch.object(launcher, 'DOCKER', None), \
                 patch.object(launcher,'docker',return_value=json.dumps(info).encode()):
                with self.assertRaises(launcher.Refused):
                    launcher.runtime()


class Operator(unittest.TestCase):
    def test_isolated_entrypoint_resolves_trusted_module(self):
        run = subprocess.run([sys.executable, '-I', '-B', str(launcher.ROOT / 'scripts/launcher.py'),
                              '--invalid'], capture_output=True, check=False, timeout=5)
        self.assertEqual(run.returncode, 1)
        self.assertEqual(run.stderr.strip(), b'Usage: scripts/assess.sh [--serve]')

    def test_refuse_missing_image_before_claim(self):
        with patch.object(launcher, 'runtime', side_effect=launcher.Refused), \
             patch.object(launcher, 'worker') as worker, self.assertRaises(launcher.Refused):
            launcher.dispatch()
        worker.assert_not_called()

    def test_lease_rejection_withholds_output(self):
        job = {'jobId': str(launcher.uuid.uuid4()), 'fence': str(launcher.uuid.uuid4()),
               'fixture':'good', 'snapshotDigest':'0' * 64}
        calls = []

        def worker(command, payload=None):
            calls.append((command, payload))
            return json.dumps(job if command == 'claim' else {'active': False}).encode()

        def evaluate(image, message, directory, heartbeat):
            launcher.require(heartbeat())

        with tempfile.TemporaryDirectory() as root, patch.object(Path, 'home', return_value=Path(root)), \
             patch.object(launcher, 'runtime', return_value='synthetic'), \
             patch.object(launcher, 'worker', side_effect=worker), \
             patch.object(launcher, 'evaluate', side_effect=evaluate), self.assertRaises(launcher.Refused):
            launcher.dispatch()

        lease = {'jobId': job['jobId'], 'fence': job['fence']}
        self.assertEqual(calls, [('claim', None), ('heartbeat', lease),
                                 ('finish', {**lease, 'error': 'SANDBOX_FAILED'})])

    def test_idle_dispatch(self):
        with tempfile.TemporaryDirectory() as root, patch.object(Path, 'home', return_value=Path(root)), \
             patch.object(launcher, 'runtime', return_value='synthetic'), \
             patch.object(launcher, 'worker', return_value=b'null') as worker:
            self.assertIs(launcher.dispatch(), False)
            worker.assert_called_once_with('claim')

    def test_dispatcher_drains_and_backs_off(self):
        failures = [launcher.Refused() for _ in range(6)]
        with patch.object(launcher, 'runner_status') as status, \
             patch.object(launcher, 'dispatch', side_effect=[
                False, True, *failures, True, launcher.Refused(), KeyboardInterrupt
        ]) as dispatch, patch.object(launcher.time, 'sleep') as sleep, \
             patch('builtins.print'), self.assertRaises(KeyboardInterrupt):
            launcher.serve()
        self.assertEqual(dispatch.call_count, 11)
        runner, = dispatch.call_args.args
        self.assertEqual([call.args for call in status.call_args_list],
                         [(runner, 'unavailable')] * 7 + [(runner, 'stopped')])
        self.assertTrue(all(call.args == (runner,) for call in dispatch.call_args_list))
        self.assertEqual([call.args for call in sleep.call_args_list],
                         [(2,), (2,), (4,), (8,), (16,), (30,), (30,), (2,)])

    def test_concurrency_and_stale_attempt(self):
        with tempfile.TemporaryDirectory() as root, patch.object(Path, 'home', return_value=Path(root)):
            with launcher.slot() as first, launcher.slot() as second:
                self.assertNotEqual(first, second)
                with self.assertRaises(launcher.Refused), launcher.slot():
                    self.fail('Third dispatch should be denied')
                prior = first / ('ucap-static-' + 'a' * 32)
                prior.mkdir()
                (prior / 'input').mkdir()
                (prior / 'input' / 'canary').touch()
            with patch.object(launcher, 'docker', return_value=b'still-running'), \
                 self.assertRaises(launcher.Refused), launcher.slot():
                self.fail('Slot reused before termination was confirmed')
            self.assertTrue(prior.exists())
            with patch.object(launcher, 'docker', return_value=b''), launcher.slot():
                self.assertFalse(prior.exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
