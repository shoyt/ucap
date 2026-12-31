# Milestone 1a threat model

This design applies to a single trusted development host, local CLI clients and explicitly authorized synthetic snapshots. Treat every control below as a test obligation. [The acceptance matrix](../../TODO.md) records what has actually run.

## Assets and trust boundaries

| Crossing | What can go wrong | Required defense |
| --- | --- | --- |
| Operator to local bootstrap process | A first caller claims the installation or repeats setup to reset an administrator. | Keep bootstrap out of HTTP. Restrict it to the installation operator. Consume a permanent singleton marker in the same transaction that creates the organization, local user, administrator grant and audit event. Concurrent attempts have one winner. Deleting a user must never reopen bootstrap. |
| CLI to API | Password guesses, token theft, malicious payloads or spoofed identity headers. | Publish only the API on loopback. Protect networked deployments with authenticated TLS before transmitting credentials. Bound and validate input, enforce login throttles and check the session on every protected request. Never log secrets or raw request bodies. |
| API to PostgreSQL | Another tenant's identifiers, stale role claims or an injection alter access. | Derive identity and organization from the session. Resolve resource ownership in SQL, bind parameters and use explicit permissions. Separate schema ownership, runtime grants and worker duties. Give no runtime role superuser rights. Keep the database off host ports. |
| Durable scheduler to trusted supervisor | Duplicate jobs, stale workers, cancellation or altered scope produce unauthorized work or false success. | Persist authorization for an immutable snapshot. Recheck it at dispatch. Restrict work to approved procedures. Require an unexpired fenced lease and current state to finalize. Separate queue metadata from evidence and findings. |
| Supervisor to disposable parser | A malicious target escapes, exhausts resources or fabricates an observation. | Apply ADR-001. No target execution, host socket, service credentials, database, keys or egress in the sandbox. Reject unsafe inputs, excessive output, timeouts and malformed results. A missing isolation feature must restrict scope and be reported. |
| Authorized evidence reader or writer to storage | A forged reference, partial write, substituted key or corrupt object is mistaken for verified evidence. | Apply ADR-002. Authorize first, bind the envelope to trusted context, verify before use, audit access and quarantine failures. Protect old keys independently of backups. |
| Findings to release decision | A self-attestation, accepted risk, stale evidence or incomplete evaluation earns credit. | Apply ADR-003. Keep claims separate from observations. Require current evidence for credit. A mandatory gap or critical failure blocks a favorable decision regardless of score. |

## Local authentication policy

1. Require an explicit administrator name and a fresh, non-production password through a protected input stream. Do not put passwords in command arguments, images, environment files or examples. Reject oversized input before hashing. Do not silently trim or truncate a password.
2. Store a versioned Argon2id verifier with a fresh 16-byte random salt and a 32-byte tag. Select 65,536 KiB, 3 passes and 4 lanes from [RFC 9106 §4](https://www.rfc-editor.org/rfc/rfc9106.html#section-4). Use [Node's asynchronous Argon2 API](https://nodejs.org/download/release/v26.15.1/docs/api/crypto.html#cryptoargon2algorithm-parameters-callback) and fixed-length timing-safe comparison. Bound concurrent derivations and use a server-selected cost profile. Never hold database locks while deriving a hash.
3. Rate-limit before expensive work. Limit attempts per normalized login and by request source without trusting arbitrary forwarding headers. Avoid permanent lockouts and unbounded counter growth. Run comparable derivation work for unknown and disabled users. Use one generic authentication failure. Reject a disabled account even if it was disabled during derivation.
4. Return an opaque 32-byte random bearer credential only at successful login, with an absolute expiry and cache prevention. Store only its SHA-256 digest. Accept one Authorization bearer header, never query parameters or cookies. Expiration, revocation and account status are server-side checks. Logout revokes the presented session. If the authority is unavailable, deny access. Browser sessions, CSRF protections for cookies, directory login and account recovery need separate 1b verification.

## Scope and separation of duties

- Deny by default. Keep permissions separate from roles. A grant belongs to an organization and can be narrowed to a specific asset. Require an organization-wide registration grant to create a new asset. An asset grant never authorizes organization-wide actions.
- Resolve operations, runs, findings and evidence through their owning asset and organization. Check both scope and action before accessing storage, serving a cached result or returning a reference. An assessment read grant alone cannot release evidence bytes. An administrator has no implicit cross-organization bypass.
- Reject client-supplied identities, roles and permissions. A submitted assertion cannot authorize evaluation, risk acceptance or approval. Omit approval and risk-acceptance mutations until independent approver checks are enforced.
- Keep correlation IDs and the minimum necessary subject, action, target, UTC time and outcome in protected audit records. Omit credentials, verifier values, bearer tokens, keys, evidence bytes and raw exception text. A database administrator could rewrite local history without independent anchoring.

## Verification and residual exposure

For **1a-02**, race two bootstrap attempts, reject a retry and verify rollback after failure. Compare unknown, incorrect and disabled login paths. Exercise throttling and expiry, then replay a revoked token. Remove a role while a session is active. Try a different asset in the same organization and another organization using known valid IDs. Repeat on evidence and operation endpoints. Assert no protected bytes or internal errors are disclosed. Include positive controls for every denial test.

The host operator, running API and trusted supervisor can access sensitive material within their authority. Envelope encryption cannot prevent disclosure from a compromised authorized process. Local HTTP assumes a trusted development host and isolated service network. A stolen bearer token works until revoked or expired. Password throttling can delay legitimate logins. Rootless containers share the host kernel. These limitations preclude general hostile-code execution or production use of confidential data in this slice.
