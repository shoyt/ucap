"""Repeat the ADR-001 canary and timeout checks with the real launch restrictions."""
from pathlib import Path
import subprocess
import sys
import time
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import launcher

# Trusted fixed program only. The probe never sees a work product or job payload.
PROBE = r"""
const fs = require('node:fs')
const assert = require('node:assert/strict')
const read = file => fs.readFileSync(file, 'utf8').trim()
assert.equal(process.getuid(), 65532)
assert.equal(process.getgid(), 65532)
assert.equal(read('/snapshot/canary'), 'synthetic')
assert.throws(() => fs.writeFileSync('/snapshot/canary', 'bad'), {code: 'EROFS'})
assert.throws(() => fs.writeFileSync('/tmp/probe', 'bad'), {code: 'EROFS'})
assert.deepEqual(fs.readdirSync('/sys/class/net'), ['lo'])
for (const p of ['/run/secrets', '/var/run/docker.sock', '/run/user/1000/docker.sock', '/dev/shm'])
  assert.equal(fs.existsSync(p), false)
assert.equal(process.env.UCAP_CANARY, undefined)
const status = read('/proc/self/status')
assert.match(status, /^CapEff:\s+0+$/m)
assert.match(status, /^NoNewPrivs:\s+1$/m)
assert.match(status, /^Seccomp:\s+2$/m)
for (const [file, expected] of [
  ['cpu.max', '50000 100000'], ['memory.max', '268435456'],
  ['memory.swap.max', '0'], ['pids.max', '64']
]) assert.equal(read('/sys/fs/cgroup/' + file), expected)
assert.equal(fs.statfsSync('/out').blocks * fs.statfsSync('/out').bsize, 65536)
fs.writeFileSync('check', 'synthetic', {mode: 0o700})
assert.equal(require('node:child_process').spawnSync('/out/check').error.code, 'EACCES')
assert.throws(() => fs.writeFileSync('huge', Buffer.alloc(65537)), {code: 'ENOSPC'})
console.log(process.version, 'isolation checks passed')
"""


def verify(image, attempt):
    path = attempt / 'input'
    path.mkdir()
    canary = path / 'canary'
    canary.write_bytes(b'synthetic')
    canary.chmod(0o444)
    path.chmod(0o555)
    command = launcher.options(attempt.name, path, image)
    # Keep the production entrypoint, signal and resource limits. Replace only
    # the duration and program in the test process, never in the launcher.
    launcher.require(command[-5:] == [
        '-s', 'KILL', str(launcher.DEADLINE), '/usr/local/bin/node', '/app/evaluate.mjs',
    ])
    base = command[:-3]
    subprocess.run([*base, '10', '/usr/local/bin/node', '-e', PROBE],
                   stdin=subprocess.DEVNULL, check=True, timeout=20,
                   env={**launcher.docker_environment(), 'UCAP_CANARY': 'synthetic'})
    launcher.require(canary.read_bytes() == b'synthetic')
    started = time.monotonic()
    result = subprocess.run([*base, '1', '/bin/sleep', '30'],
                            stdin=subprocess.DEVNULL, timeout=15, env=launcher.docker_environment())
    elapsed = time.monotonic() - started
    launcher.require(result.returncode == 137 and 1 <= elapsed < 15)
    launcher.require(not launcher.docker(
        'ps', '-aq', '--filter', f'name=^/{attempt.name}$').strip())
    print(f'PASS deadline exit=137 elapsed={elapsed:.2f}s, container removed')


if __name__ == '__main__':
    image = launcher.runtime(require_pin=True)
    print(f'Evaluator {image}', flush=True)
    with launcher.slot() as directory:
        attempt = directory / ('ucap-static-' + uuid.uuid4().hex)
        attempt.mkdir(mode=0o700)
        try:
            verify(image, attempt)
        finally:
            launcher.cleanup(attempt)
