"""Trusted WSL operator command. Nothing from the request selects executable code."""

import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import signal
import stat
import subprocess
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import git_source


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'contracts/fixtures.json'
DOCKER = None
DOCKER_CLI = '/usr/bin/docker'
IMAGE = 'ucap-evaluator:1a'
PROCEDURES = {'container-user', 'lock-consistency'}
OUTCOMES = {'verified', 'failed', 'insufficient', 'unsupported'}
INPUTS = ('Dockerfile', 'package-lock.json', 'package.json')
AI_FIXTURES = ('ai-good', 'ai-bad')
AI_FILES = ('agent.json', 'skill.json', 'mcp.json')
AI_PROCEDURES = {'agent-tools', 'skill-permissions', 'mcp-transport'}
LIMIT = 1024 * 1024
DEADLINE = 120
HEARTBEAT = 10


class Refused(Exception):
    """Never expose raw exceptions or a sandbox diagnostic to callers."""


def require(value):
    if not value:
        raise Refused()


def unique(entries):
    result = dict(entries)
    require(len(result) == len(entries))
    return result


def decode(raw):
    return json.loads(raw.decode('utf-8'), object_pairs_hook=unique)


def fields(value, *expected):
    require(type(value) is dict and set(value) == set(expected))


def validate(raw, fixture_name=None):
    message = decode(raw)
    fields(message, 'version', 'observations')
    require(type(message['version']) is int and message['version'] == 1)
    observations = message['observations']
    remaining = (AI_PROCEDURES if fixture_name in AI_FIXTURES else PROCEDURES).copy()
    require(type(observations) is list and len(observations) == len(remaining))
    for observation in observations:
        fields(observation, 'procedure', 'outcome', 'detail')
        require(observation['procedure'] in remaining)
        remaining.remove(observation['procedure'])
        require(observation['outcome'] in OUTCOMES)
        detail = observation['detail']
        require(isinstance(detail, str) and re.fullmatch(r'[ -~]{1,512}', detail) and detail.strip())
    return message


def mount_id(fd):
    for line in Path(f'/proc/self/fdinfo/{fd}').read_text().splitlines():
        if line.startswith('mnt_id:'):
            return int(line.split()[1])
    raise Refused()


@contextlib.contextmanager
def opened(path, flags, parent=None):
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def read_file(parent, name):
    # No scripts, decoders, archive readers or links. Read at most the configured cap.
    require(name in (*INPUTS, *AI_FILES, 'attestation.json'))
    before = os.stat(name, dir_fd=parent, follow_symlinks=False)
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= LIMIT)
    with opened(name, os.O_RDONLY | os.O_NONBLOCK, parent) as fd:
        require(mount_id(fd) == mount_id(parent))
        require(os.path.samestat(before, os.fstat(fd)))
        data = bytearray()
        while len(data) <= LIMIT:
            block = os.read(fd, min(65536, LIMIT + 1 - len(data)))
            if not block:
                break
            data.extend(block)
        after = os.fstat(fd)
        require(after.st_nlink == 1 and before.st_size == len(data) == after.st_size)
        require(before.st_ctime_ns == after.st_ctime_ns)
        return bytes(data).replace(b'\r\n', b'\n')


def fixture(name, root=ROOT):
    if name in git_source.FIXTURES:
        return git_source.read(root, git_source.descriptor(root, name), name)
    require(name in (*AI_FIXTURES, 'good', 'bad', 'incomplete', 'unsupported', 'contradictory', 'ucap'))
    directories = () if name == 'ucap' else ('tests', 'fixtures', name)
    names = ('package.json',) if name == 'incomplete' else INPUTS
    if name in AI_FIXTURES:
        names = AI_FILES
    if name == 'contradictory':
        names += ('attestation.json',)

    with contextlib.ExitStack() as stack:
        def enter(component, parent=None):
            fd = stack.enter_context(opened(component, os.O_RDONLY | os.O_DIRECTORY, parent))
            if parent is not None:
                require(mount_id(fd) == mount_id(parent))
            return fd

        parent = enter(root)
        for component in directories:
            parent = enter(component, parent)
        if directories:
            require(set(os.listdir(parent)) == set(names))
        data = {}
        for filename in sorted(names):
            base = enter('deploy', parent) if name == 'ucap' and filename == 'Dockerfile' else parent
            data[filename] = read_file(base, filename)
        return data


def digest(data):
    pairs = [[name, hashlib.sha256(data[name]).hexdigest()] for name in sorted(data)]
    return hashlib.sha256(json.dumps(pairs, separators=(',', ':')).encode()).hexdigest()


def source_digest(name, data, root=ROOT):
    return (git_source.snapshot_digest(git_source.descriptor(root, name), data)
            if name in git_source.FIXTURES else digest(data))


