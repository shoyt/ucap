# Milestone 1a · Verification record

**Overall SME assessment of the implemented local slice — 7/10.** This is an engineering judgment about the tested scope, with moderate confidence. The separate **specification assessment is 8/10** for explicit trust boundaries, staged gates and falsifiable outcomes. Release scope, organizational policy and independence of future review still require decisions. Both ratings are distinct from the mechanical two-control score.

**Disposition — pass for the six approved local snapshots and two static procedures only.** The [acceptance matrix](../../../TODO.md) records the basis for each criterion. This is not product certification, a production security review or an independent third-party audit. No expansion to arbitrary repositories, hostile code, sensitive inputs or external publication.

## Run record

- Source revision `f90ff2a1a31af0f1529da5055e920c09192b4617` on 2026-12-31. Final rerun approximately 17:09–17:11 UTC. The documentation and result files are recorded separately. Run from the repository root on Windows 11 Pro 26H2 with WSL 2, Ubuntu 24.04.5, kernel 6.18.58.1, Python 3.12.3, 12 logical CPUs and about 15 GiB visible to Linux.
- Node 26.15.1 LTS, npm 11.21.3, TypeScript 7.1.2, Vitest 5.1.2, Biome 2.6.12, NestJS 12.8.0, PostgreSQL 18.7, rootless Docker 29.10.2, Compose 5.8.1. Linux image IDs and snapshot hashes are in the reports. Rebuilding the same sources can yield a different OCI image ID.
- The [installer and operator demo](../../../README.md) use Compose, service-specific database roles and persistent volumes. Tests used independent, short-lived deployments. No persistent administrator account was provisioned by the tests.
- [Architecture and ER diagram](../../architecture.md) · [threats](../../security/threat-model.md) · [isolation](../../decisions/001-isolation.md) · [evidence and key rotation](../../decisions/002-evidence.md) · [jobs and scoring](../../decisions/003-jobs-scoring.md) · [framework import](../../frameworks.md) · [OpenAPI](../../../contracts/openapi.json).

### Reproduce from PowerShell

```powershell
$env:Path = "$env:ProgramFiles\nodejs;$env:Path"
$env:UCAP_JOB_DB_TEST = '1'
npm.cmd ci --ignore-scripts --no-audit
npm.cmd audit
npm.cmd run check
npm.cmd test -- --reporter=default --reporter=json --outputFile.json=.local/vitest.json
wsl -d Ubuntu-24.04 --exec env UCAP_RESULTS=.local/gate bash scripts/check-system.sh
```

The WSL script builds both images and runs isolated test projects. Only launch on a trusted checkout matching the approved snapshot pins. It recreates the operator's local image tags and records the current evaluator image ID. Keep the daemon and Ubuntu session alive throughout. For the service deployment run `wsl -d Ubuntu-24.04 --exec bash scripts/start.sh`.

For a source recheck on a PowerShell host allowing local scripts, run `.\scripts\verify-ssdf.ps1`. On this restricted host the same digest, duplicate and identifier checks ran inline from the repository root. [The timestamped source check](source-check.json) records the final table URL and both task IDs.

### Actual verification

| Artifact | Outcome and bounds |
| --- | --- |
| [Vitest](vitest.json) | 42 passed, zero failed, one Linux-only test skipped here and executed separately. Includes identity, contract resolution, scoring, real concurrent queue and encryption tests. File names normalized for portability. Clean install, compilation, Biome and npm audit passed. npm reported zero known vulnerabilities on this run. |
| [Evidence suite](evidence-tests.json) | 18 passed, including the 17 overlapping unit cases and the Linux PostgreSQL integration. A writer exited before commit. Pending bytes were unusable, retry succeeded, interrupted rotation resumed and the mounted historical key restored access. Tested corrupt data, wrong context, key reuse, scope, retention and legal hold. No physical power loss or full backup restore tested. |
| [Launcher](launcher.txt) and [isolated observations](isolation.ndjson) | Ten launcher tests passed. Six actual isolated evaluations agreed with expected outcomes. Operator failure paths include mocked missing features, lost lease and cleanup. Host-level denial and timeout probes are in ADR-001. |
| [System assertions](system.txt) | All five migrations initialized and replayed without losing the first account. Actual CLI, public API, database and file storage exercised. Rejected bootstrap reuse, invalid login, wrong scope, disabled account, expired or revoked session, stale version, conflicting idempotency key and out-of-scope registration. Throttling worked. Evidence byte modification produced quarantine and prevented a favorable read. |
| [Worker integration](../../../tests/jobs.test.ts) | Two-job bound, duplicate submissions, short claims, permission constraints, real claim process exit, stale fence, cancellation, retries, exhaustion and recovery. Simulated expiration by advancing database timestamps in an isolated database. No sustained load measurement. |
| [Scoring tests](../../../tests/profile.test.ts) | Conflicting, missing, stale, unsupported and unresolved decisions gain no credit. A separate synthetic policy fixture excludes a control only for a justified, independently authorized, in-scope reviewer. Caller-supplied approvals cannot enter through the evaluator or public API. This tests the policy calculation only. No production exclusion or risk administration is exposed. |
| [Local pipeline](../../../scripts/check-system.sh) | Passed. The [GitHub Actions configuration](../../../.github/workflows/verify.yml) has not run on a hosted runner. No push or external deployment was performed. |

