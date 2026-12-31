# 1b entry verification · 2026-12-31

1b-01 passed locally on the approved 1a scope. Base revision 4e2693ff2b9b344d806b4bc2de6b26a5c537ca02. The six snapshot pins and two procedures remain unchanged. [Original limits and commands](../1a/README.md) still apply. No hosted run, production clearance, directory integration or expansion of target authorization.

Windows PowerShell with system Node 26.15.1, npm 11.21.3, Vitest 5.1.2 and Biome 2.6.12. Ubuntu-24.04 on WSL 2 kernel 6.18.58.1, Python 3.12.3, rootless Docker 29.10.2, Compose 5.8.1 and PostgreSQL 18.7.

~~~powershell
$env:Path = "$env:ProgramFiles\nodejs;$env:Path"
$env:UCAP_JOB_DB_TEST = '1'
npm.cmd run check
npm.cmd test -- --reporter=default --reporter=json --outputFile.json=.local/handoff-vitest.json
npm.cmd audit
wsl.exe -d Ubuntu-24.04 --exec env UCAP_RESULTS=.local/handoff bash scripts/check-system.sh
wsl.exe -d Ubuntu-24.04 --exec python3 -I -B tests/isolation_runtime.py
~~~

Used the installed Windows dependencies. The Linux evidence suite installed from the lockfile in a fresh volume. Biome and TypeScript passed and npm audit reported zero vulnerabilities. The [source check](../../../scripts/verify-ssdf.ps1) ran inline with the migration resolved from the checkout root under Restricted execution policy. Both [NIST tasks and digest](source-check.json) matched.

- 1a-01, 02, 11 passed. Fresh migrations and replay preserved the account. API and CLI exercised scoped access, denial, session expiry and revocation, rate limiting and assessment retrieval.
- 1a-03, 12 passed. Ten launcher checks and six offline evaluations passed. The new [live probe](../../../tests/isolation_runtime.py) ran separately after the baseline on the same image. It verified ADR-001 restrictions with synthetic input and observed exit 137 and container removal in 1.37 seconds. The pipeline now runs it on every invocation.
- 1a-04, 05, 06, 10 passed. Both good and UCAP passed. Bad and contradictory had identical failed observations. Incomplete, unsupported and aged evidence blocked release. [Windows results](vitest.json) include scoring, justified exclusions, accepted risk and missing mandatory evidence.
- 1a-07, 08 passed. All 18 Linux evidence cases passed including the PostgreSQL test skipped on Windows. The system rejected corrupted bytes and quarantined the object.
- 1a-09 passed. The Windows run passed 42 cases including real PostgreSQL worker races, retries, cancellation and stale lease checks. Seventeen evidence tests overlap the Linux run.

Baseline system artifacts are in .local/handoff/ (system.txt, launcher.txt, isolation.ndjson, evidence-tests.json and six fixture JSON reports). Windows paths are normalized in the retained results.

## 1b-02 · Explicit local provider · partial

On 2026-12-31 the same host ran the commands above with .local/1b-local/vitest.json and UCAP_RESULTS=.local/1b-local. The pipeline now includes the runtime check. Source is the entry revision plus the [listed implementation and test files](local.sha256), identified by SHA-256. Retained local-* artifacts come from this second run.

[43 Windows tests passed](local-vitest.json), with the Linux-only PostgreSQL case covered by the [18 Linux tests](local-evidence-tests.json). TypeScript and Biome passed. The [runtime probe](local-runtime.txt), [10 launcher tests](local-launcher.txt), [six evaluations](local-isolation.ndjson) and [API and CLI system tests](local-system.txt) passed. Compare the [negative](local-bad.json) and [contradictory](local-contradictory.json) reports. The [UCAP report](local-ucap.json) covers only the approved static configuration.

