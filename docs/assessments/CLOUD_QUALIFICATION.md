# Cloud-first qualification sequence

The implementation and verification order is cloud-first, followed by
portable deployment. This is not an authorization to access arbitrary
repositories, copy credentials, expose a service publicly, or deploy to
an independently administered host. The current hosted verification
environment is disposable GitHub Actions; it is not a persistent hosted
UCAP service. Keep the development loopback defaults, approved synthetic
fixtures, isolated evaluator and existing owner-action boundary.

## Phase 1: complete integrated functionality in the cloud

For each increment, specify the acceptance test and negative controls
before claiming implementation complete. Exercise the same production
code in a disposable environment with synthetic data and retain exact
revision, commands, outcomes, source fingerprints and artifacts.

| Workstream | Acceptance evidence required |
| --- | --- |
| Entire existing vertical slice | Real database, API, worker, evaluator, browser, SDK, LDAP; every role and supported profile; evidence, audit, remediation, decisions, expiry, cancellation and version conflicts |
| Autonomous orchestration | Durable dispatch and persistent reassessment across restart, missed schedules, duplicate delivery, backlog, permission change, and loss of worker/dispatcher |
| Repository source | Read-only immutable synthetic Git snapshot adapter, exact approved identity and digest, path/size/credential/egress restrictions, fail-closed rejection of unauthorized source |
| CI integration | Signed synthetic inbound event, replay/freshness and asset authorization, deterministic idempotency, terminal gate, evidence and failure behavior |
| Product interface | Complete API and browser workflows, keyboard and accessibility checks, responsive, empty, denied, interrupted, expired and recovery states |
| Verification | Reconciled source inventory; real-process and browser coverage, Python/shell coverage, independent decision-edge and mutation measurements, database and security invariants, no hidden skips |

Do not use an external repository or credential merely to demonstrate an
integration. Use approved pinned synthetic examples first; actual
networked scope requires explicit authorization. No feature is declared
production-qualified on this phase's evidence alone.

## Phase 2: portable deployment and pre-deployment gate

Create reproducible automated qualification on fresh supported
configurations before asking the owner to install anything:

- Test pinned images, toolchain, installer preflight, startup,
  end-to-end readiness, supervision and failure recovery.
- Verify authenticated TLS boundary, default-deny network topology,
  certificate lifecycle and failure behavior, while retaining loopback
  fixture mode.
- Test versioned key-custody interface using synthetic identities,
  independent backup/rotation/recovery, loss/outage/revocation, and
  prevent unencrypted fallback.
- Exercise clean install, checksummed forward migration, applicable
  cross-distribution logical migration, interruption, rollback, and
  restoration of an intact independently retained prior generation.
- Exercise encrypted backup, automated restore, telemetry, alerts,
  defined workload, saturation and measured recovery using authorized
  test infrastructure.
- Produce an exact-candidate evidence bundle and pre-deployment
  verification commands. Require the conjunctive AGENTS.md quality,
  security, coverage, mutation and release gates, including the final
  24-hour candidate soak. Keep the nine-dimension scorecard at a minimum
  9/10 per dimension, target 10/10, without substituting scores for gates.

Only then request actual external host access, production source and
credentials, certificate/key custody, independent validation and other
decisions listed in [OWNER_ACTIONS.md](OWNER_ACTIONS.md). Do not equate
success in disposable cloud CI with availability of an externally
deployed service. Record remaining blocker dispositions explicitly.
