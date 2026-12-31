# ADR-002 — Encrypted evidence and recoverable publication

**Accepted for milestone 1a design · 2026-12-31.** See the verification record below for the tested scope. Use synthetic fixtures only. Production credentials and confidential evidence remain prohibited until the required encryption, rotation, retention and restore checks pass, including the operational work in 1b.

## Decision and trust boundary

Keep bounded encrypted objects on a dedicated local Linux volume. Keep references and provenance in PostgreSQL. This avoids a mandatory object store, large queue messages and database payloads. The cost is a recovery protocol across two independent persistence systems. A future storage provider must pass the same publication, integrity, retention and recovery tests.

The trusted supervisor writes. The API reads via a read-only volume mount. Both run as a non-root service UID. Require a private directory (0700), private files (0600) and separately provisioned read-only key mounts. The database, evaluation sandbox and browser receive no key material. Use server-generated UUIDs for evidence and storage objects. Accept neither caller paths nor symlinks. Restrict operations to regular files under the private root. Do not deduplicate across organizations.

Only authenticated, authorized API operations may read, export, reference or delete evidence. Bind queries to the principal's permitted organization and asset, including parent assessment and snapshot. Treat a UUID as a lookup key only. Record actor, action, subject, timestamp, outcome and correlation ID. Require a durable audit event before releasing bytes. Never log keys, secrets, evidence contents or raw crypto errors.

## Envelope version 1

