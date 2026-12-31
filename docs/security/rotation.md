# Rotate the local evidence wrapping key

Use only disposable synthetic evidence in milestone 1b. The key volume covers the whole installation. Only the original local bootstrap administrator with current unrestricted administration rights can operate the API. The host operator stages key files. The API never accepts or returns key bytes.

## Prepare and start

1. Sign in locally and use the bearer session with `GET /v1/admin/key-rotations`. Check the active version, outstanding work and latest events. Resume any unfinished rotation before starting another.
2. In the correct Compose project, stage exactly the next version. For active version 1, run `docker compose run --rm --no-deps -T provision node deploy/provision.mjs stage 2`. Staging creates a new random file exclusively. If the file exists, verify its provenance and protected copy before proceeding. Never overwrite it.
3. Protect a separate recovery copy of **every** key version, including the staged one, outside database and object backups. Verify recoverability in isolation before activation. Keep mounts immutable to the API and worker. Never attach keys or session tokens to tickets, reports or logs.
4. Send the following JSON to `POST /v1/admin/key-rotations` with a fresh UUID in `Idempotency-Key` and an approved ticket reference. Reuse the UUID and identical body only to retry that command. The ticket is recorded without external verification.

```json
{"action":"start","target":2,"expectedVersion":0,"ticket":"ROT-123"}
```

A 200 response acknowledges the command. Poll GET for completion. A queued job activates the new key for new writes atomically with its transition to running. The worker rewraps up to eight verified envelopes per iteration. Data keys and object ciphertext stay unchanged. If a data key or plaintext may have leaked, isolate the incident and plan object replacement and data key rotation separately.

## Interrupt and recover

Use the latest job version from GET for each change. For example, cancel a running job at version 2 and resume the canceled job at version 3 with different request UUIDs.

```json
{"action":"cancel","target":2,"expectedVersion":2,"ticket":"ROT-123"}
```

```json
{"action":"resume","target":2,"expectedVersion":3,"ticket":"ROT-123"}
```

Cancellation stops further envelope commits. Activation and completed writes persist. A worker restart continues queued or running work. For a conflict, reread status before acting. For a failed job or unavailable key, check the deployment, original mounted versions, integrity alerts and database health. Restore missing files from the matching protected copies. Never generate replacements for existing versions. Investigate unresolved integrity failures before resuming. An unfinished job blocks another target.

Check `activeVersion`, `latest.state`, `remaining` and `retained`. Counts refer to keys older than the current active version. Completion covers verified rows. Pending, quarantined and deleting rows can still depend on old keys. GET includes the latest 25 events with operator and correlation references. Preserve database audit records and review historical reads after rotation.

Keep all historical versions for this milestone. Backups, retained objects and recovery points may depend on them even when counts reach zero. There is no automated retirement. A full restore requires consistent database, object and key backups and verification of historical access in isolation. Use the [synthetic restore rehearsal](restore.md) to check these dependencies. Production restore and retirement remain unverified.

## Browser administration

Sign into Access administration with the original local administrator account. Choose **Activity** and then **Key rotation**. The dialog shows the installation's active key, latest job state, remaining and retained counts, and up to 25 events. Expand an event for operator, rotation and request identifiers.

Stage the key and check recovery copies on the host before starting. Enter a ticket such as `ROT-123`, confirm the installation-wide change and select the offered action. The confirmation is a browser safeguard and does not verify the backup. The server validates permissions, mounted keys, ticket format and job version. Select **Refresh status** after a connection error or to see worker progress. Refresh clears the confirmation. Verify completion and historical access before treating a rotation as finished.