The CLI requests local login explicitly. Omission still means local for existing v1 clients. With valid local credentials, ldap, unknown and LOCAL each returned HTTP 400 and left sessions and login_windows empty. This proves unsupported providers are rejected. Real directory authentication, same-name failed binds, group mapping, directory outage and administrator recovery remain untested.

## 1b-02 · OpenLDAP in an isolated deployment · 2026-12-31

The first [hosted run](https://github.com/shoyt/ucap/actions/runs/53010054834) failed before system verification. The Ubuntu runner lacked a package source for rootless extras. Subsequent attempts exposed a stale rootful socket and an unsupported runtime delegation setting. [8985fe8 passed](https://github.com/shoyt/ucap/actions/runs/53010854435) after configuring Docker's signed repository, stopping socket activation and applying cgroup delegation at user manager startup. These runner changes do not alter the operator's host.

The LDAP checkpoint is the implementation commit adding this section on top of 8985fe8. Same local host and versions as above. The API now uses ldapts 9.3.11 (MIT) with strict-event-emitter-types 2.0.0 (ISC). The reviewed lockfile change required updating the UCAP digest for the same three authorized files. [UCAP result](ldap-ucap.json) remains limited to the two static checks. New directory dependencies are in a workspace and outside the root-pin evaluator.

~~~powershell
$env:Path = "$env:ProgramFiles\nodejs;$env:Path"
$env:UCAP_JOB_DB_TEST = '1'
npm.cmd audit
npm.cmd run check
npm.cmd test -- --reporter=default --reporter=json --outputFile.json=.local/1b-directory/vitest.json
wsl.exe -d Ubuntu-24.04 --exec env COMPOSE_PROGRESS=quiet UCAP_RESULTS=.local/1b-directory bash scripts/check-system.sh
~~~

[44 Windows cases passed](ldap-vitest.json). The one Linux-only test passed in the 18-case evidence suite. Audit reported zero vulnerabilities and lint and compilation passed. The [system regression](ldap-system.txt) passed on six migrations and all six snapshots. Raw launcher, isolation, evidence and snapshot artifacts are in .local/1b-directory/. The initial disposable slapd process exited 137. Limiting open descriptors to 1024 allowed the server to start under its original memory ceiling.

[OpenLDAP results](ldap-directory.txt) exercise an actual TLS bind with same-name local and directory accounts, group and entryUUID comparisons, role restrictions, mapping invalidation, throttling, disabled access, CLI logout, hostname mismatch, outage and independent local sign-in. [Configuration and limits](../../security/directory.md). Active Directory and local administrator password recovery remain open.

## 1b-02 · Local administrator recovery · 2026-12-31

[GitHub Actions for 4145530](https://github.com/shoyt/ucap/actions/runs/53011836559) passed the directory suite. The recovery implementation is the commit adding this section on top of 4145530. The Windows and WSL commands from the OpenLDAP section ran with output under `.local/1b-recovery/` using the same toolchain. No dependency changes since the LDAP audit.

Lint and compilation passed. Windows passed 44 tests with the Linux PostgreSQL evidence case run in the 18-case Linux suite. The 10 launcher checks, runtime probe, all six snapshots and [API and CLI checks](recovery-system.txt) passed. The seven migrations applied and replayed. This exercise did not restore an independent backup or upgrade an existing operator deployment.

[Recovery results](recovery-directory.txt) cover the trusted-host workflow under directory outage, weak input, LDAP and disabled targets, scoped administrator denial, runtime database permissions, previous password rejection, two active sessions revoked, access preserved on a new login and duplicate-ticket rollback. The test cleared old revocation timestamps to simulate a late stale session and confirmed rejection. It used generated passwords via stdin. Interactive prompt behavior and actual simultaneous sign-in races remain unverified. The [runbook](../../security/recovery.md) describes the operator trust and audit limitations. Microsoft Active Directory remains untested.

## 1b-03 · Administration API · 2026-12-31

The implementation commit adding this section follows c63339a. Same host and toolchain as the OpenLDAP entry. Reproduce with the Windows check and test commands above using `.local/1b-access/vitest.json` and `UCAP_JOB_DB_TEST=1`. Run `wsl.exe -d Ubuntu-24.04 --exec env COMPOSE_PROGRESS=quiet UCAP_RESULTS=.local/1b-access bash scripts/check-system.sh`. Run the [focused suite](../../../tests/access.sh) after building the images with `bash scripts/build.sh`.

[Access assertions](access.txt) cover organization isolation, self-edits, forbidden grants, unknown permissions, duplicate delivery, stale updates, live revocation, account disablement, service token replacement, expiry and revocation. They also test audit count and check that selected credentials do not appear in returned inventory, audit details or application logs. This does not constitute a general secrets audit. Limits and supported operations appear in the [administration guide](../../security/access.md).

Lint, build and 44 Windows cases passed. The Linux evidence suite passed 18 cases including the one skipped on Windows. All eight migrations, six snapshots, ten launcher checks, runtime probe, directory, recovery and administration assertions passed locally. Hosted results are tracked by commit. The browser console is a separate checkpoint.

## 1b-03 · Access console · 2026-12-31

The console follows [the verified API checkpoint](https://github.com/shoyt/ucap/actions/runs/53015003943). Run `npm ci --ignore-scripts`, `npm run check` and `npm test` with the pinned toolchain. Run the preceding WSL system command with `UCAP_RESULTS=.local/console`. The browser suite needs Google Chrome and the workspace Playwright dependency. On WSL it can use Windows Node and Chrome from a Windows checkout. The runner passes disposable credentials over stdin. No trace is retained because this flow handles passwords and a one-time token.

Windows ran 44 passing tests with the Linux evidence case skipped. The rootless system suite passed the launcher, runtime, six snapshots, evidence, migrations, API, directory and recovery checks. [Chrome assertions](console.txt) cover role creation and permission editing, local user creation, scoped service access, token issue and revocation, audit visibility, logout and denial for a regular user. See [users at 1360 pixels](users.png) and [service accounts at 390 pixels](services-mobile.png). The mobile test uses a resized desktop browser. Other engines, physical devices and a full accessibility review remain open.

The web build uses strict TypeScript with exactOptionalPropertyTypes disabled for the web workspace because of incompatible MUI declarations. CSS selector specificity warnings remain. The console covers access administration only. Team management, risk decisions, self-approval checks and the broader 1b-05 screens remain open.

## 1b-03 · Asset-scoped teams in Codex Cloud

The checkpoint adding this section follows [ae0424d and its successful Core assurance run](https://github.com/shoyt/ucap/actions/runs/53018854278). On Linux x86-64, run `bash scripts/cloud.sh setup` and `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check`. Node 26.15.1 and npm 11.21.3 passed compilation, the web build and 44 Vitest cases, including four PostgreSQL queue cases. The separate evidence database case was skipped. Biome reported 15 warnings. The complete 1a regression and hosted checks on this change remain open.

The Cloud Docker build failed during npm certificate validation. For the focused suite we packaged the Cloud-compiled dist directories, contracts, provisioner and locked production dependencies (`npm ci --omit=dev --ignore-scripts --no-audit`) in the pinned Node runtime stage with the app files owned by node. We used rootless Docker, PostgreSQL 18.7 and a read-only mount of an identical, container-readable copy of db/. No TLS checks were disabled. For a normal host use `bash scripts/build.sh` then `UCAP_RESULTS=.local/teams bash tests/access.sh`. Set UCAP_CHROMIUM to the Chromium executable to use it in place of Chrome.

[Focused results](teams.txt) and [Teams at 1360 pixels](teams.png) cover creation, inherited assignment display, removal during an active session, preservation of direct access, audit count, replay, rollback, stale versions and rejection of foreign teams, members, roles and assets. The API denied self-membership, protected roles and service identities. The browser ran Chromium 156.0.8078.79. The first service membership assertion reused an existing team name and hit a duplicate conflict. A distinct name exercised the intended denial on rerun. Team-specific worker revocation during a running job, directory membership denial, self-approval and governance remain unverified.

## 1b-03 · Revocation during a claimed job

The checkpoint following 387b89e used the Cloud setup and runtime packaging described above. Ran `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` and `UCAP_CHROMIUM=/usr/bin/chromium UCAP_RESULTS=.local/revocation bash tests/access.sh` with the mounted migration copy. Build and 44 cases passed, with 15 Biome warnings and one isolated evidence database test skipped.

[PostgreSQL and browser results](revocation.txt) cover a mapped LDAP identity denied team membership and an active worker attempt authorized solely through a team. The first heartbeat succeeded. Removing membership stopped renewal and denied new submissions. The test sent the launcher's interruption message to the real worker. The job and one terminal event recorded SCOPE_REVOKED, with zero reports or evidence rows. Previously the launcher error took precedence over the scope check. This exercises the worker protocol without starting an evaluator or connecting to a live directory. Concurrent commit races, hosted regression, approval separation and governance remain open.

## 1b-03 · Independent assessment approval API

The implementation follows [a0e8fe7](https://github.com/shoyt/ucap/actions/runs/53022817625). Ran `bash scripts/cloud.sh check` with the same pinned runtime and Cloud packaging as the teams checkpoint. Build and 40 cases passed, with five database cases skipped. Ran `UCAP_CHROMIUM=/usr/bin/chromium UCAP_RESULTS=.local/approval bash tests/access.sh` using the updated runtime and migrations. [Access suite](approval.txt) includes denial for a requester explicitly authorized to approve on the asset. Chromium covers role management and access administration. Approval itself is API-only.

The Cloud Docker host reported no cgroup driver. Use hosted Core assurance for [completed report tests](../../../tests/system.sh) including independent sign-off, denial for the requester, wrong scope, version conflict, replay, blocked and stale gates. The recorded approval is historical. See the [operator workflow and limits](../../security/access.md). Separate individuals, external ticket validity and concurrent approval races remain unverified.

[Team regression passed](https://github.com/shoyt/ucap/actions/runs/53022817625). The [first approval run](https://github.com/shoyt/ucap/actions/runs/53023261758) passed the negative checks but returned HTTP 500 for a valid sign-off. The database driver returned a Date before response validation. The follow-up converts approvedAt to a UTC string and checks the Z suffix alongside the OpenAPI date-time check.

## 1b-03 · Reviewer workspace

[71b2691 passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53023615698) after the timestamp correction. The reviewer checkpoint follows that revision. With the same Cloud toolchain, `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` ran 44 passing cases with the isolated evidence database case skipped. The build passed with the existing CSS and module warnings. The disposable access suite covered sign-in and the empty reviewer list in Chromium 156.0.8078.79 before the final asset-name masking change.

A local layout check used recorded synthetic reports at 1360 and 390 pixels with simulated responses. For an end-to-end check run `UCAP_RESULTS=.local/reviewer bash scripts/check-system.sh` on the approved rootless host. [System assertions](../../../tests/system.sh) cover scope and name masking. The [Playwright workflow](../../../apps/web/review-browser.mjs) inspects a blocked report, a stale signed report and a passing UCAP snapshot, then submits a ticket and checks persistence. Inspect system.txt, review.png and review-mobile.png in the matching assurance-results artifact. The API test checks the stored reviewer and ticket independently. Browser coverage is limited to desktop Chrome at two viewport sizes. This step excludes risk acceptance and remediation.

## 1b-03 · Finding governance

[Reviewer workflow b920a31 passed](https://github.com/shoyt/ucap/actions/runs/53027529059). The following governance checkpoint uses the same pinned Linux Cloud runtime. Ran `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` with 44 passing tests, the isolated evidence database test skipped, and the web build passing with existing warnings. The [access regression](../../../tests/access.sh) ran with the compiled runtime packaging described above, PostgreSQL 18.7 and Chromium 156.0.8078.79. Migration 011 applied. A separate desktop and 390-pixel layout check used simulated responses and recorded fixtures.

Use `UCAP_RESULTS=.local/governance bash scripts/check-system.sh` on the approved rootless host. The [governance assertions](../../../tests/governance.sh) run inside the system suite around the [browser workflow](../../../apps/web/review-browser.mjs). Check the matching Core assurance run and assurance-results artifact for system.txt, governance.png and governance-mobile.png. Verify independent return and closure, scoped denial, critical restriction, idempotency, version conflicts, expiry, stale evidence, revocation and unchanged findings, score and gate. Expiration is simulated by aging a disposable row. Concurrent races, external ticket verification, production policy and audit anchoring are unverified. See [operator instructions](../../security/governance.md).

## 1b-04 · Operational key rotation

[Governance 3957cfe passed](https://github.com/shoyt/ucap/actions/runs/53032407941). The following checkpoint adds migration 012 and the [operator procedure](../../security/rotation.md). On the same pinned Linux Cloud runtime, `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` passed 44 tests and the build with existing warnings. One isolated evidence database test was skipped. The compiled runtime packaging above and `bash tests/access.sh` on disposable PostgreSQL 18.7 and Chromium 156.0.8078.79 verified permissions, staging, replay, activation, interruption, cancellation, restart, resume and audit with zero evidence objects, then the console regression.

Run `UCAP_RESULTS=.local/rotation bash scripts/check-system.sh` on the approved rootless host for the final [rotation cases](../../../tests/rotation.sh). Inspect system.txt and access.txt for the matching revision. The system suite exercises historical key unavailability and recovery on synthetic evidence before corruption testing. The isolated evidence suite covers concurrent publication at the storage layer. A missing mount simulated by a rename is only a key dependency test. Full backup restoration, operational concurrency and key retirement remain open. No production keys or confidential evidence are authorized.

### Concurrent publication

[62ee509 passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53034423544). The hosted system test confirmed that a missing historical mount blocked reads and stopped rotation, then restored access and completed rewrap for six objects.

The following test checkpoint uses the same disposable compiled deployment. Run `bash tests/access.sh` with the test image or inspect access.txt in the corresponding hosted run. The [writer](../../../tests/rotation-writer.mjs) runs through the worker role against an API-created synthetic assessment. An initial local fixture used an unregistered assessment and PostgreSQL correctly rejected it. The corrected test passed on PostgreSQL 18.7 with the Chromium 156.0.8078.79 regression. The writer prepared ten verified objects and one pending write before activation. It confirmed rejection of stale publication, used a PostgreSQL row lock to prove overlap with a new commit, and verified all eleven mixed-version reads. After one batch, two verified objects remained and the pending row still depended on the historical key. The suite canceled, restarted, resumed and checked ten rewrap audit entries and eleven verified objects under version 2. This exercises storage publication in the worker and the API-controlled rotation job. It excludes full deployment restore and sustained load.

### Encrypted restore rehearsal

[6df677c passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53035030414). For the following checkpoint, the Cloud compiled runtime and PostgreSQL 18.7 passed `bash tests/access.sh` with the original Chromium regression. The [independent destination](../../../tests/restore.sh) used a fresh Compose project. A separate passphrase was required for key recovery. All eleven mixed-version reads passed. The old session was denied, fresh login worked and independent rotation completed with the pending row still retained. Restart and completion in the source also passed.

Follow the [restore guide](../../security/restore.md) to reproduce. The matching hosted system.txt should also show the public evidence comparison before and after destination rewrap. The local mixed-version case has no published reports. Use the synthetic checks only for the 1b key lifecycle. Off-host disaster recovery and production backup operations remain out of scope.

[0092894 passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53036473667). The hosted restore matched history, approvals, finding governance and six public evidence responses. The independent jobs completed for six and eleven verified objects respectively. The mixed-version case retained one pending row.

## 1b-05 · Rotation controls and asset registry

After the restore checkpoint, `bash scripts/cloud.sh check` passed 40 cases and the bundle with five database skips and existing warnings. The compiled deployment with PostgreSQL 18.7 and Chromium 156.0.8078.79 passed targeted access and browser regressions with the separate restore step omitted locally. The [API cases](../../../tests/access.sh) exercise direct and team visibility, cross-tenant exclusion, history filtering and live revocation. The [browser workflow](../../../apps/web/browser.mjs) checks the [rotation controls](../../security/rotation.md#browser-administration), missing staged key, confirmation and recovery. It also searches the [asset registry](../../security/access.md#asset-registry), verifies read-only controls and submits a synthetic request that remains queued after refresh.

Run `UCAP_RESULTS=.local/registry bash scripts/check-system.sh` for the combined regression. Inspect access.txt, rotation.png, rotation-mobile.png, assets.png and assets-mobile.png from the matching hosted artifact. The two widths are 1360 and 390 pixels. The registry is bounded to 100 visible assets and ten requests per asset. This check covers submission and history only. Further assessment detail, evidence browsing, metrics, traces and accessibility checks remain open.

### Request summary and evidence inspection

[c7c5b6b passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53037156061). The next checkpoint adds [request counts and read-only evidence](../../security/access.md#request-summary-and-evidence). On the pinned Cloud toolchain, `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` passed 44 tests with the isolated database case skipped. Following the summary change, `bash scripts/cloud.sh check` passed 40 tests with five database skips. The compiled PostgreSQL access regression and Chromium 156.0.8078.79 passed the scope, history and summary assertions with the separate restore step omitted locally. The reviewer preview with simulated responses and recorded synthetic reports passed after rebuilding before browser startup and formatting the temporary preview fixture.

Use `UCAP_RESULTS=.local/lineage bash scripts/check-system.sh` for hosted checks against the real evaluator. Inspect system.txt, access.txt, assets.png, assets-mobile.png, lineage.png and lineage-mobile.png. The [reviewer browser](../../../apps/web/review-browser.mjs) reopens a signed assessment in the registry, checks its passing gate and ticket, inspects the evaluator image and authorization, and checks the read-only view at two widths. Counts describe execution status within visible assets. They are unsuitable as an organization-wide compliance measure.

### Directory test port correction

[26a3652 failed Core assurance](https://github.com/shoyt/ucap/actions/runs/53037856499). The system and evidence inspection assertions passed. During the directory hostname mismatch test, RootlessKit could not publish the recreated API on 127.0.0.1 port 32772 because the address was in use. The directory test now requests a port from the host kernel at each API start and checks the published endpoint. Only the matching loopback bind race retries, up to three attempts. `bash tests/directory/port-test.sh` passed locally with the host socket allocator and simulated Compose results for transient collision, repeated collisions and unrelated startup failure. Verify the complete real directory workflow in the matching hosted run.

[c2f331f passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53038410748). Confirmed the bounded port tests, real hostname mismatch, directory outage, independent recovery, registry and evidence details.

### Keyboard recovery

In Chromium 156.0.8078.79 the recorded fixture rehearsal passed a simulated connection reset on the evidence response. The browser withheld the gate, accepted a keyboard retry, showed the sign-off and returned focus after Escape. The hosted [review workflow](../../../apps/web/review-browser.mjs) performs this fault injection once with live API data. Inspect lineage-error.png and inspection-trace.json. The trace is limited to step names, elapsed times and browser version to exclude session headers. This is targeted keyboard coverage. Screen readers, full contrast coverage and wider assistive technology testing remain unverified.

## 1b-06 · JavaScript client

Run `bash scripts/check-sdk.sh` with the pinned Cloud toolchain. Five transport tests passed locally, covering loopback handling, request replay, authorization errors, abort, transient proxy responses and timeout. OpenAPI-derived declarations compiled in a fresh consumer of the offline tarball. A dedicated disposable API check passed scoped asset discovery, denied writes, replay, conflict and cancellation, and repeated the [quickstart](../../../sdk/javascript/README.md) submission with an independent local account. The local host cannot run the isolated assessor. The Cloud queue regression ran 44 cases with one skip and the web bundle passed with existing warnings.

For the full CI example run `UCAP_RESULTS=.local/sdk bash scripts/check-system.sh`. Check sdk.txt, system.txt and access.txt in the matching hosted run. The example uses three steps after host setup, one non-admin account, four domain calls, two login/logout pairs and one isolated host invocation for a successful assessment. Replaying the submission adds a login/logout pair and two calls. The system suite checks a separate blocked report. No public package release, remote transport, webhook, evidence submission or arbitrary code execution is included.

[5d871d7 passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53039109311). Confirmed SDK installation, authenticated submission, replay, isolated evaluation, evidence, blocked CI exit, denied operations and cancellation. The interrupted response, keyboard retry and focus restoration passed with live data.

## 1b-07 · Curated provenance, evaluator contract and diagnostics

For the next checkpoint, retrieved the [official NIST table](https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx) into the ignored Cloud workspace. `python3 -I -B scripts/verify-ssdf.py .local/ssdf-v1.1.xlsx` matched the [migration](../../../db/005-assessments.sql) digest and both task IDs. Supplying contracts/fixtures.json was rejected before parsing. No source workbook is included. No new framework coverage is claimed.

On PostgreSQL 18.7 the [transactional probes](../../../tests/verify-framework.sql) passed after migration. `python3 -I -B tests/isolation.py` passed 11 tests. `bash scripts/cloud.sh check` passed 41 cases, skipped five database cases and built the application with existing warnings. `bash scripts/check-sdk.sh` passed five transport tests and the offline type and package checks. The [shared evaluator cases](../../../tests/evaluator-cases.json) cover invalid versions, injected decisions, duplicate procedures, unsupported IDs and blank details. The database-only diagnostic fixture reported missing services. With the compiled stack started, `bash scripts/diagnose.sh` returned success and both endpoints were healthy. Stopping the worker left API health available but failed readiness and diagnostics.

Run `UCAP_RESULTS=.local/contracts bash scripts/check-system.sh` on the approved rootless host. Inspect access.txt, system.txt, launcher.txt and sdk.txt. The local run used the compiled packaging described above. The separate clean-host installation and a full milestone disposition remain open.

[abacbe4 passed Core assurance](https://github.com/shoyt/ucap/actions/runs/53039780221), including database mapping checks and detection of worker loss in both projects.

## Consolidated verification

See the [milestone report and artifact map](gate.md). The following checkpoint invokes the documented installer in a new disposable project, adds the host persistence and limits probe, and compares all six API evidence responses against isolated evaluation artifacts. Locally, `scripts/verify_results.py` comparison functions accepted the original 1a records with their original six pins, rejected their outdated UCAP snapshot against the current catalog, and verified the dimensions of 14 Chromium captures plus the three keyboard trace events. The fresh combined verification requires the hosted rootless runner. Run `UCAP_RESULTS=results bash scripts/check-system.sh` and verify the conclusion, revision and verification.json in the matching assurance-results artifact. The test runner generates the index only after all included checks complete.

### Installer replay correction

[04f2e3b failed the final report comparison](https://github.com/shoyt/ucap/actions/runs/53040505602). Both evaluator builds produced the same platform manifest (`8b7d0083e548`) but different attestation manifests. Docker's image index IDs changed from `3a932441098f` to `9dcf5d48ab2f` between isolated evaluation and the API run. The installer now performs the only build. Runtime isolation, standalone evaluation and assessed reports all use that installed image. The verification script still requires exact matching IDs, pins and observations.
