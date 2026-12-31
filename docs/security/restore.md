# Rehearse recovery during evidence key rotation

Use synthetic data only. The [restore test](../../tests/restore.sh) is a destructive test of disposable deployments created by the suite. It has no interface for a live deployment or external backup. Use the approved rootless Linux host, pinned UCAP images, Bash, GnuPG 2 with gpgconf, OpenSSL and the browser prerequisites in the installation guide. Run the suite from a clean checkout.

```sh
UCAP_RESULTS=.local/restore bash scripts/check-system.sh
```

Review system.txt and access.txt in the results directory. The system test uses the controlled snapshots. The access test adds a pending write and objects using two versions. Both tests pause a rotation after activation, stop the API and worker, and leave the source database running without application writers. Keep all other assessment and maintenance processes outside these projects.

## What the test verifies

1. Capture the source responses and a digest of database records covering reports, manifests, approvals, finding decisions, evidence metadata and rotation events. Stream a PostgreSQL custom dump and the encrypted object directory into separate encrypted files. Encrypt the two mounted wrapping keys under an independent random passphrase. No key bytes or backup credentials belong in test results.
2. Reject the data passphrase for the key archive. Validate each full encrypted stream before restoration. Only use the archives this invocation created. Never feed an untrusted archive to a database administrator or filesystem extractor.
3. Create a new Compose project with fresh storage, ports and database credentials. Recreate the service roles. Restore the database transactionally, revoke all copied user and service sessions, clear stale worker heartbeats and verify migration hashes. Compare record digests before restarting writers.
4. Restore encrypted objects and the exact historical and active keys to separate volumes in the destination. Start the worker and API. Verify rejection of the original bearer token and require a fresh login. Check the canceled job state and progress. Compare all public evidence and manifest responses with the source. The separate synthetic writer case reads all verified objects across both key versions.
5. Resume only the destination job. Check completion, retained dependencies and public evidence again. Restart the source with its original job still canceled. The test suites finish their independent source checks and discard the projects.

## Limits

The same trusted runner handles both passphrases in memory. The temporary encrypted archives and recovery copy are deleted at teardown. This tests a consistent offline recovery point and separate key dependency on one host. It does not establish independent custody, off-site durability, online consistency, point-in-time recovery, production access review, key retirement or recovery time targets. In particular, an older backup can contain accounts and grants that have since been disabled. Reconcile current identities, revocations, outstanding jobs and retention obligations before connecting any real restored deployment. No production recovery or sensitive data use is authorized.
