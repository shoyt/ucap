# ADR-001 — Single-use isolation for static evaluation

**Engineering design accepted for synthetic fixtures · 2026-12-31.** Host primitives exercised. [Integrated qualification](../assurance/1a/README.md) covers only the approved snapshots on this WSL host. Broader sandbox controls remain unverified. The permitted scope is explicitly authorized, known synthetic fixtures and a bounded UCAP configuration snapshot only. No target application code, scripts, package installation, builds, tests or commands may run.

**Product owner approval, 2026-12-31.** The product owner explicitly approved implementing and testing only the final Dockerfile user declaration and direct dependency lock consistency checks on the controlled fixtures and the bounded UCAP snapshot. No other target, installation, build or code execution is authorized by this decision.

**Product owner extension, 2026-12-31.** Read-only synthetic agent, skill and MCP configuration checks are approved. The additional pinned snapshots are ai-good and ai-bad, limited to agent.json, skill.json and mcp.json. Treat every declaration as data. No execution, tool invocation, live server, model, credential or network access is authorized. The original six snapshots keep their existing procedures.

**Product owner extension, 2026-12-31 · Behavioral test.** The owner separately approved building and running a disposable local MCP test server for invalid Origin and unauthorized tool checks. Only the reviewed tests/mcp server and probe may run for this purpose. Require a fresh non-root rootless container with resource limits, network disabled except internal loopback, no host mounts, published ports, external services, model, real credentials or persistent state. No additional target or execution of static fixture contents is authorized.

## Decision

Use a fresh non-root Linux container under a rootless Docker daemon for each bounded static evaluation. Keep the Docker client on the operator's Linux host. A parser bug must not expose the worker's database, evidence, keys or network. Running parsers inside the worker process would share all those privileges. A rootless container still shares the kernel. Treat the operating system, operator, supervisor, launcher and pinned evaluator build as trusted. Host compromise, kernel escapes, side channels and dishonest observations from a compromised parser remain risks. Require a separate tested boundary before enabling hostile-code execution.

### Dispatch and return path

