# Engineering scorecard and acceptance rubric

**Status: qualification in progress. Current per-dimension floor has not been established.**

The January 1 source/log review at `1eb9266` was an expert judgment, not a threshold measurement. Architecture 8.6, security 7.8, correctness 7.4, reliability 8.5, maintainability 7.8, operations 6.7, documentation 9.1, usability 7.3; mean 7.9. Preserve these as the prior SME baseline, not scores for the new revision.

Use the following stable one-point criteria within each dimension, with a documented exact candidate, commands, artifact ids/digests and limitations for each disposition. Each verified criterion earns one point. Unverified, partial, blocked and failed criteria earn no acceptance credit; mark unassessed rather than implying implementation has zero quality. Approved non-applicability must be documented by the owner before adjusting the denominator; no missing evidence may be excluded. Report verified points, denominator, uncovered criteria and unrounded score (10 × verified applicable points / applicable points). All mandatory gates in AGENTS.md and TODO.md are separately conjunctive. A 9.0 floor in each dimension does not replace production scope authorization, independence, or other release blockers. No retroactive changes to weights or criterion definitions to engineer a pass.

## Architecture and design

| ID | One-point acceptance criterion |
| --- | --- |
| A01 | Current context/container/data diagrams match runtime dependencies and trust boundaries; conformance checks executed. |
| A02 | All implemented public operations, browser and SDK use one verified contract and authorization boundary, with no undocumented divergence. |
| A03 | Every supported immutable profile derives its procedure set, control outcomes, scoring and approval without hardcoded cardinality; positive and negative system regressions pass. |
| A04 | Control-plane, supervisor and evaluator isolation verified in actual candidate; no socket, keys or database credentials delivered to parser. |
| A05 | Database invariants, constraints, role grants and transaction boundaries mapped and exercised with real PostgreSQL. |
| A06 | Durable queue, fencing, cancellation, CAS and idempotency boundaries demonstrated under competing work and lost responses. |
| A07 | A reviewed profile/procedure extension is independently reproduced with precise scope and no unauthorized executable registration. |
| A08 | Fresh installation, migration, compatible upgrade and rollback/recovery demonstrated on supported configurations without rewriting applied migrations. |
| A09 | Dependency and infrastructure choices justified by measured resource/failure behavior; no unnecessary privileged or duplicate infrastructure. |
| A10 | Independent architecture review traces all applicable invariants, open risks and intended production boundaries to current evidence. |

## Security

| ID | One-point acceptance criterion |
| --- | --- |
| S01 | Versioned applicable framework/control and threat matrix links each security invariant to positive and negative evidence. |
| S02 | Local/LDAP authentication, bootstrap and recovery, token expiry/revocation and throttle fail closed in actual service tests. |
| S03 | Tenant/asset authorization, separation of duties, escalation and concurrent revocation verified at relevant read/commit boundaries. |
| S04 | Injection, duplicate/malformed JSON, web attack classes, unsafe paths and denial-of-service controls challenged with bounded real tests. |
| S05 | Effective isolation and hostile-input constraints verified on each approved target host, not merely expressed in container settings. |
| S06 | Sensitive-data and crypto inventory, containment, key/nonce limits, official vectors and context/integrity negatives verified. |
| S07 | Versioned key provider, rotation, provider outage, historical retention/recovery and independent custody verified within approved scope. |
| S08 | Authenticated production transport and applicable certificate lifecycle, trust, hostname, expiry and revocation negatives verified. |
| S09 | Current dependency/image/secret/static scans, SBOM and authenticated provenance meet mandated release thresholds. |
| S10 | Independent penetration, cryptographic and security review completed; unresolved critical/high risks absent and scope qualified. |

## Functional correctness

| ID | One-point acceptance criterion |
| --- | --- |
| C01 | Every supported API operation and error documented and executed with valid and invalid request/response contracts. |
| C02 | Version-only concurrency, stale rejection, replay and historical receipt continuity verified across all mutation schemas and clients. |
| C03 | All approved assessment procedures compared against independently established expected outcomes, including contradictory claims. |
| C04 | Versioned exact control completeness and eligibility enforced for every passing profile; malformed, missing, duplicate and stale evidence cannot approve. |
| C05 | Independent recomputation of score, coverage, severity, uncertainty, justified exclusions and gate matches expected results. |
| C06 | Governance and historical approval are independent from score and evidence; deny invalid or stale transitions and self-approval. |
| C07 | Boundary, malformed, duplicate, ambiguous, oversized, unsupported and no-test target cases exercised with fail-closed semantics. |
| C08 | AI/model/tool and MCP policy prevents target instructions from changing evidence, scope, or authorization; real approved behavioral negative control passes. |
| C09 | Mandatory production line, branch/basic-block, decision-edge, critical-invariant and mutation gates passed; uncovered paths reviewed. |
| C10 | All mandatory integration, system and browser regressions pass on the exact candidate without hidden skips or unexplained regressions. |