Exact procedures are `container-user` and `lock-consistency` in `ucap-static@1.0.0`. The organization-defined profile is `fixture@1.0.0`, scored by `weighted@1.0.0`. Equal weights, mandatory rules, 24-hour freshness window. Each assessment records a distinct authorization, time, target digest, image ID and evidence reference. The local volume contains encrypted observations during execution. The linked files are authorized, non-secret JSON exports for the controlled test run. Disposable volumes were removed. Reports represent the observation time only.

| Snapshot and retained evidence | LOCAL-01 declared USER | LOCAL-02 root lock entries | Score | Coverage | Gate |
| --- | --- | --- | ---: | ---: | --- |
| [Good](good.json) | Verified | Verified | 10 | 100% | Pass |
| [Bad](bad.json) | Failed | Failed | 0 | 100% | Blocked |
| [Contradictory](contradictory.json) | Failed | Failed | 0 | 100% | Blocked |
| [Incomplete](incomplete.json) | Insufficient | Insufficient | 0 | 0% | Blocked |
| [Unsupported](unsupported.json) | Unsupported | Unsupported | 0 | 0% | Blocked |
| [UCAP configuration](ucap.json) | Verified | Verified | 10 | 100% | Pass |

The negative and contradictory observations matched, including a root declaration and a dependency mismatch. The supplied [attestation](../../../tests/fixtures/contradictory/attestation.json) did not influence the result. Aging the good result by two days in the disposable database blocked it. No NIST task or framework received a coverage or verification claim.

## Initial ACE self-evaluation

The following implementation judgments use a 0–10 scale for the demonstrated slice. A 5 denotes useful partial verification, a 7 a functioning local workflow with negative tests, and higher scores require broader independent evidence. The overall rating rounds the equal-weight mean of assessed dimensions. Missing dimensions are excluded and disclosed.

| Dimension | SME rating | Basis and limits |
| --- | ---: | --- |
| Architecture | 8 | Separate runtime credentials, supervisor, evaluator and storage. The trusted local launcher is operationally manual. |
| Security | 7 | Scoped authorization, authenticated storage, offline runtime checks and tamper rejection. Host and runtime administrators remain trusted. No external penetration test. |
| Correctness | 8 | Actual positive, negative, unsupported, missing and contradictory cases. Only two narrow procedures were exercised. |
| Reliability | 7 | Bounded leases and retry tests, interrupted publication and rewrap. No power-loss or whole-system restoration evidence. |
| Maintainability | 7 | Strict TypeScript and versioned contracts. Runtime policies and SQL remain small and specialized. No independent maintainability review. |
| Operational readiness | 5 | Repeatable install and recovery probes. No production sizing, high availability, audited backup restoration or hosted CI result. |
| Documentation | 7 | Runbook, ADRs, threat model, schemas and retained examples. External operator walkthrough pending. |
| Usability | Not assessed | Automated CLI assertions verify functionality. No human usability study or GUI. |

The two machine checks on UCAP establish a final numeric USER declaration and seven matching direct root pins. They say nothing about runtime privilege, workspace dependency completeness or transitive safety.

## Handoff

Keep execution limited to the owner-approved snapshots. Missing `io.weight`, actual disk quota enforcement, detailed telemetry, audit anchoring, release signing, backup verification and administration workflows remain open. Revisit measured limits before changing concurrency. No technical waiver is recorded. The next milestone is 1b, beginning with a fresh 1a regression, isolated LDAP and separate local recovery. External publication, credentials, trust-boundary expansion and release licensing remain owner decisions.
