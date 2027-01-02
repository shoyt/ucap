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

## Retained exact-candidate checkpoints

- `c44aee06dba2e483c133ed1c77536ecd368d150b`: [hosted run 53226239088](https://github.com/shoyt/ucap/actions/runs/53226239088), full workflow passed; the archived ZIP, 59 indexed results and 13 provenance materials were independently digest-checked. See [coverage](COVERAGE.md) for measured limitations.
- `0e0ff9ae781338ca116483a6f3523cebd4a6af9d`: [hosted run 53226584551](https://github.com/shoyt/ucap/actions/runs/53226584551), full workflow passed; pinned synthetic smart-HTTPS Git acquisition, not arbitrary external remotes.
- `e4f42fede0b19c0edcc7e7dc69ffb1ae12868aed`: [hosted run 53227766299](https://github.com/shoyt/ucap/actions/runs/53227766299), all workflow steps completed successfully, including control-plane validation, rootless Docker, local verification, image checks and signing rehearsal. This candidate separately authorizes a synthetic immutable successor revision and independently verifies signed CI receipts and evidence for both revisions. [Artifact 18437806150](https://github.com/shoyt/ucap/actions/runs/53227766299/artifacts/18437806150) has published ZIP SHA-256 `526aca95ad48c53c4813cf6eb834afb0f3e19889d2993dd90a728a536619fa79`; artifact byte-level replay is still pending for this checkpoint.

- `4b47df1f218db2912f707b2d1b3a78bc95aa7417`: [hosted run 53238318279](https://github.com/shoyt/ucap/actions/runs/53238318279) completed successfully. [Artifact 18442460314](https://github.com/shoyt/ucap/actions/runs/53238318279/artifacts/18442460314), SHA-256 `031688b79e8ec32212c7f24bfe5898f6e6d4f9416f7bee6aca6443354d183ea9`, was independently checked against all 337 exact tracked blobs, all 78 indexed results, 13 materials, the rehearsal signature and actual candidate verification functions. Corrected Python coverage reconciliation and the 12 behavioral file-custody mutants passed. The [coverage evidence](COVERAGE.md) still falls short of the permanent thresholds; no final soak or external deployment is proven.

- `76c9942c8b1083846cea43cd8cc57e209c20b4b3`: [hosted run 53238950932](https://github.com/shoyt/ucap/actions/runs/53238950932) passed 78 indexed test results, including real worker subprocess execution measurements; the downloaded artifact was independently replayed against the exact 340-blob inventory and rehearsal signature.
- `3340a30af54b3a3749bf64ae9620fdc3bdf354b2`: [hosted run 53240038604](https://github.com/shoyt/ucap/actions/runs/53240038604) passed 80 indexed test results, unchanged actual sandbox observations, two partial critical mutation catalogs (39/39), and signing rehearsal. The artifact published digest and detailed coverage results are in [coverage](COVERAGE.md); independent byte-level replay remains pending.

- `cc4cab53e379c9885a6eacf10d6ca5a5f95323c0`: [hosted run 53263340319](https://github.com/shoyt/ucap/actions/runs/53263340319) completed the entire disposable pipeline, 322 designated critical mutation detections and 113 indexed signed results, including source-bound independent syntactic decision inventory. Observed decision edges are not proven by this static inventory.
- `b4584ac41b1adb32e0083e0f128ae095dbfd96c5`: [hosted run 53264057912](https://github.com/shoyt/ucap/actions/runs/53264057912) completed the entire disposable pipeline and additionally verified the independently indexed primary rehearsal through a separately signed replay that measured real Python final-verification execution. See [coverage](COVERAGE.md) for exact artifact digests and measured limitations; independent downloaded ZIP replay is pending.

The [exact hosted candidate `b4584ac`](https://github.com/shoyt/ucap/actions/runs/53264057912) completed the disposable synthetic pipeline, including 322/322 **designated partial critical** mutants, 113 indexed signed results and a separate signed actual verifier-lifecycle replay. JS/TS source line union was 1695/1880 (90.16%); strict reconciled branch coverage was 741/1948 (38.03%); Python four-suite line/arc union was 2441/2654 (91.97%) and 566/666 (84.98%). These are below the 95% line and 90% branch gates; the less strict runtime canonical branch diagnostic is not qualification. The later actual unit-decision trace and partial general-mutant behavioral runner passed control-plane execution and their immediate structural verification; they remain unqualified pending exact full signed candidate results, broader runtime/language coverage and full mutation classification. The later console failure-recovery tests and standards-source verifier changes also require full exact candidate verification. Independent ZIP replay for b4584ac and subsequent candidates is pending; current source and evidence must not be conflated with the green historical checkpoint.


**Newer exact hosted checkpoint (synthetic, not qualification).** [Candidate `76a56f8`](https://github.com/shoyt/ucap/actions/runs/53290740333) completed the complete integrated disposable rootless system and its signed proof replay (130 indexed test results; 366/366 designated partial critical mutants; 708/732 selected and 708/2375 full-inventory general mutants; 1754/1928 JS/TS source lines; 777/2002 strict JS/TS branches; 1383/2416 independent decision edges; 2932/3049 Python lines; 710/764 Python arcs). Artifact 18463418714, SHA-256 `d4fcc5d0b95964cfdfd1c0652f55db329f3484d74801fa5fcbf6a84b41d5ea47`, hosted internal verification only. The thresholds on JS/TS lines, strict branches, independent decision edges and full general mutation remain unmet; other conjunctive requirements, independent retrieval/replay, portable deployment, real scope and final 24-hour candidate soak remain open. See [exact measurements and failures](COVERAGE.md). Later source changes and running checks do not inherit this result.

Every record applies only to its exact commit and disposable synthetic scope. A green workflow is not an overall qualification or release-gate pass. Newer source-line and browser coverage candidates must retain their own results; no previous green result substitutes for final-candidate coverage, mutation evidence, operational qualification or the final 24-hour soak.

**Newer exact hosted checkpoint (synthetic, not qualification).** [Candidate `c1ae9ec`](https://github.com/shoyt/ucap/actions/runs/53293472889) passed the full integrated disposable rootless system and two signed proof replays of 134 indexed results. All 482 designated partial critical mutations detected; general 1013/1049 selected, 1013/2375 full inventory (42.65%), one infrastructure error and 1326 unselected; JS/TS source-line union 1760/1928 (91.29%), strict locations 1003/2002 (50.09%), independent decision edges 1463/2416 (60.55%); Python lifecycle 2948/3065 lines (96.18%) and 710/764 arcs (92.93%). Artifact 18465561457 (3,752,591 bytes), SHA-256 `9a3f3869ca08603867c6272bc435b89b28ecba154407f345197a5d5cdbd878eb`. Subsequent SDK and evidence-store candidates failed their control-plane gates (assertion evidence and formatting respectively); successor changes must be verified. See [exact evidence and failures](COVERAGE.md). Do not infer final candidate, release, independent replay, soak or production qualification.


**Later fully successful historical checkpoint (synthetic, not qualification).** [Candidate `8fc02622858f2d5b690e4db77fe24a57ce49a680`](https://github.com/shoyt/ucap/actions/runs/53294535666) completed the rootless disposable system and two replays of 134 signed indexed results. Artifact 18465941444, published SHA-256 `968328c63fdb6b0dd8fa84ab741a27eb79126eed128ff0d4572b2e964f3aba2b`. JS/TS 1767/1935 lines, 1011/2014 strict branches, and 1463/2434 independent decision edges; Python 2948/3065 lines and 710/764 arcs; all 482 then-designated critical mutations and 1013/2383 general mutants detected. Subsequent failed candidates are recorded in [coverage](COVERAGE.md). This remains an exact historical hosted checkpoint, not current qualification or a persistent hosted service. Independently retrieved artifact replay, all strict engineering gates, secure deployment qualification, and final soak remain open.

The owner supplied a review assessed at 8.5/10 (security and isolation 9.4, API integrity 8.8, automation and ingestion 7.8, hosted readiness 5.8). It identifies the same residual approved-scope limits. This is qualitative feedback, not independent current-candidate evidence or a substitute for the nine-dimension objective rubric. The trusted rootless host launcher still needs its validated local socket; it is the API, resident worker, and sandbox that must not receive daemon access. Container isolation reduces attack paths but does not establish the absence of all container escapes. The applicable hosted runner and signed CI scenarios have historical disposable evidence; the latest complete candidate must pass anew, and real remotes, TLS/mTLS deployment, KMS/HSM custody, and independent production verification remain gated. The review's metadata concerns are confirmed: as of January 2 the GitHub description, topics, and detected repository-wide license are absent. The prepared non-certifying metadata and license decision are in [owner actions](OWNER_ACTIONS.md); the available repository connector has no metadata administration action.

**Later fully successful exact historical checkpoint (synthetic, not qualification).** [Hosted run 53309205395](https://github.com/shoyt/ucap/actions/runs/53309205395) completed the full workflow on `82495a09497a38d8ec2f39f621c3fc6fd2ec7d60`, including rootless Docker, both real browser suites, image checks and two signing replays of 147 indexed results. All 860 then-designated critical mutations across 25 catalogs were behavior-detected; general mutation 1477/2597 (56.87%), 1534 selected, 1533 completed. JS/TS source-line union 1853/2039 (90.88%), strict exact branches 1317/2168 (60.75%), independent instrumented edges 1921/2646 (72.60%); Python verification lifecycle 2996/3113 lines (96.24%) and 712/766 arcs (92.95%). [Artifact 18472471667](https://github.com/shoyt/ucap/actions/runs/53309205395/artifacts/18472471667), published ZIP SHA-256 `c9ecebf18bca407ab47b7546fbf37215cf75e3ab31cb596ad1d2c3548463b6aa`, 3,860,587 bytes. The hosted evidence applies only to that exact candidate. Independent artifact byte replay, mandatory coverage and mutation floors, other release gates and final soak remain open.