## Reliability and resilience

| ID | One-point acceptance criterion |
| --- | --- |
| R01 | API, supervisor and evaluator termination/restart tested with traceable bounded recovery. |
| R02 | Claims, fencing, heartbeat expiry, lost acknowledgement and retry exhaustion tested without duplicate durable effects. |
| R03 | Concurrent write/cancel/revocation and combined failures tested with reconciliation and bounded recovery. |
| R04 | Automated dispatch and persistent reassessment verified through restart, missed/repeated schedule, permission change and saturation. |
| R05 | Database, storage and resource exhaustion exercise fail-closed result behavior and actionable recovery. |
| R06 | Concurrent key rotation, interruptions and historical readability verified across restored state. |
| R07 | Scheduled consistent backups/retention and automated restore negative tests verify required data and historical keys. |
| R08 | Off-host independent recovery drill measures actual data loss and end-to-end service restoration against both objectives. |
| R09 | Representative capacity and load/failure trials identify first bottleneck, limits, tail latency and recovery. |
| R10 | Full final 24-hour immutable-candidate soak completed and reconciled after preceding applicable gates. |

## Maintainability and extensibility

| ID | One-point acceptance criterion |
| --- | --- |
| M01 | Strict typing, formatting and strongest practical static checks pass with zero unresolved errors and reviewed warnings. |
| M02 | Versioned API, generated client declarations and real examples are checked for semantic and structural drift. |
| M03 | Domain invariants have cohesive implementation boundaries; duplicated divergent policy assumptions are removed or explicitly checked. |
| M04 | Migration checksums, repeat installation, upgrade and supported rollback are tested without historical rewrites. |
| M05 | Mandatory source coverage measured per language/package across unit and real-process/system execution. |
| M06 | Critical mutation catalog detects 100%; general non-equivalent mutation detection meets minimum with retained inventory. |
| M07 | Dependency/licensing inventory, pinned toolchain, and reproducible installation/build verification are current. |
| M08 | Controlled new profile/procedure and SDK change exercises the extension workflow without violating trust boundaries. |
| M09 | Review of complexity, error handling, lock order and sensitive code recorded; meaningful findings fixed and regressed. |
| M10 | Fresh independent reviewer can reconstruct build, system qualification and component responsibilities from exact revision. |

## Operational readiness

| ID | One-point acceptance criterion |
| --- | --- |
| O01 | Approved target preflight and secure production topology constraints verified; no unauthorized network exposure. |
| O02 | Reliable supervised dispatcher/reassessment and actual end-to-end readiness verified under stalled/unavailable components. |
| O03 | Structured logs, correlation and metrics cover all material lifecycle/security failures without sensitive disclosure. |
| O04 | Alerting, escalation and recovery of monitoring verified through approved synthetic destinations. |
| O05 | Automated encrypted backup, retention, recovery and key-dependency checks operate with documented custody. |
| O06 | Approved RPO/RTO measured off-host; availability verified over the objective's measurement window, including monitor gaps. |
| O07 | Performance/resource thresholds and tested sizing, saturation, load and first bottleneck are documented and verified. |
| O08 | Installer, deployment, upgrades, rollback, incident response and decommissioning exercises verified on applicable host. |
| O09 | Release integrity, signer trust, candidate digests, fresh scans, independent build/review and final 24-hour soak verified. |
| O10 | Independent operator and product owner approve exact supported release scope, service objectives and procedures. |

## Documentation and traceability

| ID | One-point acceptance criterion |
| --- | --- |
| D01 | README and architecture, data, trust and lifecycle diagrams accurately identify actual capabilities and limits. |
| D02 | Complete OpenAPI, client docs and API examples match current contract, including version and migration notes. |
| D03 | Threat model, framework/version provenance, applicability and anti-certification limitations remain accurate. |
| D04 | Independently reproduced methodology, profile policies, evidence and scoring are traceable to immutable revisions. |
| D05 | Install, administration, upgrade/rollback and SDK examples executed and checked for usability. |
| D06 | Operational, recovery, incident, capacity, custody and security disclosure runbooks exercised or explicitly blocked. |
| D07 | Requirement, implementation, test, command, actual result and artifact hashes linked for every applicable criterion. |
| D08 | Historical failed/skipped/blocked observations preserved; current candidate evidence distinguished from history. |
| D09 | Repository metadata, contribution/reuse policy and license ambiguity resolved through authorized action. |
| D10 | Scorecard, risks and owner-only handoff independently reviewed; no unsupported quality, readiness or compliance claim. |

## Usability and accessibility

