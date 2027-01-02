# Security invariant register

This initial register maps existing tested boundaries to the permanent critical mutation program. It does not establish that every critical mutation was exercised. Add one stable mutant identifier and behavioral positive/negative test per invariant; require 100% verified applicable critical invariants and 100% detected critical non-equivalent mutants.

| ID | Invariant | Principal implementation/test |
| --- | --- | --- |
| SEC-01 | A current authorized principal cannot read or mutate another tenant or ungranted asset. | [identity](../../packages/identity/src/index.ts), [resource API](../../apps/api/src/resources.ts), [access test](../../tests/access.sh) |
| SEC-02 | Revoked/expired/disabled credentials or changed grants cannot authorize new protected actions; claimed work is fenced when scope is removed. | [dispatch](../../apps/worker/src/dispatch.ts), [identity tests](../../tests/identity.test.ts), [access test](../../tests/access.sh) |
| SEC-03 | Only a live unexpired claim can publish one durable result; replay and cancellation cannot overwrite newer state. | [jobs](../../db/004-jobs.sql), [jobs tests](../../tests/jobs.test.ts) |
| SEC-04 | Evidence encryption and unwrap bind ciphertext, scope, object, key, version and snapshot; altered/missing/foreign data fails closed. | [envelope](../../packages/evidence/src/envelope.ts), [evidence tests](../../tests/evidence-pg.test.ts) |
| SEC-05 | Rotation cannot reuse keys incorrectly, orphan historical reads or advance after missing historical key. | [rotation](../../apps/worker/src/rotation.ts), [rotation test](../../tests/rotation.sh), [restore test](../../tests/restore.sh) |
| SEC-06 | Static target/evaluator cannot reach keys, host socket, unrelated data, network or override bounded procedure execution. | [launcher](../../scripts/launcher.py), [isolation tests](../../tests/isolation.py), [runtime checks](../../tests/isolation_runtime.py) |
| SEC-07 | Missing, failed, stale, contradictory or unsupported required evidence cannot improve a score or gate. | [profile](../../packages/core/src/profile.ts), [profile tests](../../tests/profile.test.ts), [system](../../tests/system.sh) |
| SEC-08 | Independent approval never bypasses exact versioned profile, evidence, scoped and current authorization, or self-approval denial. | [profile approval migration](../../db/015-profile-approval.sql), [system](../../tests/system.sh) |
| SEC-09 | Duplicate mutations preserve intent; changed intent, stale version and obsolete field are rejected. Historical ledger bytes remain unchanged. | [version migration](../../db/014-version-contract.sql), [contract](../../tests/contract.test.ts), [system](../../tests/system.sh) |
| SEC-10 | Risk/remediation/history cannot silently change an observation or produce favorable gate credit. | [governance](../../db/011-governance.sql), [governance tests](../../tests/governance.sh) |
| SEC-11 | Data backup and separate historical key recovery are consistent; incomplete archives and restored sessions fail closed. | [restore](../../tests/restore.sh) |
| SEC-12 | Untrusted prompts/model output cannot create evidence, tool authority or change policy; actual approved MCP negative controls are observed. | [guidance](../../packages/core/src/guidance.ts), [MCP probe](../../tests/mcp/probe.mjs), [guidance tests](../../tests/guidance.test.ts) |
| SEC-13 | Tampered/incomplete artifact, wrong identity and stale data cannot qualify trusted provenance. | [provenance](../../scripts/verify-provenance.py), [readiness tests](../../tests/readiness.py) |

| SEC-14 | Authentication admission protects password and LDAP verification against bounded guessing/resource abuse without charging verified success against the failure-only budget; session reuse preserves expiry and revocation and never trusts unverified forwarding headers. | Open: [identity](../../packages/identity/src/index.ts), [API](../../apps/api/src/main.ts), [identity tests](../../tests/identity.test.ts); add actual PostgreSQL/LDAP concurrency and availability regressions. |

| SEC-15 | Ambiguous duplicate JSON members (including escaped equivalents), excessive JSON depth, malformed encoding, body size and duplicate sensitive request headers are denied before dispatch or mutation. | [Request boundary](../../apps/api/src/request.ts), [unit tests](../../tests/request.test.ts), [system tests](../../tests/system.sh); exact hosted regression and mutation evidence pending. |

Extend this register to all reviewed web input, production transport, certificate lifecycle, secret containment, retention, scheduler, key custody and supply-chain boundaries. Pending new-candidate tests and independent review must remain explicitly unresolved.