def prepare(job, path, root=ROOT):
    name = job['fixture']
    catalog = decode((root / 'contracts/fixtures.json').read_bytes())
    require(name in catalog and catalog[name] == job['snapshotDigest'])
    data = fixture(name, root)
    require(source_digest(name, data, root) == catalog[name])
    path.mkdir()
    path.chmod(0o755)
    for filename, value in data.items():
        with (path / filename).open('xb') as out:
            out.write(value)
        (path / filename).chmod(0o444)
    path.chmod(0o555)
    require(source_digest(name, {f.name: f.read_bytes() for f in path.iterdir()}, root) == job['snapshotDigest'])


def local_socket(path):
    require(path.is_absolute())
    # Resolve once to a regular local pathname; refuse symlink/socket drift
    # when a later command checks the already selected canonical path.
    info = path.lstat()
    parent = path.parent.stat()
    require(stat.S_ISSOCK(info.st_mode) and info.st_uid == os.getuid())
    require(parent.st_uid == os.getuid() and not parent.st_mode & 0o022)
    return path


def docker_environment():
    return {key: value for key, value in os.environ.items()
            if key not in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS',
                           'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH')}


def select_local_docker():
    require(os.getuid() != 0)
    require(not any(os.getenv(key) for key in
                    ('DOCKER_HOST', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH')))
    require(os.getenv('DOCKER_CONTEXT', 'rootless') == 'rootless')
    # Inspection of the local context metadata does not contact its daemon.
    endpoint = subprocess.run(
        [DOCKER_CLI, 'context', 'inspect', 'rootless', '--format', '{{.Endpoints.docker.Host}}'],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        cwd=ROOT, env=docker_environment(), timeout=5, check=True,
    ).stdout.decode('utf-8').strip()
    require(endpoint.startswith('unix:///'))
    path = local_socket(Path(endpoint.removeprefix('unix://')).resolve(strict=True))
    return [DOCKER_CLI, '--host', f'unix://{path}']


def docker_command():
    require(DOCKER is not None)
    endpoint = DOCKER[2]
    require(endpoint.startswith('unix:///'))
    local_socket(Path(endpoint.removeprefix('unix://')))
    return DOCKER


def docker(*arguments, payload=None, timeout=10):
    # Trusted control commands only. Sandbox streams go through bounded_capture.
    return subprocess.run(
        [*docker_command(), *arguments], input=json.dumps(payload).encode() if payload else b'',
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=ROOT, check=True,
        env=docker_environment(), timeout=timeout,
    ).stdout


def worker(command, payload=None):
    require(command in ('claim', 'heartbeat', 'finish', 'runner-status'))
    return docker('compose', '-f', 'compose.yaml', 'exec', '-T', 'worker',
                  'node', f'apps/worker/dist/{command}.js', payload=payload,
                  timeout=5 if command in ('heartbeat', 'runner-status') else 15)


def runtime(*, require_pin=False):
    global DOCKER
    DOCKER = None
    DOCKER = select_local_docker()
    for attempt in range(20):
        try:
            info = decode(docker('info', '--format', '{{json .}}'))
            break
        except subprocess.CalledProcessError:
            if attempt == 19:
                raise
            time.sleep(1)
    require(info['OSType'] == 'linux' and info['CgroupDriver'] == 'systemd')
    require(str(info['CgroupVersion']) == '2')
    require({'name=rootless', 'name=seccomp,profile=builtin'} <= set(info['SecurityOptions']))
    image, = decode(docker('image', 'inspect', IMAGE))
    require(re.fullmatch(r'sha256:[a-f0-9]{64}', image['Id']))
    require(not image['Config'].get('Volumes'))
    require(all(v.split('=', 1)[0] in ('PATH', 'NODE_VERSION') for v in image['Config']['Env']))
    if require_pin:
        require(image['Id'] == (ROOT / '.local/evaluator.id').read_text().strip())
    return image['Id']


def options(name, path, image):
    return [
        *docker_command(), 'run', '--name', name, '--rm', '--pull', 'never', '--log-driver', 'none',
        '--user', '65532:65532', '--network', 'none', '--ipc', 'none', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges=true', '--read-only',
        '--cpus', '0.5', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '64',
        '--ulimit', 'nofile=128:128', '--ulimit', 'core=0:0',
        '--mount', f'type=bind,src={path},dst=/snapshot,readonly,bind-recursive=disabled',
        '--tmpfs', '/out:rw,noexec,nosuid,nodev,size=65536,uid=65532,gid=65532,mode=0700',
        '--workdir', '/out', '--init', '--entrypoint', '/usr/bin/timeout',
        image, '-s', 'KILL', str(DEADLINE), '/usr/local/bin/node', '/app/evaluate.mjs',
    ]


def bounded_capture(command, heartbeat):
    deadline = time.monotonic() + DEADLINE
    renewal = time.monotonic() + HEARTBEAT
    output = bytearray()
    errors = 0
    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=docker_environment()) as proc, selectors.DefaultSelector() as selector:
        try:
            selector.register(proc.stdout, selectors.EVENT_READ)
            selector.register(proc.stderr, selectors.EVENT_READ)
            while selector.get_map() or proc.poll() is None:
                now = time.monotonic()
                require(now < deadline)
                if now >= renewal:
                    require(heartbeat())
                    renewal = now + HEARTBEAT
                for key, _ in selector.select(min(0.2, deadline - now, renewal - now)):
                    block = os.read(key.fd, 4096)
                    if not block:
                        selector.unregister(key.fileobj)
                    elif key.fileobj is proc.stdout:
                        output.extend(block)
                        require(len(output) <= 65536)
                    else:
                        errors += len(block)
                        require(errors <= 8192)
            require(proc.returncode == 0 and time.monotonic() < deadline)
            return bytes(output)
        finally:
            if proc.poll() is None:
                proc.kill()


def cleanup(directory):
    # Only clean a private, recorded attempt after proving its container has stopped.
    require(re.fullmatch(r'ucap-static-[a-f0-9]{32}', directory.name))
    require(directory.is_dir() and not directory.is_symlink())
    name = directory.name

    def running():
        return docker('ps', '-aq', '--filter', f'name=^/{name}$').strip()

    if running():
        docker('rm', '-f', name)
        require(not running())
    path = directory / 'input'
    if path.exists():
        require(path.is_dir() and not path.is_symlink())
        path.chmod(0o700)
        for child in path.iterdir():
            child.unlink()
        path.rmdir()
    directory.rmdir()


@contextlib.contextmanager
def slot():
    # Two operator launches may overlap. A crash releases flock for safe reconciliation.
    root = Path.home() / '.ucap-run'
    for directory in (root, root / '0', root / '1'):
        directory.mkdir(mode=0o700, exist_ok=True)
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid())
        require(stat.S_IMODE(info.st_mode) == 0o700)
    for directory in (root / '0', root / '1'):
        with opened(directory, os.O_RDONLY | os.O_DIRECTORY) as fd:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                continue
            for prior in directory.iterdir():
                cleanup(prior)
            yield directory
            return
    raise Refused()


def evaluate(image, job, directory, heartbeat):
    attempt = directory / ('ucap-static-' + uuid.uuid4().hex)
    attempt.mkdir(mode=0o700)
    try:
        prepare(job, attempt / 'input')
        return validate(bounded_capture(options(attempt.name, attempt / 'input', image), heartbeat), job['fixture'])
    finally:
        cleanup(attempt)


def runner_status(identifier, state):
    require(decode(worker('runner-status', {'id': identifier, 'state': state})) == {'status': 'ok'})


def dispatch(identifier=None):
    image = runtime(require_pin=True)
    with slot() as directory:
        if identifier is not None:
            runner_status(identifier, 'ready')
        job = decode(worker('claim'))
        if job is None:
            return False
        fields(job, 'jobId', 'fence', 'snapshotDigest', 'fixture')
        identity = {field: job[field] for field in ('jobId', 'fence')}
        for value in identity.values():
            require(str(uuid.UUID(value)) == value)

        def heartbeat():
            active = decode(worker('heartbeat', identity)).get('active') is True
            if active and identifier is not None:
                runner_status(identifier, 'busy')
            return active

        try:
            if identifier is not None:
                runner_status(identifier, 'busy')
            result = evaluate(image, job, directory, heartbeat)
        except (Exception, KeyboardInterrupt):
            worker('finish', {**identity, 'error': 'SANDBOX_FAILED'})
            raise
        worker('finish', {**identity, 'imageId': image, 'result': result})
        print('Assessment submitted', flush=True)
        return True


def serve():
    # Each supervised process has a distinct status lease, separate from jobs.
    # Only an actual local runtime, staging slot and dependency probe renew it.
    identifier = str(uuid.uuid4())
    delay = 2
    print('Dispatcher started', flush=True)
    try:
        while True:
            try:
                processed = dispatch(identifier)
            except Exception:
                try:
                    runner_status(identifier, 'unavailable')
                except Exception:
                    pass  # A disconnected worker cannot renew the status lease.
                print('Assessment dispatch unavailable; retrying', file=sys.stderr, flush=True)
                time.sleep(delay)
                delay = min(delay * 2, 30)
            else:
                delay = 2
                if not processed:
                    time.sleep(delay)
    finally:
        try:
            runner_status(identifier, 'stopped')
        except Exception:
            pass  # A killed or disconnected process expires instead.


if __name__ == '__main__':
    def interrupted(*_):
        raise KeyboardInterrupt()

    signal.signal(signal.SIGTERM, interrupted)
    if sys.argv[1:] == ['--serve']:
        try:
            serve()
        except KeyboardInterrupt:
            print('Dispatcher stopped', flush=True)
    elif not sys.argv[1:]:
        try:
            if not dispatch():
                print('No eligible job')
        except (Exception, KeyboardInterrupt):
            sys.exit('Assessment dispatch failed. Review the operation status.')
    else:
        sys.exit('Usage: scripts/assess.sh [--serve]')
