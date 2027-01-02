# Single-host operations · synthetic installation

Use a dedicated regular Linux account and the rootless Docker context. Restrict Docker access to trusted operators. Commands here are local and installation-wide. Never expose Docker or PostgreSQL through the assessment API. Keep volumes, credentials, diagnostic files and wrapping keys outside the checkout.

## Private candidate preflight

From a trusted checkout on the workstation that already has SSH access, use a verified host alias for a dedicated, non-root Linux account. Verify any new host key through a separate trusted channel before connecting. Do not transfer private keys, forward an agent, expose UCAP ports or upload deployment credentials.

```bash
ssh -T -a -x -o BatchMode=yes -o StrictHostKeyChecking=yes -o ClearAllForwardings=yes -o ConnectTimeout=10 "$UCAP_SSH_TARGET" 'python3 -I -B -' < scripts/check-host.py
```

The script reads prerequisite information and prints booleans. It uses the same Docker CLI path as the launcher. It stops before querying the engine when the context is remote or the local socket belongs to a different user. It starts no containers and makes no configuration changes. A zero exit qualifies only these prerequisites. SSH failure, missing Python, absent output or any false check leaves host suitability unverified.

Before an installation, confirm an isolated account with dedicated storage and no conflicting workloads. Use a separate project with no retained data. Run the [effective limits test](development.md#linux-containers-on-windows) and full disposable suite on the candidate with the [required development tools](../README.md). Keep HTTP loopback-only. A hosted runner pass says nothing about another host.

## Service objectives

The owner selected the following planning targets. Production performance remains unmeasured.

| Objective | Target | Evidence needed |
| --- | --- | --- |
| Monthly availability | At least 99.9% | Measure downtime at the service boundary across the full calendar month, including failed ready checks and inability to complete a controlled assessment. Track monitor gaps separately. |
| Recovery point | At most one hour of data loss | Track the age of the newest independently recoverable consistent snapshot, including evidence and the historical keys needed to read it. Allow time for transfer and verification. |
| Recovery time | At most one hour to restore | Time from interruption through detection, retrieval, fresh deployment, revocation checks, successful login, verified historical reads and a new controlled assessment. |

A 30-day month permits 43 minutes 12 seconds of downtime. A single hour of downtime would miss availability even if recovery met the one-hour objective. Plan for service continuity or faster recovery within the remaining monthly budget. An hourly job alone leaves no margin for backup failure or transfer delay. The [rehearsal timings](security/restore.md#measured-recovery-phases) cover only part of this interval. No backup scheduler, production monitor or off-host custody is established by the rehearsal.

## Trusted host dispatcher

From the approved checkout on the dedicated regular Linux account, start after the documented installer and runtime probe have passed:

```bash
bash scripts/assess.sh --serve
```

The launcher resolves only the local rootless context metadata, verifies a regular-user-owned Unix socket under a non-group/world-writable user-owned parent, rejects remote/environment redirection, and invokes that pinned local socket explicitly. Host-account compromise and kernel trust remain out of scope of this control.

This loop uses the same fenced claim, immutable evaluator pin, bounded isolated sandbox, heartbeat, finish, and staging reconciliation as the one-job command. It does not mount a Docker socket in any service. Each process drains one attempt at a time; the existing two private host slots cap concurrent attempts. An empty queue is polled every two seconds; failures retry with bounded 2–30 second exponential backoff. The resident worker remains responsible for expired-lease recovery. Stop with SIGTERM or Ctrl-C; an interrupted attempt is failed or recovered through the lease, not silently completed. An abrupt termination may require lease expiry and the next launch's staging reconciliation.

For a supervised candidate, a user-owned service definition can run this foreground command with a fixed working directory and the preflight-qualified rootless Docker context. Example (replace the path and project with the actual approved values; no unit is installed by UCAP):

```ini
[Unit]
Description=UCAP trusted host dispatcher
After=docker.service
Requires=docker.service

[Service]
Type=simple
WorkingDirectory=/opt/ucap
Environment=COMPOSE_PROJECT_NAME=ucap
ExecStart=/usr/bin/bash /opt/ucap/scripts/runner.sh
Restart=on-failure
RestartSec=5s
KillMode=mixed
TimeoutStopSec=150s

[Install]
WantedBy=default.target
```

Run only under the trusted operator account, never as root or with production credentials in the unit. Verify the actual project, Docker socket, pin and isolation before enabling any service. Check failures and queue age; starting the process or observing the resident worker heartbeat does not establish work readiness. The runner checks the pinned rootless runtime, private staging slot, active wrapping key availability and evidence directory permissions/free space before claiming. Its status lease is renewed on successful checks and while an active fenced job is running. `GET /v1/runner-ready` requires both a recent resident worker and a ready/busy runner (30-second freshness). Busy indicates ability to process, not spare capacity. A graceful stop removes its status. After an abrupt stop or lost connection it expires; a failed dependency probe does not renew readiness. This is not an end-to-end synthetic canary or a proof of successful storage writes. `GET /v1/ready` remains the control-plane startup check so manual diagnostics are possible. New candidate requires hosted failure/restart verification; actual user-supervisor installation remains a deployment exercise.

## Observe

Run `bash scripts/diagnose.sh` for service availability and loopback readiness, then `bash scripts/metrics.sh` for an aggregate snapshot from a read-only transaction with a five-second statement timeout. These counts cover all organizations. Collect output locally in a protected location. The command never lists names, IDs, credentials or raw findings. It is intended for a small deployment. It performs table scans and does not replace a monitoring service.

| Signal | Follow-up |
| --- | --- |
| recentWorkers is zero | Check the resident worker and database before starting new jobs. The heartbeat window is 12 seconds. |
| oldestQueuedSeconds rises across samples | Check the trusted host dispatcher, its supervisor, launcher runtime checks and job permissions. An idle resident worker cannot dispatch assessment containers. |
| expiredLeases stays nonzero | Investigate recovery and interrupted jobs. Preserve events. Do not edit a lease or reuse a fence. |
| quarantined evidence | Withhold the affected findings. Preserve objects for investigation and validate an independent restore. |
| olderKeyDependencies is positive or rotation is incomplete | Keep all required wrapping keys. Inspect [rotation status](security/rotation.md), including pending data. Zero alone never establishes that historical backups can be decrypted without a key. |
| serviceCredentialsExpiringWithinDay is positive | Review service owners and timer dependencies. Rotate and replace the protected credential, confirm the new scoped request and verify revocation of the old token. |

## Upgrade and recover

The local provisioner requires all four password files and the initial wrapping key to be regular, single-link files with the original restrictive modes (passwords 0444 within their separately mounted volumes; key 0400), correct sizes and canonical hexadecimal password contents. A partial or malformed set is a stop condition; neither provision nor key staging repairs, overwrites or regenerates it. Inspect the intended project and restore the original authorized volumes; do not change modes or regenerate files as a shortcut. This check does not independently establish that an otherwise well-formed key matches the database or backup.

The installer separately verifies ownership and presence of all seven required project volumes through the local, user-owned rootless Docker socket before creating resources or running the existing provisioner. Only a checked-empty project with no residual containers/networks is eligible for initial generation. It creates the stopped service resources, rechecks their volume ownership, then explicitly initializes the empty secret files and validates them. The default Compose provision command now **validates only**. It never generates secrets, including when all existing secret files are absent. A missing volume, foreign local volume, interrupted initialization, or recreated empty secret set is a stop condition, not an automatic repair. Preserve the database and evidence volumes and verify recovery prerequisites before attempting installation or recovery. An operator who removes or fabricates every trace of the original deployment, or bypasses the guarded installer using privileged host access, is outside this detection boundary. Volume-name/label checks establish ownership under the trusted-host model, not cryptographic data provenance or filesystem transaction atomicity.


Stop the old API before applying migration 016 (login admission accounting); do not run mixed identity implementation versions against the new table. The migration conservatively preserves active admission windows; they reset on the existing one-minute schedule. Use the documented candidate backup and migration workflow, not a destructive upgrade.

**Stop before an in-place upgrade from Debian PostgreSQL.** The Alpine 18.7 image uses UID 70 instead of 999 and musl instead of glibc. The database entrypoint rejects a mismatched volume owner. Ownership alone cannot prove compatibility. Never change ownership to bypass this guard or mount a Debian data directory in Alpine.

For disposable fixtures use a new project with separate volumes. For retained data keep the previous revision, images and volumes intact. Require a separately tested logical export and restore into a fresh cluster before any cutover. Check locale and collation behavior, index and uniqueness constraints, roles, schema history, evidence, historical keys and revoked sessions. Drain pending self-assessments first and register the new Dockerfile digest. The automated same-image rehearsal does not qualify a cross-distribution migration. Apply the following steps only within a compatible deployment.

1. Inventory the running revision, operator configuration, image IDs, schema history, key versions and approved pins. Pause external timers and submissions. Drain the queue and stop the dispatcher. Preserve evidence for active jobs and allow valid leases to finish.
2. Confirm an independent, readable backup with the correct historical keys before changing software. The [synthetic recovery test](security/restore.md) uses disposable projects and deletes its archives. It supplies no backup of your installation. Do not upgrade irreplaceable data without a separately tested recovery process.
3. Stop application writers with `docker compose stop api worker`. Preserve the database, keys, deployment secrets and volumes. Check out the reviewed revision, verify the environment and run `bash scripts/start.sh`. It rebuilds images and applies checksummed migrations in order. A mismatch is a stop condition. Never rewrite an applied migration or edit its recorded digest.
4. Run diagnostics and compare metrics. Confirm scoped authentication, historical report retrieval and the latest approved synthetic assessment. A changed digest requires new registration. Resume the dispatcher and only then re-enable [timers](reassessment.md).
5. On failure stop new writers. Keep the failed state for analysis. Validate the previous revision against a separately restored copy of the previous schema, evidence and keys before switching back. Revoke restored sessions and rotate exposed credentials. Do not assume older binaries can read a newer schema. Never delete the only copy of an evidence object or key.

Retain audit and evidence history through the applicable review period. No automated purge policy is enabled. Before decommissioning, identify outstanding decisions, retained objects and backup dependencies. Remove grants and disable accounts, document custody and obtain owner approval for any irreversible disposal.

### Direct peer admission and shared-source limits

The process-local API admission map bounds 2,048 direct socket peers, with one monotonic 60-second window and independent limits of 60 login requests and 180 ordinary API requests per peer. Login admission occurs before reading the body, so malformed login traffic also consumes that lane. The ordinary API limit is unchanged; separating the lanes raises the maximum combined admission from 180 to 240 per peer per window while lowering the maximum login admission to 60. This intentionally prevents a credential-request flood alone from consuming the API lane. The provider/account PostgreSQL failure and total budgets (five outstanding/failed and 30 admitted attempts per minute) and two in-flight verifications per provider remain unchanged.

The actual socket address—not Forwarded, X-Forwarded-For, X-Real-IP, or arbitrary request fields—is used. Missing peer identities share one fallback budget, and a full map rejects new peers unless expired entries can be reclaimed. Live budgets are not evicted. All clients behind the same proxy or NAT share its budgets; fixed windows permit a boundary burst, API traffic itself can exhaust its lane, and a process restart resets the source map. These controls are not a distributed DDoS defense, trusted-proxy identity policy, or guarantee of source-independent administrator availability. Any networked topology requires authorized authenticated TLS and independent proxy/capacity review.

The disposable access suite drives 60 malformed login requests with distinct forged forwarding headers from one actual Linux loopback peer, verifies subsequent 429s, preserves a real authenticated session read without creating account windows, and proves another actual loopback peer remains admitted. No external source is contacted. The pure admission suite also exercises capacity, window expiry, fallback and lane isolation.