| ID | One-point acceptance criterion |
| --- | --- |
| U01 | Each authorized role can perform all implemented workflows using real API-backed UI and correct permission-dependent actions. |
| U02 | Evidence, findings, current gate, history, uncertainty, remediation and approval are distinguishable and actionable. |
| U03 | Browser end-to-end tests cover normal, denied, malformed, interrupted, expired-session and recovery behavior. |
| U04 | Keyboard-only navigation and focus restoration tested across every implemented user journey. |
| U05 | Automated accessibility checks cover all rendered states and show no unresolved applicable WCAG 2.2 AA violations. |
| U06 | Independent human screen-reader and assistive-technology review of applicable journeys passes or defects are corrected. |
| U07 | Contrast, responsive layouts, accessible charts/tables and large text verified across supported viewports. |
| U08 | Loading, empty, failure, retry, destructive confirmation and validation feedback verified with real service data. |
| U09 | SDK/CLI installation, authorized registration, polling, cancellation and evidence inspection reproduced by independent user. |
| U10 | Independent operator/assessor/reviewer usability review produces no unresolved material usability defects. |

## Feature maturity and enterprise integration (supplemental ninth dimension)

This dimension is a prospective requirement added in response to the feature-maturity critique, not a retrospective adjustment of the original eight scores. Track the approved-scope implementation and production capability separately. Apply the same 9/10 floor and mandatory scope and security gates.

| ID | One-point acceptance criterion |
| --- | --- |
| F01 | Authorized read-only repository source adapter ingests immutable pinned revisions, verifies identity and digests, and rejects unapproved scope. |
| F02 | Bounded fetch, safe parsing, archive/path, submodule/large-file, credential and egress restrictions verified with hostile synthetic inputs and approved deployment. |
| F03 | Authenticated inbound CI/CD trigger verifies signatures/freshness, tenant/asset scope, deduplicates events, and denies tampered/unauthorized/stale delivery. |
| F04 | Event-to-durable-queue-to-terminal-result workflow runs autonomously, including retried, duplicated, out-of-order and interrupted delivery. |
| F05 | Reassessment of changed immutable snapshots and revoked access is verified without altering historical evidence or allowing stale approvals. |
| F06 | Scoped CI gate publishes deterministic machine-readable findings and outcome through the documented SDK/API; failure and unsupported cases fail closed. |
| F07 | Supported hosted/private topology, actual segmentation and authenticated transport are validated using an approved representative integration. |
| F08 | Supported installation/upgrade, including applicable cross-distribution logical migration, interruption, rollback and independent recovery, demonstrated with evidence and historical keys. |
| F09 | Authorized multi-user platform workflow with representative repository, CI integration, findings, remediation, reviewer and audit lifecycle independently reproduced. |
| F10 | Product owner and independent reviewer verify supported production feature scope and representative live integration; no synthetic-only evidence is represented as live maturity. |

## Current disposition

The earlier source/log review provides a baseline for work prioritization. It does not certify the new candidate. The version-contract and approval changes required new hosted full regression. Historically, at `c251da0` the control-plane and profile-aware sign-off tests passed, then the enlarged full system suite reached its production request-rate ceiling before rotation completed. A paced regression is required. Record each criterion against the exact final candidate before calculating the floor. Do not turn a successful narrow fixture assessment into a project-level 10/10.


**Newer exact hosted checkpoint (synthetic, not qualification).** [Candidate `76a56f8`](https://github.com/shoyt/ucap/actions/runs/53290740333) completed the complete integrated disposable rootless system and its signed proof replay (130 indexed test results; 366/366 designated partial critical mutants; 708/732 selected and 708/2375 full-inventory general mutants; 1754/1928 JS/TS source lines; 777/2002 strict JS/TS branches; 1383/2416 independent decision edges; 2932/3049 Python lines; 710/764 Python arcs). Artifact 18463418714, SHA-256 `d4fcc5d0b95964cfdfd1c0652f55db329f3484d74801fa5fcbf6a84b41d5ea47`, hosted internal verification only. The thresholds on JS/TS lines, strict branches, independent decision edges and full general mutation remain unmet; other conjunctive requirements, independent retrieval/replay, portable deployment, real scope and final 24-hour candidate soak remain open. See [exact measurements and failures](COVERAGE.md). Later source changes and running checks do not inherit this result.

**Newer exact hosted checkpoint (synthetic, not qualification).** [Candidate `c1ae9ec`](https://github.com/shoyt/ucap/actions/runs/53293472889) passed the full integrated disposable rootless system and two signed proof replays of 134 indexed results. All 482 designated partial critical mutations detected; general 1013/1049 selected, 1013/2375 full inventory (42.65%), one infrastructure error and 1326 unselected; JS/TS source-line union 1760/1928 (91.29%), strict locations 1003/2002 (50.09%), independent decision edges 1463/2416 (60.55%); Python lifecycle 2948/3065 lines (96.18%) and 710/764 arcs (92.93%). Artifact 18465561457 (3,752,591 bytes), SHA-256 `9a3f3869ca08603867c6272bc435b89b28ecba154407f345197a5d5cdbd878eb`. Subsequent SDK and evidence-store candidates failed their control-plane gates (assertion evidence and formatting respectively); successor changes must be verified. See [exact evidence and failures](COVERAGE.md). Do not infer final candidate, release, independent replay, soak or production qualification.