Use Node.js 26 ESM and [node:crypto](https://nodejs.org/api/crypto.html) with [AES-256-GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final) for content and key wrapping. Reject unknown versions, identifiers, malformed encodings and length mismatches. Accept up to 16 MiB per object with a configurable lower ceiling. Reject overflow before publication. Use a bounded read and buffer the complete object until authentication succeeds. Never yield unauthenticated output from `decipher.update()`. Require `decipher.final()` for both layers.

| Location | Contents |
| --- | --- |
| Private volume | Only ciphertext bytes, under the opaque object UUID |
| PostgreSQL identity | Organization, asset, assessment, immutable snapshot SHA-256, purpose, evidence and object UUIDs, length, private SHA-256 digests of content and ciphertext |
| PostgreSQL envelope | Format 1, content and wrap algorithm identifiers, per-object DEK UUID, content nonce and tag, KEK ID and version, wrap nonce and tag, wrapped DEK and row revision |
| Provenance and lifecycle | Collection authorization, time, source, collector and version, method, evidence class, parameters, control links, limitations, retention, hold and verification state |

Use [cryptographic randomness](https://nodejs.org/api/crypto.html#cryptorandombytessize-callback) for a fresh 32-byte data encryption key (DEK) per object. Use 12-byte nonces and 16-byte tags. Encode binary envelope fields as canonical padded Base64, SHA-256 digests as lowercase hex. Keep the plaintext digest private. Wrap each DEK under a separately generated 32-byte key encryption key (KEK). Reserve each random wrap nonce uniquely for its KEK version in a short committed database operation before encryption. Count retries and interrupted attempts. Cap reservations at 2^20 per version, well below the [GCM invocation bound, §8.3](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf). Never share a wrapping key across installations or reuse its bytes under another ID. After restoring a database, mount historic keys for reads and activate a fresh key before writing.

Encode additional authenticated data as UTF-8 of `JSON.stringify` on ordered arrays. UUIDs are lowercase canonical strings. Rebuild context from authorized parent records and the evidence row. Keep the mutable wrapping version out of the content context so rotation leaves object bytes unchanged.

- Content uses `["ucap.evidence",1,"aes-256-gcm",organizationId,assetId,assessmentId,snapshotDigest,purpose,evidenceId,objectId,dekId,length,contentDigest]`.
- Wrapping uses `["ucap.wrap",1,"aes-256-gcm",kekId,kekVersion,contentContext,ciphertextDigest,contentNonce,contentTag]`, nesting the content array directly.

## Publication, failure and retention

1. The trusted worker prepares a new object for an authorized attempt. Reserve IDs and a pending row under the active key version. An expired attempt cannot publish a conclusion. A retry can abandon stale preparation and allocate fresh IDs.
2. Create the encrypted staging file exclusively, flush and close it, then publish by [linking without replacement](https://man7.org/linux/man-pages/man2/link.2.html) on the same filesystem. Remove the temporary name and [sync the directory](https://man7.org/linux/man-pages/man2/fsync.2.html). Fail closed on unsupported durability primitives. Reopen, check size and digest, unwrap, authenticate and compare content with the collected observation.
3. In the short result transaction, recheck authorization, the current lease and fencing token, pending state, expected revision and active KEK. Commit the verified reference, finding links, audit and relevant outbox events using [one checked-out PostgreSQL client](https://node-postgres.com/features/transactions). A replay returns the existing committed result for that assessment and purpose. Reject conflicting data. A failed commit leaves the object unavailable.
4. Reconcile pending rows and inventory against committed metadata. Preserve active attempts. Isolate abandoned stages and unreferenced objects for reviewed cleanup. Never promote them on file presence alone. Reverify on access and before using evidence for current assurance. Quarantine missing or corrupt objects, record the reason and withhold verification. Missing key access blocks use and warrants recovery before declaring corruption.
5. Enforce retention and holds before deletion. Commit an audited deletion intent that revokes access, unlink and sync, then retain a permissible tombstone. Resume incomplete deletion idempotently. Preserve historical links and report stale or unavailable evidence explicitly.

## Rotation and recovery

Use a provider that resolves a KEK by immutable ID and positive integer version, including historical versions. Validate the ID against an operator-controlled allowlist. Hold only references and lifecycle state in PostgreSQL. Preflight the new mount for each authorized reader and writer. Serialize active-version changes against finalizers with [short row locks](https://www.postgresql.org/docs/18/explicit-locking.html). Retry obsolete preparations against the new version.

Rewrap in small batches. Authenticate the old envelope, verify the replacement wraps the same DEK, then atomically compare the expected revision and source version, update wrapping fields and append an audit event. A restart selects remaining old-version rows. Recheck pending and quarantined records before considering completion. Retain old keys for all dependent objects, active work and authorized backups. Keep retirement disabled in 1a. Recover keys through a separate protected path and verify restored history in an isolated deployment. Suspected DEK disclosure requires a fresh DEK and re-encryption. Investigate KEK compromise for possible exposure of wrapped DEKs before choosing recovery actions.

## Limits and required verification

Encryption protects stored bytes. A compromised authorized process can see plaintext. Metadata can reveal relationships. A privileged administrator could roll back both stores or rewrite local audit history. External anchoring is required to independently detect privileged history changes. Integrity alone cannot establish whether an observation is true.

- **1a-07** Exercise cross-scope denials, size limits, symlinks, truncation, corruption, interrupted publication, stale finalization, duplicate delivery and inventory reconciliation against real PostgreSQL and a private Linux volume.
- **1a-08** Reject wrong keys, reassigned context, altered ciphertext, tags and wrapped DEKs. Interrupt and resume rewrap during new writes. Compare immutable ciphertext before and after rotation. Restore historical key dependencies and repeat authenticated reads.
- **1a-10** Verify missing, stale or quarantined mandatory evidence cannot support a favorable release decision.

## Verification record · 2026-12-31 16:57 UTC

The initial working tree had no commit. The following SHA-256 hashes identify the tested package sources, migration and tests.

| File | SHA-256 |
| --- | --- |
| `db/003-evidence.sql` | `39ddf7555f229fdaddf34ae1aa56cf051d4ba35eb44843b573267af77ea4ca46` |
| `packages/evidence/src/envelope.ts` | `aa2fe6791c80e215afe870d4c1342fd13534cb692ba54b0f9b52ca37434478d7` |
| `packages/evidence/src/files.ts` | `93ab0d9ee7b61409f6f2b04eb5bc9ec87f4808ad4ff1d147d915d05cd50a431c` |
| `packages/evidence/src/index.ts` | `afaa813550f8399df800293a60c48002f4724b3ca2e00169ddf49432debe4c32` |
| `tests/evidence.test.ts` | `e0101cb30a02e1eb808fa397598db87eda2f360d1ed9b53d7d0ab85d07af4b1b` |
| `tests/evidence-pg.test.ts` | `8c68028801de45cf479dc5c29406095e3f7e8d93d9b8633a060cb9e3eaea65ae` |

From the repository root on Windows with Node 26.15.1 and npm 11.21.3, `node_modules\.bin\tsc.cmd -b packages/evidence` succeeded. `node_modules\.bin\vitest.cmd run tests/evidence.test.ts` passed 17 tests. The integration suite requires an isolated Linux runner. The ordinary unit run skips it. The [isolated runner](../../scripts/check-evidence.sh) now builds the core and evidence packages from source. It installs locked dependencies in a temporary volume before running TypeScript and tests without external network access. The runner uses PostgreSQL's loopback-only network namespace, a fresh database and synthetic keys. It never joins the application deployment.

Run from the repository root under Ubuntu 24.04.5 on WSL 2 with the rootless Docker context.

```bash
UCAP_RESULTS=docs/assurance/1a bash scripts/check-evidence.sh
```

The [Vitest JSON report](../assurance/1a/evidence-tests.json) from the final rerun at 17:10 UTC records 18 passes, zero failures and zero skips across two files. Vitest 5.1.2 ran on Node 26.15.1 with Docker Engine 29.10.2 and PostgreSQL 18.7. Omitting `UCAP_RESULTS` keeps the output in the disposable volume. That invocation also passed at 17:05:40 UTC. No labeled test containers or volumes remained. Previous setup attempts exposed missing fixture catalog input and Docker resetting ownership on an empty volume. The runner now copies the required catalog and uses `volume-nocopy` for the build and test steps.

- **1a-07** The separate writer process exited with code 74 between the SQL state update and transaction commit. The encrypted file survived and PostgreSQL kept the row pending. Access was denied and a fresh attempt completed. Explicit rollback, duplicate commit of the same handle, scope denials, read-only API privileges, oversized input, truncation, missing objects, tampering, orphan inventory, symlink rejection, legal hold and deletion checks passed.
- **1a-08** Wrong-key, changed context, altered ciphertext, modified tag and wrapped key tests passed. The worker rotated three committed envelopes, stopped after one row and resumed with a new store instance alongside a concurrent publication. The former key could no longer authorize a pending commit. The original ciphertext remained unchanged. Removing the new key from its mount prevented reads. Returning it restored access.
- **Limits** This exercise used the core and evidence migrations, temporary fixture directories and role-limited PostgreSQL sessions. It tested process interruption without physical power loss. Pending and unreferenced inventory is review-only and capped at 1,000 records per category. Reconciliation is operator-invoked. Keep key files immutable and maintain an independent protected copy. Restoring an entire backup, testing production storage durability, implementing externally anchored audit history and verifying the effect on release decisions remain separate work. No production evidence is authorized.

The [acceptance matrix](../../TODO.md) records overall gate decisions.
