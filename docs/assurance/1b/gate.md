# Milestone 1b · Synthetic single-host assurance

**Overall SME implementation assessment 7.5/10. Specification assessment 8/10.** These are engineering judgments for the bounded local product. The implementation score is the equal-weight mean of the eight dimensions below. The specification defines falsifiable gates and clear trust boundaries. Decisions about data custody, wider target authorization and production recovery are still needed.

**Disposition · Passed for the approved synthetic single-host scope at [8829d72](https://github.com/shoyt/ucap/commit/8829d72aa6faf6eda0e315f073531673e212c692).** [Core assurance 53041228463](https://github.com/shoyt/ucap/actions/runs/53041228463) passed on Ubuntu 24.04 with rootless Docker 29.10.2, Compose 5.8.1, PostgreSQL 18.7 and Chrome 158.0.8127.88. The main suite passed 45 tests with one skipped database case exercised in the isolated 18-test evidence suite. All 11 launcher tests passed. npm audit reported zero known vulnerabilities at run time. The installer, storage persistence and resource limits passed. All six independent report comparisons and 14 browser capture checks passed. The [artifact](https://github.com/shoyt/ucap/actions/runs/53041228463/artifacts/18360179690) has archive SHA-256 `2fe1ce3b6510f8274a01703c213d3903d5deeea7a4b01920acf1513abd3ade65`.

The [directory port collision](https://github.com/shoyt/ucap/actions/runs/53037856499) and [duplicate evaluator build](https://github.com/shoyt/ucap/actions/runs/53040505602) are recorded in the run record. Both corrections passed on the final revision. The next work is model-independent operation and policy validation. Additional assessment procedures require an explicit extension of the scope recorded in ADR-001. No real AI target has been approved for behavioral evaluation.

| Dimension | Score | Observations and limits |
| --- | ---: | --- |
| Architecture | 8 | Typed contract, isolated launcher, worker and API privileges. Single-host coordination only. |
| Security | 7 | Live authorization, independent sign-off, authenticated envelopes and separate recovery. No external audit or independent key custodian. |
| Correctness | 8 | Six pinned inputs, contradictory claims, stale evidence, scoped failure decisions and negative contract tests. Two static procedures only. |
| Reliability | 8 | Fencing, recovery, rewrap under concurrent publication and independent restore. Power loss and prolonged outages untested. |
| Maintainability | 7 | Shared contract cases and migration verification. Large web components and shell integration suites need continued attention. |
| Operations | 7 | Read-only diagnostics, credential recovery, SDK gate and test backups. Production capacity, rotation scheduling and off-host restoration remain open. |
| Documentation | 8 | Operator guides, source review, executable examples and run records. No independent administrator study. |
| Usability | 7 | Desktop and narrow workflows, keyboard verification and error recovery. Screen readers and human usability unassessed. |

## Reproduction

Use the pinned Linux runtime, trusted checkout, approved rootless Docker setup and synthetic fixtures described in the [installation guide](../../../README.md). Follow [development prerequisites](../../development.md). The [Core assurance workflow](../../../.github/workflows/verify.yml) installs locked dependencies without lifecycle scripts and runs lint, audit, compilation, the PostgreSQL queue suite and launcher tests. It then configures a disposable rootless daemon and runs `UCAP_RESULTS=results bash scripts/check-system.sh`. This replaces local test image tags and uses temporary projects. Never use a live project for these checks.

For a manual demo follow the [SDK quickstart](../../../sdk/javascript/README.md), then open [Asset registry](../../security/access.md#asset-registry) and inspect the new assessment. Use a separate scoped local reviewer for sign-off and [finding governance](../../security/governance.md). For the key exercise use the [rotation guide](../../security/rotation.md) and [restore rehearsal](../../security/restore.md). The [architecture](../../architecture.md) and [decisions](../../decisions/) explain the isolation boundary, evidence store, queue and scoring. Application code is in apps, shared libraries in packages, the independent client in sdk/javascript, schema migrations in db, the evaluator in evaluator and deployment checks in scripts and tests.

## Evidence map

Use the [run record](README.md) for revisions, failures, fixes and test conditions. GitHub retains assurance-results for 14 days. For runs with verification.json, compare its revision with the commit being reviewed. Digests support local comparison and provide no independent attestation. The complete workflow conclusion matters even if individual artifacts exist.

| Gate | Evidence and procedure |
| --- | --- |
| 1b-01 | Repeat the [1a checks](../1a/README.md). Inspect host.txt, runtime.txt, vitest.json, evidence-tests.json, launcher.txt, isolation.ndjson and the six fixture JSON reports. The isolated evidence suite runs the database case skipped by the first Vitest pass. |
| 1b-02 | directory.txt covers actual OpenLDAP, group membership, subject mismatch, same-name local and LDAP accounts, certificate failure, outage and recovery. Microsoft AD interoperability remains untested. |
| 1b-03 | access.txt, system.txt and directory.txt cover restricted grants, teams, service credentials, revocation mid-job, self-approval denial, risk expiry and independent remediation. Inspect users.png, teams.png, services-mobile.png and governance captures. |
| 1b-04 | system.txt and access.txt cover cancellation, missing keys, replay, concurrent publication, retained pending data, separate restore and historical reads. Inspect both rotation captures. |
| 1b-05 | Assets, review and lineage captures, lineage-error.png and inspection-trace.json cover scoped counts, initiation, queue history, evidence, approval, failure and keyboard retry. Counts are scoped request metrics. No global compliance score is presented. |
| 1b-06 | sdk.txt, system.txt and access.txt cover the local package, generated types, account scopes, request replay, cancellation and real passing and blocked CI exits. |
| 1b-07 | host.txt, access.txt and system.txt exercise prerequisites, migrations, installer, diagnostics and curated mappings. The [source check](../../frameworks.md) runs separately against the pinned publisher workbook. |

The approved UCAP self-check observes only the numeric final container user declaration and agreement of direct dependency declarations with the lockfile. It does not inspect all workspaces, dependency safety, actual runtime privileges or the entire NIST framework. Synthetic evidence remains mandatory. No approval for external publication, production workloads, arbitrary code execution or expanded collection is implied.
