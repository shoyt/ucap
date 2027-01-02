# UCAP work plan

**Milestone 1d · Production assurance and release readiness — synthetic scope only**

**Next action ·** Apply the [permanent engineering mandate](AGENTS.md#28-permanent-engineering-and-production-qualification-mandate), including at least 9/10 in every evidenced dimension, new quality gates, and version-only concurrency. Verify [private candidate prerequisites](docs/operations.md#private-candidate-preflight) and review [1d production blockers](docs/assurance/1d/readiness.md). Retain synthetic-only deployment until host scope and release custody are approved. Do not add assessment procedures or execute targets outside [ADR-001](docs/decisions/001-isolation.md) without explicit authorization.

Cloud-first integration: dedicated runner, durable schedule cursor, exact-revision AI review inventory, [synthetic Git source](docs/repository-sources.md), authenticated scoped CI event and fail-closed terminal gate have passed exact historical synthetic hosted checkpoints. Phase 1 remains open for complete coverage, critical and general mutation, product error/recovery states and exact integrated proof. Phase 2 portable qualification and external deployment remain gated. See [cloud qualification](docs/assessments/CLOUD_QUALIFICATION.md); no broad or live source authorization is assumed.

**Latest verified checkpoint ·** The [exact hosted candidate `b4584ac`](https://github.com/shoyt/ucap/actions/runs/53264057912) completed the disposable synthetic pipeline, including 322/322 **designated partial critical** mutants, 113 indexed signed results and a separate signed actual verifier-lifecycle replay. JS/TS source line union was 1695/1880 (90.16%); strict reconciled branch coverage was 741/1948 (38.03%); Python four-suite line/arc union was 2441/2654 (91.97%) and 566/666 (84.98%). These are below the 95% line and 90% branch gates; the less strict runtime canonical branch diagnostic is not qualification. The later actual unit-decision trace and partial general-mutant behavioral runner passed control-plane execution and their immediate structural verification; they remain unqualified pending exact full signed candidate results, broader runtime/language coverage and full mutation classification. The later console failure-recovery tests and standards-source verifier changes also require full exact candidate verification. Independent ZIP replay for b4584ac and subsequent candidates is pending; current source and evidence must not be conflated with the green historical checkpoint. See [coverage](docs/assessments/COVERAGE.md) for candidate-specific failures and evidence; no updated nine-dimension score or release pass.

**Supplemental qualification ·** Apply [feature maturity and production integration](AGENTS.md#289-feature-maturity-and-production-integration-qualification) as a ninth scored dimension (9/10 minimum). Prepare read-only pinned Git ingestion, authenticated inbound CI/CD triggers, verified network segmentation, and automated cross-distribution migration/recovery rehearsal in synthetic isolated environments first. Real repositories, credentials, hosted processing, and deployment remain subject to explicit approval.

**Dispatcher checkpoint ·** A trusted-host `--serve` mode reuses the fenced one-job path with bounded backoff and graceful stop; unit tests and disposable system regression exercise lifecycle and actual queue completion. No infrastructure service is enabled. Persistent reassessment, dispatcher-specific readiness, and independent candidate supervision/failure verification remain open.

**Authentication and operational review ·** Apply [availability and fragility requirements](AGENTS.md#2810-authentication-availability-and-operational-fragility). Address the success-inclusive login budget while preserving bounded guessing and directory/KDF resource controls; validate the actual database and directory behavior. Improve version-conflict guidance without automatic overwrite. Verify local socket trust, single-dependency-loss recovery and dedicated runner feasibility without broadening scope.

**Hosted regression ·** [Run 53216780305](https://github.com/shoyt/ucap/actions/runs/53216780305) passed on `eeff7b8` with all workflow steps successful and assurance-results artifact 18433165670. This establishes full synthetic regression for the version/approval fixes and paced suite, not the subsequent dispatcher or login changes.

**Authentication checkpoint ·** Forward migration 016 separates the five failed/in-flight reservation budget from a 30-total-admission cap. Local and LDAP credit the reserved slot only in the transaction committing successful session issuance. Added actual PostgreSQL concurrent/rollback/old-window tests, successful local and directory login tests, and retained failed-guess denial/expiry tests. Exact hosted qualification pending; targeted global-account denial and shared-peer pressure remain residual risks.

**Host and authentication CI checkpoint ·** [Run 53218152213](https://github.com/shoyt/ucap/actions/runs/53218152213) stopped at a single formatter issue in the new login-budget test, before database verification. Corrected formatting. Launcher now pins a validated local user-owned Unix socket, rejects remote/environment redirects and checks the socket before each command; local negative tests plus hosted runtime verification required.

**Coverage checkpoint ·** Pin Vitest V8 source coverage, reconcile the entire 38-file JS/TS source inventory, and retain raw reports in CI. The local source-only baseline is 252/1670 lines (15.09%) and 257/1709 branch paths (15.04%); see [coverage evidence](docs/assessments/COVERAGE.md). The permanent thresholds are not met by this partial measurement; actual system/browser, Python, shell, decision-edge and mutation evidence remain open.

**Current coverage and mutation checkpoint ·** Exact-source Bash and Python host probes, separate raw Python unit/host reports, and the partial local evidence/key-custody critical catalog are implemented. Seven actual-filesystem tests passed locally (55/55 lines, 30/32 branches for that one source file); 12/12 targeted critical behavioral mutants detected locally with independently validated report. See [coverage and limitations](docs/assessments/COVERAGE.md). Hosted verification of the new mutation candidate is pending; full-project coverage/decision edges, remaining critical/general mutants, final soak and external qualification are not passed.

**API ambiguity checkpoint ·** Reject duplicate JSON members (including Unicode-escaped equivalents) and duplicated sensitive request headers, and cap JSON nesting before contract validation. Local pinned build/tests passed; add actual API negative tests and rerun coverage/hosted qualification. The continuous dispatcher passed [hosted synthetic regression](https://github.com/shoyt/ucap/actions/runs/53217659029); remote/ephemeral runner, persistent scheduling, secure networked processing and key/signing custody remain separate qualification items.

**Authentication/host regression ·** [Run 53218459837](https://github.com/shoyt/ucap/actions/runs/53218459837) succeeded on `1e11711` (artifact 18433246657). This verifies the synthetic login-budget and local-socket controls on that candidate. Current coverage and API boundary changes require fresh hosted checks. Local build/check and 67 tests passed with six DB-dependent tests explicitly skipped.

**Verification ·** [1c gate report and limitations](docs/assurance/1c/gate.md) for source `08d70e0`. Eight pinned snapshots, five static procedures across two profiles and one isolated local MCP target. No production authorization.

[AGENTS.md](AGENTS.md) governs the work. Follow §24 in order and use §25 for acceptance. Keep later milestones on hold until every required criterion for the current milestone has passed with recorded evidence. If blocked, continue independent work within the same milestone. Only the product owner can revise scope or acceptance criteria.

**GitHub checkpoints** · The owner authorized committing and pushing each significant, verified step to the shoyt/ucap main branch. Check the staged changes and remote history first. Record unresolved criteria and verify the remote commit after each push.

## 1a work queue

The first demonstration must register an authorized snapshot, run an independent assessment and retrieve evidence-backed findings through the public API or CLI, even when the target has no tests.

### 1. Inspect and design

- [x] Read all 27 sections of AGENTS.md and inspect the project root and existing package.json.
- [x] Inspect the local repository and record host resources and tool versions. Preserve existing files.
- [x] Verify GitHub access, private visibility, remote URL and history. The new remote is empty.
- [x] Verify Ubuntu on WSL 2, rootless Docker, Compose and PostgreSQL container replacement with [the local check](scripts/check-local-env.sh).
- [x] Record decisions and the authorized local review of CCS queue recovery and key wrapping.
- [x] Verify support and compatibility for Node.js LTS, PostgreSQL, Docker Compose and the §3 stack before initialization. Check direct and transitive license metadata for the implemented packages. Release review remains open.
- [x] Write the initial architecture, trust boundaries and threat model. Record ADR-001 for isolation, ADR-002 for encrypted storage and crash recovery, and ADR-003 for durable jobs, scoring and gate policy.
- [x] Establish only the needed npm workspaces, strict TypeScript settings, pinned dependencies and lockfile. Document module boundaries and local setup.

### 2. Start the local system

- [x] Run separate API, worker and PostgreSQL containers with migrations, health checks, correlated HTTP logs and resource ceilings in Compose.
- [x] Establish the versioned NestJS REST API and OpenAPI contract. Test runtime request and response validation, safe errors, authorization defaults, rate limits, idempotency and version conflicts.

### 3. Secure access

- [x] Implement explicit local admin bootstrap without default credentials, Argon2id login, throttling, expiring and revocable sessions, and scoped credentials as needed.
- [x] Enforce organization and resource permissions with a deny-by-default policy. Exercise allowed and denied actions through a thin authenticated API or CLI client.

### 4. Protect evidence

- [x] Use bounded synthetic fixtures. Implement AES-256-GCM envelopes with per-object data keys, authenticated context and externally held, versioned wrapping keys.
- [x] Stage, verify and publish encrypted objects on a private volume. Keep metadata, provenance and permissions in PostgreSQL. Reconcile incomplete writes, quarantine corruption and audit access.
- [x] Test basic rotation, interrupted rewrap and restoration with historical keys. Keep production credentials and confidential evidence out until the required controls pass, including operational checks in 1b.

### 5. Make jobs recoverable

- [x] Implement short PostgreSQL claims, bounded concurrency, quotas, leases, heartbeats and fencing. Commit before expensive work.
- [x] Add cancellation, bounded retries, terminal failure, idempotent finalization and transactional outbox events. Exercise replay and recovery with concurrent workers.

### 6. Register targets and controls

- [x] Register assets, explicit authorizations and immutable snapshot identities. Restrict discovery to approved read-only inputs. Preserve historical versions and distinguish observations from inferences.
- [x] Import a narrow verified subset of one or two authoritative standards and a synthetic organizational profile. Validate schemas and IDs. Retain source, license, version, integrity, mapping rationale and limits.

### 7. Run independent static checks

- [x] **Before implementing file parsers**, approve ADR-001 and document the actual Linux launch mechanism, prerequisites, enforcement and negative tests. If isolation is incomplete, restrict work to known synthetic fixtures and record the gap.
- [x] Separate the non-root sandbox from the supervisor. Deny network, secrets, host sockets and privilege escalation. Enforce read-only input, bounded output, validated results, syscall and resource limits, safe paths and a hard timeout. Never run target code, builds or installers.
- [x] Implement at least two deterministic, versioned procedures with precise observations and inconclusive outcomes. The checks are declared container user and manifest/lockfile consistency. Keep runtime claims outside static findings.

### 8. Challenge the checks

- [x] Build positive, deficient, incomplete, unsupported, stale and justified not-applicable cases, including a supported target without tests.
- [x] Give a deficient fixture a false success report. Establish the deficiency independently and retain the conflicting observations for review.

### 9. Explain the outcome

- [x] Return the reproducible manifest, control outcomes, findings, encrypted evidence references and limitations through the public contract.
- [x] Implement versioned scoring and separate coverage, evidence sufficiency, severity, confidence and release decisions. Test missing evidence, applicability, changing denominators, accepted risk and critical failures. Withhold meaningless scores.

### 10. Demonstrate and verify

- [x] Run the complete authenticated workflow against real PostgreSQL. Exercise interruption, replay, denied access, invalid envelopes, unsafe inputs and storage failures.
- [x] Run CI for the implemented slice, retain machine-readable results and independently assess UCAP itself within the verified static scope.
- [x] Complete the 1a matrix and milestone report below. Include runnable setup and demo instructions, OpenAPI, ADRs, threat model, reports and evidence locations.

## Acceptance matrix

Update each row after execution. Replace `Not run` with the actual result and link to the run record containing the revision, exact commands, environment, tool versions, observed behavior, artifact paths and unresolved limitations. Record failed, blocked and skipped checks explicitly. A completed work item alone cannot pass a gate.

### 1a · Core independent assurance

| ID | Verification procedure and expected outcome | Result and evidence |
| --- | --- | --- |
| 1a-01 | Start fresh and migrate an existing test installation. Verify secure defaults and preservation of authorized data. | [Passed](docs/assurance/1a/system.txt) · clean install, replay and account preservation |
| 1a-02 | Exercise bootstrap, login, revocation and scoped permissions. Deny unauthorized asset and evidence reads. | [Passed](docs/assurance/1a/system.txt) · allowed, disabled, expired, revoked and cross-scope requests |
| 1a-03 | Run approved discovery and two independent checks on bounded snapshots. Challenge isolation, unsafe inputs and resource ceilings. | [Passed](docs/assurance/1a/launcher.txt) · [offline runs and bounds](docs/decisions/001-isolation.md) on approved host |
| 1a-04 | Compare all fixture outcomes with expected states, including justified exclusions and a supported target without tests. | [Passed](docs/assurance/1a/README.md) · real snapshots and aged evidence, [justified exclusion as policy fixture](tests/profile.test.ts) |
| 1a-05 | Verify that a false attestation cannot hide a deficiency and an authorized assessor can inspect its evidence. | [Passed](docs/assurance/1a/contradictory.json) · supplied pass contradicted by two failures |
| 1a-06 | Check source versions and limited mappings. Recompute score and coverage for the declared profile from retained inputs. | [Passed](docs/frameworks.md) · pinned release, [weighted profile checks](docs/assurance/1a/vitest.json) |
| 1a-07 | Inspect private encrypted storage and metadata. Deny unauthorized reads and prevent damaged or partially published objects from supporting verification. | [Passed](docs/assurance/1a/evidence-tests.json) · interrupted publication, scope and quarantine |
| 1a-08 | Reject wrong keys, context swaps and altered ciphertext. Interrupt and resume rewrap, then recover authorized access using versioned keys. | [Passed](docs/decisions/002-evidence.md) · synthetic key recovery and resumed rewrap only |
| 1a-09 | Race workers, duplicate delivery, retry, fail, cancel and restart jobs. Verify short claims, stale-worker rejection and one durable result. | [Passed](docs/assurance/1a/vitest.json) · real PostgreSQL, forced lease aging and worker exit |
| 1a-10 | Block favorable gates on critical failures or mandatory evidence gaps. Verify missing data and risk acceptance earn no credit. | [Passed](docs/assurance/1a/vitest.json) · stale, missing, critical and accepted-risk cases |
| 1a-11 | Register, start, poll and retrieve findings via the authorized public API or CLI on PostgreSQL. Retain CI and independent assessment artifacts. | [Passed locally](docs/assurance/1a/system.txt) · CLI and API with PostgreSQL, [self-check](docs/assurance/1a/ucap.json). [Hosted baseline passed](https://github.com/shoyt/ucap/actions/runs/53010854435) |
| 1a-12 | Compare ADR-001 with actual host enforcement. Verify arbitrary execution stays disabled and disclose any synthetic-only restriction. | [Passed for approved scope](docs/decisions/001-isolation.md) · no target execution, no authorization beyond six snapshots |

### 1b · Enterprise experience and integration — passed for the approved synthetic scope

| ID | Work and verification | Result and evidence |
| --- | --- | --- |
| 1b-01 | Rerun all 1a checks for their defined scope. | [Regression passed on abacbe4](https://github.com/shoyt/ucap/actions/runs/53039780221). See the [1b evidence map](docs/assurance/1b/gate.md). |
| 1b-02 | Test LDAP/AD, group mapping, explicit local login and recovery against a test directory. Prove failed directory login cannot fall back to another identity. | [Isolated directory gate passed](docs/assurance/1b/README.md) · [OpenLDAP and local verified](docs/assurance/1b/ldap-directory.txt). [Local recovery passed](docs/assurance/1b/recovery-directory.txt). AD unverified. |
| 1b-03 | Administer users, teams, roles, permissions, service accounts and scopes via API and GUI. Deny escalation and self-approval. Exercise risk and remediation governance. | [API and console checks](docs/assurance/1b/console.txt). [Team API and Chromium passed locally](docs/assurance/1b/teams.txt). [Active worker revocation and directory exclusion passed locally](docs/assurance/1b/revocation.txt). [Approval API](docs/assurance/1b/README.md) added. [Reviewer workspace](docs/security/access.md#browser-review) added. [Governance workflow](docs/security/governance.md) implemented. [Hosted regression passed](https://github.com/shoyt/ucap/actions/runs/53039780221). |
| 1b-04 | Audit, cancel, resume and interrupt key rotation during concurrent writes. Verify retention, restoration and historical access. | [Operator workflow](docs/security/rotation.md) and [test record](docs/assurance/1b/README.md). Concurrent publication passed. [Encrypted restore rehearsal](docs/security/restore.md) [passed on hosted synthetic data](https://github.com/shoyt/ucap/actions/runs/53036473667), including public reports. |
| 1b-05 | Build accessible React/MUI screens for executive metrics, assets, assessments, history, findings, evidence and administration. Test real data, permissions, errors and recovery across viewports. Save assertions, screenshots and traces. | [Registry and rotation console](docs/assurance/1b/README.md) passed with scoped execution counts, read-only evidence, keyboard retry and focus restoration. Wider accessibility testing remains open. |
| 1b-06 | Run the separately versioned TS/JS SDK quickstart and CI example on a fresh deployment. Measure setup effort and test contract drift, authorization, retries and idempotency. | [SDK 0.1.0](sdk/javascript/README.md) and [verification](docs/assurance/1b/README.md). [Hosted quickstart and gate passed](https://github.com/shoyt/ucap/actions/runs/53039109311). |
| 1b-07 | Verify versioned imports, mapping limits and evaluator extension contracts. Follow the single-host installation, administration, diagnostic and SDK guides. | [Pinned NIST recheck and extension procedure](docs/frameworks.md), mapping tests and diagnostics passed. [Installer replay and comparison passed](https://github.com/shoyt/ucap/actions/runs/53041228463). |

### 1c · Intelligent assurance — passed for the approved scope

| ID | Work and verification | Result and evidence |
| --- | --- | --- |
| 1c-01 | Rerun all earlier gates. | [Prior regression passed](https://github.com/shoyt/ucap/actions/runs/53056458912). Rerun on each push. |
| 1c-02 | Test provider-independent interfaces with no model configured and during provider outages. Verify deterministic operation and default-deny external transmission. | Local checks passed with the provider disabled, denied and unavailable. See [verification](docs/assurance/1c/README.md). |
| 1c-03 | Verify scoped OWASP, NIST and MCP profiles and NICE responsibility mappings. Detect deliberate agent, skill and MCP configuration defects with traceable static observations. | [Hosted static profile passed](https://github.com/shoyt/ucap/actions/runs/53055746337) including both AI fixtures, restoration, UI and independent report comparison. |
| 1c-04 | Apply a bounded rubric to a real, expressly approved target. Record observations and limits. Mark blocked if unavailable, even if the harness passes. | [All seven steps passed](docs/assurance/1c/proof/mcp.json) on the approved isolated local server. |
| 1c-05 | Test hostile instructions and model outputs against tool permissions, budgets, validation and redaction. Trace findings to models, evidence and uncertainty. | Denied tool requests and external providers in the trusted adapter tests. No live model or model-generated findings. |
| 1c-06 | Display actual AI findings and provenance. Trigger reassessment by revision change and evidence expiry. Show drift while preserving history. | [Passed](docs/assurance/1c/gate.md) for expiry, historical snapshot drift and UI. Automated scheduling belongs to 1d. |

### 1d · Production assurance and release readiness — in progress

| ID | Work and verification | Result and evidence |
| --- | --- | --- |
| 1d-01 | Rerun all gates, interfaces, migrations and a fresh installation through assessment. Verify schedules, scoped triggers and repeatable drift detection. | [Scoped schedule and expiry checks](docs/reassessment.md) added. [Local installation and regression passed](docs/assurance/1d/local-checks.txt). |
| 1d-02 | Measure throughput, latency, resource use, queue pressure, expired leases and recovery under load and failure. Record host, limits, first bottleneck and defects. | [Bounded queue profile passed](docs/assurance/1d/queue.json). [120 paired-workload assessments](docs/assurance/1d/throughput.json) passed. Peak capacity remains unmeasured. |
| 1d-03 | Restore PostgreSQL, encrypted objects, manifests and historical key access in a separate deployment. Verify history and integrity. | [Synthetic restore](docs/security/restore.md) [passed locally](docs/assurance/1d/local-checks.txt) on bf4dae1. No off-host restore. |
| 1d-04 | Execute security, dependency, secrets, static, container, mutation, system and browser checks. Retain SBOM, provenance, signing results and exceptions. | [Release checks](docs/assurance/1d/README.md) in progress. [Hosted inventory and signing rehearsal passed](https://github.com/shoyt/ucap/actions/runs/53057730729). [OS inventory and findings](docs/assurance/1d/readiness.md) added. Offline checks recompute the production hold table and require the complete test inventory. Runtime remediation passed against the available feeds. Updated Trivy data and independent reviewer trust remain open. |
| 1d-05 | Verify production isolation, authorized scope and supported controls. Confirm unsupported arbitrary execution remains disabled. | Blocked for production. No production host or scope authorized. Synthetic runner isolation passed. |
| 1d-06 | Reproduce UCAP self-assessment with an independent harness. Retain manifest, findings, evidence, gaps and human review needs. | [Verified bounded self-check](docs/assurance/1d/ucap.json) and [limitations](docs/assurance/1d/README.md). |
| 1d-07 | Verify operational telemetry, lifecycle and upgrade guides. Issue an internal readiness report with limits and recommended scope. Reserve external release, deployment and audit claims for owner approval. | [Operations guide](docs/operations.md) and aggregate counters added. [Readiness report](docs/assurance/1d/readiness.md) holds production. |

## Current corrective changes

- Version-only concurrency: the 0.2.0 public contract and SDK replace the obsolete request field. A forward migration retains historical idempotency records and their original checksums. Local SDK tests (6/6), shell/Python syntax and contract structure passed; the first [hosted run](https://github.com/shoyt/ucap/actions/runs/53215712109) stopped at two formatting violations. Fixed the reported formatting; await full hosted regression.
- Profile-aware approval: replace the fixed two-outcome assumption with exact profile control identity, applicability and evidence-state checks in a forward migration. Added disposable API/database negative cases and a three-control AI sign-off case. [Hosted run c251da0](https://github.com/shoyt/ucap/actions/runs/53216072013) passed the control plane, current browser review, both profile approvals, and all five altered-outcome negative cases. The expanded suite subsequently hit the existing request limit (HTTP 429) during key rotation. Add test pacing without weakening throttling; full qualification remains pending. See [engineering scorecard](docs/assessments/ENGINEERING_SCORECARD.md), [risks](docs/assessments/REMAINING_RISKS.md), and [owner-only actions](docs/assessments/OWNER_ACTIONS.md).

## Close each milestone

- Apply the permanent engineering and qualification mandate in AGENTS.md §28. No mandatory gap passes merely because a score or earlier milestone was favorable. Keep the eight-dimension scorecard and owner-only action register current.

- Review negative and contradictory cases, fix material defects and rerun prior gates. Record the disposition against every required ID.
- Follow §26 for the report. Open the ACE self-evaluation with the overall SME score when supported, then give dimension scores, evidence and limits. Separate specification quality from verified implementation. Mark unassessed areas with reasons.
- Include functionality, design rationale, repository layout, setup and demo steps, actual tests and artifacts, security limits, omissions, debt, owner decisions and the recommended next milestone. Update the status and log before advancing.

## Status and decision log

| Date | Observation or decision | Follow-up |
| --- | --- | --- |
| 2026-12-31 | Planning only. The root contains AGENTS.md, .idea and a starter package.json with a placeholder test command. Git was unavailable on PATH and no .git entry was visible at the root. | Confirm repository state before initialization. No gate has been attempted. |
| 2026-12-31 | Git 2.56.1.windows.2 confirmed no existing local or parent repository. Initialized local main and installed GitHub CLI 2.108.0. Signed in as shoyt and configured a repository-local no-reply author. | After authenticated lookup found no UCAP repository, the owner authorized creating private [shoyt/ucap](https://github.com/shoyt/ucap). Verified origin with git ls-remote and confirmed private, empty status with gh repo view. No files pushed. |
| 2026-12-31 | Selected system Node 26.15.1 LTS and npm 11.21.3. Registry ping and strict engine/peer dry run succeeded. The IDE agent defaults to Node 24.22.1. | Use the system runtime. No dependencies installed. Check pinned versions, licenses and real integration before accepting the stack. |
| 2026-12-31 | Windows 11 Pro 26H2, 12 logical processors, 31.8 GiB RAM and about 426 GiB free. WSL 3.0.5.0 installed with default distro version 2. Restart confirmed. Ubuntu 24.04.5 LTS is registered on WSL 2. | Rootless Docker 29.10.2, Compose 5.8.1 and PostgreSQL 18.7 passed [environment verification](docs/development.md). No io.weight support. Assessment isolation and disk quotas remain unverified. |
| 2026-12-31 | Reviewed local CCS architecture with authorization. Retained short database claims, lease fencing and independently versioned keys. Owner approved ADR-001 for two checks on controlled fixtures and the three-file UCAP snapshot. | Keep host execution and unrestricted inputs disabled. Use the [verification report](docs/assurance/1a/README.md) for commands, actual results and limitations. |
| 2026-12-31 | Implementation revision `f90ff2a` passed local verification. [Six snapshot records](docs/assurance/1a/README.md) and machine-readable test artifacts retained. Local administrator provisioning remains unused. | No push, hosted CI, external audit or production approval. Before 1b rerun 1a, then address the isolated directory, key administration and enterprise surface. |
| 2026-12-31 | Reverified 1a on 4e2693f and added the ADR-001 runtime probe to the pipeline. | [1b entry evidence](docs/assurance/1b/README.md). Keep the six approved pins and synthetic scope. |
| 2026-12-31 | CLI selects local explicitly. Omitted provider remains local for existing v1 clients. Unsupported selections fail before local lookup. | [System results](docs/assurance/1b/local-system.txt). Keep 1b-02 open for real directory tests and recovery. |
| 2026-12-31 | Hosted baseline passed on 8985fe8. Added explicit LDAPS sign-in with one preprovisioned group and role per account. Reviewed new lockfile and updated only the UCAP self-snapshot pin. | [Directory verification](docs/assurance/1b/README.md). Test administrator recovery next. |
| 2026-12-31 | [LDAP CI passed](https://github.com/shoyt/ucap/actions/runs/53011836559). Verified ticketed local bootstrap administrator recovery during directory outage. No reset grants to runtime roles. | [Recovery limits](docs/security/recovery.md). Continue 1b-03 and keep AD compatibility open. |
| 2026-12-31 | [Recovery CI passed](https://github.com/shoyt/ucap/actions/runs/53012617134). The owner authorized making shoyt/ucap public. Gitleaks 8.30.1 reported no leaks in the eight commits through 36290f9 or the logs and artifacts of the six hosted runs. | Continue to use synthetic data only. Production deployment and certification remain outside this authorization. |
| 2026-12-31 | Added access administration with protected local operator, versioned changes and asset-only machine grants. | [API and limits](docs/security/access.md). Follow with console and browser checks. |
| 2026-12-31 | [API CI passed](https://github.com/shoyt/ucap/actions/runs/53015003943). Added the same-origin React administration console. Reviewed the web dependencies and Docker build and refreshed the UCAP configuration snapshot digest. | [Chrome and API results](docs/assurance/1b/README.md). Continue 1b-03. |
| 2026-12-31 | Added local teams with asset-only grants. Direct and inherited access remain separate. [Cloud verification and limits](docs/assurance/1b/README.md). | GitHub HTTPS credentials unavailable. Verify hosted regression after publication. |
| 2026-12-31 | Verified team removal during a claimed job and denied mapped LDAP membership. The worker checks scope before classifying a launcher interruption. | GitHub rejected the push with HTTP 403. Recheck write access before publishing both checkpoints. |
| 2026-12-31 | Confirmed GitHub push access and published both team checkpoints. Added one historical approval per passing assessment, restricted to another local account. | Verify the hosted completed-report cases. Keep risk acceptance separate from sign-off. |
| 2026-12-31 | [Approval fix passed](https://github.com/shoyt/ucap/actions/runs/53023615698). Added review discovery and sign-off for local reviewers, masking asset names without asset.read. | Verify hosted Chrome results and keep sign-off separate from risk acceptance. |
| 2026-12-31 | [Reviewer checks passed](https://github.com/shoyt/ucap/actions/runs/53027529059). Added scoped risk decisions and remediation with a shared finding history. | Check Chrome and PostgreSQL governance results. Keep 1b open. |
| 2026-12-31 | Owner approved synthetic AI configuration checks and the isolated local MCP behavioral target. [1c passed](docs/assurance/1c/gate.md) after the IPC readiness correction. | Keep the same approved targets in 1d. No production deployment. |

| 2026-12-31 | Verified a separate localhost installation, two encrypted recoveries and paired assessment measurements on bf4dae1. | [Measurements and boundaries](docs/assurance/1d/README.md). Keep production on hold. |
| 2026-12-31 | [Paired workload checkpoint CI passed](https://github.com/shoyt/ucap/actions/runs/53064021883). Added image-layer comparisons and OS reports to signed rehearsal materials. | Retain all findings and require independent review before release. |
| 2026-12-31 | [Restore restart failed on attempt 1](https://github.com/shoyt/ucap/actions/runs/53064833357/attempts/1) after evidence recovery. Corrected disposable loopback allocation. | [Regression and verification](docs/assurance/1d/README.md#restore-restart-regression). |
| 2027-01-01 | [Port fix passed](https://github.com/shoyt/ucap/actions/runs/53067000184). [First production hold report run](https://github.com/shoyt/ucap/actions/runs/53154789991) passed restore and browser checks but stopped before signing on missing PostgreSQL image User metadata. | Preserve the missing value as null. Compose sets the database service user to postgres. Require explicit API and evaluator image users. |
| 2027-01-01 | [Rehearsal fix passed](https://github.com/shoyt/ucap/actions/runs/53155560570). Replaced the three affected image bases and refreshed the UCAP Dockerfile pin. | [Critical finding review](docs/assurance/1d/readiness.md#critical-finding-remediation). Verify both prior CVEs in hosted package inventories. Keep legacy volumes separate. |
| 2027-01-01 | [Directory fixture build failed](https://github.com/shoyt/ucap/actions/runs/53156966825) during APT TLS verification after eight-object recovery passed. | Set the CA path explicitly for Trixie APT and OpenSSL. Also stabilized access ordering after the cross-distribution restore check. |
| 2027-01-01 | [Hosted replacement images passed](https://github.com/shoyt/ucap/actions/runs/53157530171). Three critical matches cleared in the December 31 feed. Added offline Alpine package updates and advisory refresh reporting. | Recheck runtime inventories, especially the 53 high package matches on each Node image. No risk accepted. |
| 2027-01-01 | [Patched PostgreSQL passed](https://github.com/shoyt/ucap/actions/runs/53158501425). Tracked all 17 high Node advisories across runtime inventories and added Alpine main comparisons after both Trivy downloads returned the same overdue snapshot. | [Remediation and limits](docs/assurance/1d/readiness.md#high-advisory-remediation). Keep independent review and production approval open. |
| 2027-01-01 | [Hosted Alpine images and 399 vendor comparisons passed](https://github.com/shoyt/ucap/actions/runs/53166027613). Added workload evidence to the signed index, source-based self-check replay, a current-data option and detached reviewer verification. | [Replay instructions](docs/assurance/1d/readiness.md#replaying-a-readiness-check). Both clean registry downloads still supplied December 31 data. No production approval. |
| 2027-01-01 | [Hosted readiness replay passed](https://github.com/shoyt/ucap/actions/runs/53173376204) with 120 assessments in 178.136 seconds, paired p95 of 1233.8 ms and 40 verified outputs. Added incomplete archive rejection and [same-host recovery timings](docs/security/restore.md#measured-recovery-phases). | Two registry downloads still supplied December 31 advisory data. Off-host recovery and owner objectives remain open. |
| 2027-01-01 | Owner selected a private synthetic candidate and planning targets of 99.9% monthly availability and one hour each for recovery point and recovery time. Added a read-only host check. | The connection must originate from the trusted workstation. Reviewer and recovery custodian remain unassigned. |
| 2027-01-01 | [Dedicated runner and persistent scheduler passed](https://github.com/shoyt/ucap/actions/runs/53221768596), including killed-runner expiry and durable lost-ack replay. [Synthetic Git source run](https://github.com/shoyt/ucap/actions/runs/53222786011) failed at isolated Python import; corrected locally. Added scoped signed CI receipt and fail-closed evidence gate. | Requalify the exact candidate on hosted PostgreSQL, actual sandbox and browser. Continue multi-process coverage and mutation qualification; no stable release or external deployment approval. |
