# Single-host operations · synthetic installation

Use a dedicated regular Linux account and the rootless Docker context. Restrict Docker access to trusted operators. Commands here are local and installation-wide. Never expose Docker or PostgreSQL through the assessment API. Keep volumes, credentials, diagnostic files and wrapping keys outside the checkout.

## Observe

Run `bash scripts/diagnose.sh` for service availability and loopback readiness, then `bash scripts/metrics.sh` for an aggregate snapshot from a read-only transaction with a five-second statement timeout. These counts cover all organizations. Collect output locally in a protected location. The command never lists names, IDs, credentials or raw findings. It is intended for a small deployment. It performs table scans and does not replace a monitoring service.

| Signal | Follow-up |
| --- | --- |
| recentWorkers is zero | Check the resident worker and database before starting new jobs. The heartbeat window is 12 seconds. |
| oldestQueuedSeconds rises across samples | Check operator dispatch, the launcher runtime checks and job permissions. An idle resident worker cannot dispatch assessment containers. |
| expiredLeases stays nonzero | Investigate recovery and interrupted jobs. Preserve events. Do not edit a lease or reuse a fence. |
| quarantined evidence | Withhold the affected findings. Preserve objects for investigation and validate an independent restore. |
| olderKeyDependencies is positive or rotation is incomplete | Keep all required wrapping keys. Inspect [rotation status](security/rotation.md), including pending data. Zero alone never establishes that historical backups can be decrypted without a key. |
| serviceCredentialsExpiringWithinDay is positive | Review service owners and timer dependencies. Rotate and replace the protected credential, confirm the new scoped request and verify revocation of the old token. |

## Upgrade and recover

**Stop before an in-place upgrade from Debian PostgreSQL.** The Alpine 18.7 image uses UID 70 instead of 999 and musl instead of glibc. The database entrypoint rejects a mismatched volume owner. Ownership alone cannot prove compatibility. Never change ownership to bypass this guard or mount a Debian data directory in Alpine.

For disposable fixtures use a new project with separate volumes. For retained data keep the previous revision, images and volumes intact. Require a separately tested logical export and restore into a fresh cluster before any cutover. Check locale and collation behavior, index and uniqueness constraints, roles, schema history, evidence, historical keys and revoked sessions. Drain pending self-assessments first and register the new Dockerfile digest. The automated same-image rehearsal does not qualify a cross-distribution migration. Apply the following steps only within a compatible deployment.

1. Inventory the running revision, operator configuration, image IDs, schema history, key versions and approved pins. Pause external timers and submissions. Drain the queue and stop the dispatcher. Preserve evidence for active jobs and allow valid leases to finish.
2. Confirm an independent, readable backup with the correct historical keys before changing software. The [synthetic recovery test](security/restore.md) uses disposable projects and deletes its archives. It supplies no backup of your installation. Do not upgrade irreplaceable data without a separately tested recovery process.
3. Stop application writers with `docker compose stop api worker`. Preserve the database, keys, deployment secrets and volumes. Check out the reviewed revision, verify the environment and run `bash scripts/start.sh`. It rebuilds images and applies checksummed migrations in order. A mismatch is a stop condition. Never rewrite an applied migration or edit its recorded digest.
4. Run diagnostics and compare metrics. Confirm scoped authentication, historical report retrieval and the latest approved synthetic assessment. A changed digest requires new registration. Resume the dispatcher and only then re-enable [timers](reassessment.md).
5. On failure stop new writers. Keep the failed state for analysis. Validate the previous revision against a separately restored copy of the previous schema, evidence and keys before switching back. Revoke restored sessions and rotate exposed credentials. Do not assume older binaries can read a newer schema. Never delete the only copy of an evidence object or key.

Retain audit and evidence history through the applicable review period. No automated purge policy is enabled. Before decommissioning, identify outstanding decisions, retained objects and backup dependencies. Remove grants and disable accounts, document custody and obtain owner approval for any irreversible disposal.