1. The API checks the principal's organization, asset and permitted snapshot. The trusted worker claims a short lease, rechecks the authorization and records the attempt, fence, expected digest and procedure versions. It can read queue state and publish encrypted evidence. It has no Docker socket.
2. On the trusted Linux host, the operator runs `bash scripts/assess.sh` for one job or `bash scripts/assess.sh --serve` under the approved user supervisor, using an operator-owned Compose definition. The dispatcher loop uses the same bounded one-job operation and backs off after failures; no new target or daemon access is granted. Invoke `docker compose exec -T worker node apps/worker/dist/claim.js` to request one authorized job. The worker sends only the allowed fixture name, digest, job UUID and fencing token. Keep the token outside the sandbox. Return the attempt identity and validated result through stdin to `docker compose exec -T worker node apps/worker/dist/finish.js`. The launcher accepts no executable, image, command text, mount path, host address, environment or Docker flags from that channel. No public dispatch port or general-purpose daemon proxy. Resolve the local rootless context metadata to a user-owned Unix socket in a protected directory, reject remote/environment redirection and use the verified socket explicitly for every trusted command; retain residual trust in the host account and daemon.
3. Resolve fixture IDs against a trusted manifest. Copy only predeclared regular files into a fresh private Linux staging directory. Reject absolute and noncanonical paths, traversal, symlinks, hard links, devices, FIFOs, sockets, submounts and archives. Open relative to trusted directories without following links. Verify file identity and size after opening, enforce ceilings while copying and verify the staged digest before dispatch. Never mount a live repository, the worker's volumes, WSL drive roots or any host socket into a parser. Keep the staging parent private and immutable to other principals.
4. Launch with a fixed argument vector. Use the `options` array in the probe below, a fresh random container name and the prepared input directory. Replace the probe's image and command with `"$approved_image_digest" --signal=KILL 120s /usr/local/bin/node /app/evaluate.mjs`. The trusted build must contain only the evaluator and its runtime. Require an operator-pinned immutable digest, no image-defined volumes or credentials, no runtime pull, no inherited secrets or stdin. Keep [Docker's built-in seccomp policy](https://docs.docker.com/engine/security/seccomp/) active. [Exclude nested mounts](https://docs.docker.com/engine/storage/bind-mounts/#recursive-mounts) from the read-only input.
5. The evaluator operates on fixed input paths. It may use only the bounded temporary output directory for its results. Return one schema-versioned UTF-8 JSON document through attached stdout. Cap the pipe independently of the tmpfs. Reject malformed encoding, unexpected keys, duplicate or absent procedure results, invalid control references and observations inconsistent with the approved scope. The supervisor independently supplies the attempt identity, scope, collection time and versions. Treat stderr as untrusted, discard raw diagnostics and never forward partial output.
6. Enforce a wall-clock deadline outside Docker in addition to the container timeout. On expiry, cancellation, lease loss, output overflow or nonzero exit, remove the named container, discard its output and report an interrupted, failed or canceled operation. A zero exit alone earns no verification. Require confirmed termination before reclaiming staging. On launcher restart, reconcile only its own recorded attempts and orphaned containers. The worker must recheck the unexpired fence, authorization and snapshot before committing evidence or findings.

### Initial ceilings and failure policy

Run at most two static jobs concurrently. Limit each to 120 seconds, 0.5 CPU, 256 MiB memory, no swap, 64 processes, 128 file descriptors, no core dumps, a 64 KiB no-exec output tmpfs, 64 KiB stdout and 8 KiB stderr. Reject work exceeding configured limits. Set conservative initial fixture bounds of 16 files, 1 MiB each, 4 MiB total, four path components and 32 nested parser levels. Each parser also needs a tested work budget and an explicit unsupported result. Never truncate an input and claim a pass.

Require a Linux filesystem with protected staging, subordinate IDs, rootless Docker, systemd and [delegated cgroup v2 controllers](https://docs.docker.com/engine/security/rootless/tips/#limiting-resources). Verify effective settings at startup and before accepting work. Refuse dispatch when required features are missing or unverified. Record the limitation. No fallback to direct host parsing, privileged Docker or a networked execution path.

## Evaluator qualification for the approved snapshots

On 2026-12-31 the following commands ran from the project root in PowerShell, in the WSL environment above with Python 3.12.3. No Git revision existed. Source fingerprints are SHA-256 `55e7c2e2e1d84af2427bc5549fdc168b6245af8caf9b04bd485c486e348ce21a` for [launcher.py](../../scripts/launcher.py) and `76c8de5dc9c4a59b644463faaebff482a202d58502a41887ab2a7b550bcbf97e` for [evaluate.mjs](../../evaluator/evaluate.mjs).

```powershell
wsl.exe -d Ubuntu-24.04 --exec docker --context rootless build --network none -t ucap-evaluator:1a evaluator
wsl.exe -d Ubuntu-24.04 --exec /usr/bin/python3 -I -B tests/isolation.py
wsl.exe -d Ubuntu-24.04 --exec /usr/bin/python3 -I -B tests/isolation_docker.py
```

The image ID used in the initial run was `sha256:06b2821a5a7294a1b2a7e41aa213fd88190d2ec4a5436171885cd0093b70c3ee`. The final retained rerun used image ID `sha256:fe0fa2d2be32ead530457f18e058af29b631bd8b1612a7c443446bb6fcbca03e`. Rebuilding the same code can change the image ID. For authorized worker dispatch the operator builds the image via `scripts/start.sh`, which records its immutable ID in `.local/evaluator.id`. The launcher verifies the current ID against that pin before claiming work, runs by ID and includes the ID in the successful finish message. Protect the build context, operator account and pin together. A compromised operator could replace all three.

**Test scope.** The ten WSL tests passed. They cover unexpected file types and links, path selection, size, digest mismatches, malformed or excessive output, timeouts, missing isolation, lease loss, concurrency and interrupted cleanup. The last three use synthetic process or worker responses where necessary. The Docker test executes the actual isolated image in a separate container for each approved input. It exercises staging, runtime assertions, parsing, validation and disposal independently of Compose. This test does not use a worker lease or write assessment evidence to PostgreSQL.

Each [fixture digest](../../contracts/fixtures.json) covers the compact JSON array of pairs `[basename, lowercase SHA-256 of file bytes]`, sorted by basename and hashed again with SHA-256. Convert CRLF to LF before hashing and staging. Only the fixed inputs listed in the launcher are eligible. The bounded UCAP snapshot aliases `deploy/Dockerfile` to `Dockerfile` and includes only the root `package.json` and `package-lock.json`. Any content change requires review and a new pin. No repository checkout, tests or builds run inside the sandbox.

- **container-user 1.0.0** reports the last explicit USER in the final FROM stage. A literal nonzero numeric UID earns verification. Zero and root fail. Missing declarations give insufficient evidence. Variables, line continuations, heredocs, unsupported instructions or parser directives give no credit. The result says nothing about runtime identity or whether the image builds.
- **lock-consistency 1.0.0** compares exact root dependency pins in four npm dependency groups against lockfile v3 root maps and direct node_modules version entries. Missing files or empty maps cannot pass. Unsupported formats, ranges, ambiguous JSON or excessive complexity earn no credit. A mismatch fails. No workspace, transitive dependency, artifact integrity or package safety conclusion follows.

The [six observation records](../assurance/1a/isolation.ndjson) repeated identically on the same image. Both checks passed on the positive fixture and the bounded UCAP snapshot (USER 1000, seven matching root pins). Both failed on the negative and contradictory fixtures. The supplied success claim changed neither observation. Both returned insufficient evidence for the incomplete fixture and unsupported for the unsupported fixture. The host checks below and these limited observations do not qualify other targets.

## Local verification record

**2026-12-31 · 1a-03 and 1a-12 · partial.** The workspace had no commits. The exact test program is below. The [development setup](../development.md) used Ubuntu 24.04.5 LTS, WSL 2 kernel `6.18.58.1-microsoft-standard-WSL2`, linux/amd64, UID 1000, Docker 29.10.2, rootless context, systemd cgroup v2 and the default seccomp profile. The probe used the pinned official Node base image, no evaluator and no target data. Its isolated synthetic canary was intentionally writable by mode so an ordinary permission denial could not mask a writable mount.

| Observation | Result |
| --- | --- |
| Input and root filesystem mutation | Both returned EROFS. Original canary remained unchanged. |
| Output execution and overflow | EACCES on execution and ENOSPC on overflow. tmpfs capacity measured 65,536 bytes. |
| Credentials and communication | No sentinel environment variable, tested secret directory, Docker sockets or shared memory. Only loopback was present. |
| Process restrictions | UID/GID 65532, zero effective capabilities, no new privileges, seccomp mode 2. |
| Resource configuration | CPU 50,000/100,000 µs, memory 268,435,456 bytes, swap 0 and 64 PIDs in cgroup files. |
| Timeout | A one-second deadline stopped a fixed 30-second sleep with exit 137. Host elapsed time was two seconds including Docker startup and cleanup. No named container remained. |

These checks measure the configured limits and selected denials. They do not prove all syscalls blocked, resistance to resource exhaustion, absolute prevention of egress or correctness of the future bridge. WSL lacks `io.weight`. Disk throughput limits and the total staging budget remain unverified. Before lifting any restriction, test the real evaluator image, path races, malformed and oversized inputs, parser complexity, output schema and overflow, cancellation, launcher crash, stale results, runtime feature loss and cleanup. Keep the [acceptance matrix](../../TODO.md) open until the corresponding checks pass.

### Reproduction

In Ubuntu Bash as the regular user, prefetch `docker pull node:26.15.1-bookworm-slim` if necessary. The probe requires the exact digest below. It never pulls on execution. The shell and inline JavaScript are trusted, constant test instructions.

```bash
set -euo pipefail
for i in {1..20}; do docker info >/dev/null 2>&1 && break; sleep 1; done
test "$(docker context show)" = rootless
docker info --format '{{.ServerVersion}} {{.CgroupDriver}} {{.CgroupVersion}} {{json .SecurityOptions}}'
img=node@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
base=$(mktemp -d /tmp/ucap-adr-001.XXXXXXXX)
mkdir "$base/input"
printf 'synthetic' > "$base/input/canary"
chmod 755 "$base/input"
chmod 666 "$base/input/canary"
name=ucap-probe-$(cat /proc/sys/kernel/random/uuid)
cleanup() {
  if docker container inspect "$name" >/dev/null 2>&1; then
    docker rm -f "$name" >/dev/null
  fi
  unlink "$base/input/canary"
  rmdir "$base/input" "$base"
}
trap cleanup EXIT
options=(
  --name "$name" --rm --pull never --log-driver none
  --user 65532:65532 --network none --ipc none --cap-drop ALL
  --security-opt no-new-privileges=true --read-only
  --cpus 0.5 --memory 256m --memory-swap 256m --pids-limit 64
  --ulimit nofile=128:128 --ulimit core=0:0
  --mount "type=bind,src=$base/input,dst=/snapshot,readonly,bind-recursive=disabled"
  --tmpfs /out:rw,noexec,nosuid,nodev,size=65536,uid=65532,gid=65532,mode=0700
  --workdir /out --init --entrypoint /usr/bin/timeout
)
probe=$(cat <<'JS'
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
JS
)
export UCAP_CANARY=synthetic
docker run "${options[@]}" "$img" -s KILL 10 /usr/local/bin/node -e "$probe" </dev/null
test "$(cat "$base/input/canary")" = synthetic
result=0
start=$SECONDS
docker run "${options[@]}" "$img" -s KILL 1 /bin/sleep 30 </dev/null || result=$?
elapsed=$((SECONDS - start))
test "$result" = 137
test "$elapsed" -ge 1 && test "$elapsed" -lt 15 || exit 1
test -z "$(docker ps -aq --filter name="$name")"
echo "deadline exit=$result elapsed=${elapsed}s, container removed"
```

Recorded stdout from the second run follows.

```text
29.10.2 systemd 2 ["name=seccomp,profile=builtin","name=rootless","name=cgroupns"]
v26.15.1 isolation checks passed
deadline exit=137 elapsed=2s, container removed
```
