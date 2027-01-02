# Signed synthetic CI events and evidence gate

This is a loopback-only integration for the approved pinned `git-good`
and `git-bad` synthetic revisions. It is not a public webhook receiver, unrestricted Git ingestion,
production CI credential enrollment, or a hosted multi-tenant service.

## Enrollment and delivery

Create an asset-scoped service account with `asset.read`,
`assessment.start`, `assessment.read`, and `evidence.read`. A local access
administrator binds one service actor to the registered asset using
`PUT /v1/admin/assets/{assetId}/ci`, with a fresh UUID Idempotency-Key and
body `{serviceId, publicKey, enabled, version}`. The public key is the raw
32-byte Ed25519 key in 64 lowercase hexadecimal characters (not PEM).
Use version 0 for creation; use the returned positive version for the
next change. A stale version conflicts. A matching mutation replay
returns the same result. Read current enrollment with GET on the same
resource. Disable or rotate it using a new request key and current version.
Keep the private key in the authorized CI provider's protected custody;
UCAP neither requests nor stores it.

To submit, the CI service uses its scoped bearer credential and a
signature over the UTF-8 bytes of the compact JSON array (in exactly
this order, no extra whitespace):

```text
["ucap.ci-event.v1",organizationId,assetId,serviceId,version,eventId,issuedAt,repositoryId,commit,snapshotDigest]
```

The first element and UUID/hash/repository fields are JSON strings;
version and issuedAt are integers. issuedAt is Unix seconds.
eventId is a unique lowercase UUID. repositoryId, commit and
snapshotDigest must match the registered immutable source. POST to
`/v1/assets/{assetId}/ci-events` with Idempotency-Key equal to eventId
and JSON body containing eventId, version, issuedAt, repositoryId,
commit, snapshotDigest and the 64-byte signature in lowercase hex.
The server admits at most 300 seconds past and 30 seconds future
relative to its clock. Retry a lost acknowledgment with the identical
signed body while fresh. Changed content for a previously used key
conflicts; expired POSTs do not schedule work. A different authorized
event is a distinct assessment of the same pinned source, not an
instruction to fetch a newer or historical ref.

The trusted API checks Ed25519; PostgreSQL independently rechecks
current service session, scoped grants, binding/key version, source pin
and freshness under the access-change lock. Signature verification is
not independently implemented in SQL. The immutable receipt, request
key, assessment and durable job commit together or roll back on error,
including the queue capacity limit. The existing fenced host runner
processes the job without a socket mounted by API or worker.

## Gate and reconciliation

Send a protected JSON document containing `{token,event}` on stdin to
the Node SDK adapter (never pass bearer or signing secrets as process
arguments):

```sh
node sdk/javascript/ci-gate.mjs http://127.0.0.1:3710/v1 ASSET_UUID
```

After a lost response or expiry, run with `--reconcile` to read the
existing receipt without creating a new assessment. The original
event fields must match exactly. The SDK waits for a terminal job
and verifies the original asset, assessment, source pin, current
report and independently fetched authenticated evidence manifest.
A favorable gate exists only for a completed passing assessment with
matching current evidence; a failed/canceled job blocks. Exit code 0
means pass, 1 means a terminal blocked gate, and 2 means unavailable,
mismatch, timeout, or other protocol failure. Never treat 2 as pass.
A disabled binding stops new submissions while the still-authorized
service can reconcile its own previous receipts; revoked credentials
or removed scope cannot. Evidence expiry or corruption fails closed.

The disposable full-system test creates its own ephemeral Ed25519
key and scoped actor, exercises the real API/PostgreSQL/runner,
checks signature tampering, crossed scope, wrong pin, timestamp
bounds, concurrent duplicate delivery, conflicting replay,
binding and token revocation, and verifies the terminal gate.
The exact hosted candidate must pass before this integration is
qualified. Real CI provider enrollment, live source fetch, a secured
network endpoint and external custody remain separate gates.

## Changed immutable revisions

The two synthetic revisions of the same repository have separate registered
asset IDs, source pins and scoped CI enrollments. The API validates the
source against the exact fixture descriptor; migration 019 independently
requires the registered fixture, repository identity, commit and snapshot
digest to match its versioned, runtime-read-only source registry before
binding or accepting an event. Historical event receipts reference that
registry. A signed successor event cannot reuse the old asset's authority.
The end-to-end test denies the changed pin and cross-asset submission,
enrolls a new explicitly scoped service and key, observes the new blocked
gate with distinct authenticated evidence, reads the old verified passing
gate unchanged, and revokes the new credential. The current implementation
never silently follows a branch or carries a favorable historical result
forward. Authorized real provider event and repository enrollment remain
separate owner-approved gates.

The retained synthetic result includes the public Ed25519 keys, exact
signed public event fields, scoped identifiers, terminal receipts and
both assessment/evidence responses. It never includes bearer credentials
or private keys. The independent offline provenance replay reconstructs
the canonical event message, verifies each signature with OpenSSL,
checks the receipt and manifest lineage against the independently
collected fixture evidence, and verifies the distinct passing/blocked
gates. This is independently replayable cryptographic evidence, not an
assertion that the test-generated signer is an externally trusted signer.

The disposable signed-event system test now invokes the actual documented CLI against the running API for same-event replay with passing evidence (exit 0), a separately authorized blocked successor (exit 1), and revoked service credentials (exit 2). It retains only the public result/proof and the three exit statuses; each child receives its token and signed event over stdin. The coverage-only wrapper separately retains bounded V8 ranges for the exact two SDK source files, never credentials, requests or raw source text. The offline reviewer requires matching source hashes and exit outcomes. Hosted verification of this additional CLI path is required; no arbitrary live CI source or external Git remote is authorized by it.
