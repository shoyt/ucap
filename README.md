# UCAP · Uniform Compliance and Assurance Platform

UCAP independently inspects approved work product snapshots and links each narrow conclusion to authenticated evidence. The current synthetic scope supports six original pinned snapshots, two AI configuration snapshots, and two linked synthetic Git revisions on a single supported Linux host per deployment. Use synthetic data and a throwaway local password only. Milestone 1b adds [optional directory sign-in](docs/security/directory.md) for isolated OpenLDAP tests and a [browser console for access administration and assessment review](docs/security/access.md), including [risk and remediation decisions](docs/security/governance.md). For synthetic deployments see [operational key rotation](docs/security/rotation.md). Disposable cloud integration tests exercise the complete synthetic stack; persistent hosted assessment processing, cross-host production qualification, and arbitrary repository access remain unavailable.

[Work plan and gate matrix](TODO.md) · [Architecture](docs/architecture.md) · [Threat model](docs/security/threat-model.md) · [HTTP contract](contracts/openapi.json) · [Verification record](docs/assurance/1a/README.md)

[Scheduled reassessment and scoped expiry events](docs/reassessment.md) · [Operations and upgrades](docs/operations.md)

[Milestone 1c · Synthetic AI configuration checks and review](docs/assurance/1c/README.md)

[JavaScript SDK quickstart](sdk/javascript/README.md) · [Asset registry](docs/security/access.md#asset-registry) · [Restore rehearsal](docs/security/restore.md)

## Run locally

**Use a fresh project for the Alpine PostgreSQL image.** Existing Debian database volumes require a separate [logical migration](docs/operations.md#upgrade-and-recover). Keep the previous installation intact.

Follow the [environment guide](docs/development.md). From the project directory on Windows, enter Ubuntu with `wsl -d Ubuntu-24.04`. Run the remaining commands **inside Ubuntu** as the regular user with the rootless Docker context. The scripts use Bash, Python 3, curl, OpenSSL, tar and Docker Compose. Use a trusted checkout. Keep Ubuntu open while using the services on WSL.

```bash
bash scripts/start.sh
docker compose ps
bash scripts/diagnose.sh
curl -fsS http://127.0.0.1:3710/v1/ready
```

The installer builds pinned Linux images, generates deployment-specific secrets if none exist, starts PostgreSQL, applies checksummed migrations and starts the API and worker. A restart reuses existing named volumes. Readiness checks connectivity and recent worker activity. The launcher checks the sandbox separately on dispatch.

On a new deployment, provision the first administrator once. Use a username of 3–64 letters, numbers, dots, underscores or hyphens beginning with a letter or number. Choose a unique 15–128 character synthetic password. Do not pass it on the command line. The CLI prompts without echo. There is no default password or HTTP enrollment endpoint.

```bash
python3 -I -B scripts/ucap.py bootstrap
```

For a lost local administrator password, follow the [trusted-host recovery procedure](docs/security/recovery.md). It requires a ticket, invalidates previous sessions and preserves account scope.

## Demonstrate an assessment

After migrating from 1a to a compatible fresh database, run `bash scripts/start.sh` before using the new CLI. The original API rejects the explicit provider field. Existing installations retain their administrator account. The LDAP dependency changed the approved UCAP lockfile digest. Finish any queued self-assessments before upgrading and register the new UCAP snapshot before requesting a new self-assessment.

Submit the contradictory fixture. This records explicit read-only authorization for its exact snapshot. The CLI returns a request ID and an assessment ID. Supply the same request ID with `--request-id` to safely retry the same submission.

```bash
python3 -I -B scripts/ucap.py submit contradictory --authorize-read-only
bash scripts/assess.sh
python3 -I -B scripts/ucap.py show <assessment-id>
```

Replace `<assessment-id>` with the returned UUID. The one-job launcher is useful for this example. For continuous automatic queue consumption, run `bash scripts/runner.sh` from the trusted host under an approved user supervisor (see [dispatcher operations](docs/operations.md#trusted-host-dispatcher)). Stop it before stopping or migrating the services. Use `/v1/runner-ready` for continuous-processing readiness; `/v1/ready` remains the control-plane startup check. Durable interval scheduling is available through the [persistent host timer](docs/reassessment.md); hosted qualification of the latest implementation and multi-host execution remain open. The resident worker monitors leases and recovery. The launcher asks the supervisor to claim work, runs the isolated check and submits bounded observations. Neither the worker nor the API mounts the Docker socket. `show` can also inspect queued or interrupted operations. To cancel, run `python3 -I -B scripts/ucap.py cancel <assessment-id> <version>`.

The [contradictory report](docs/assurance/1a/contradictory.json) shows a declared root user and inconsistent dependency pin despite the supplied success claim. Other original inputs are `good`, `bad`, `incomplete`, `unsupported` and `ucap`. The last covers only the project's deployment Dockerfile, root package manifest and root lockfile. A pass applies strictly to the selected profile. The ai-good and ai-bad fixtures use three read-only checks in a separate profile. See [mapping limits](docs/frameworks.md) and [scoring](docs/decisions/003-jobs-scoring.md).

## Public API

All normal client calls use the [OpenAPI 3.1 contract](contracts/openapi.json). The server reads its routes, security policy and schemas at runtime. Use unambiguous JSON with unique object keys and a single occurrence of each applicable sensitive request header. Keep the API on the local loopback interface. Set `UCAP_PORT` consistently in the installer and CLI to change the default port. Do not expose this HTTP-only development service to a network.

| Operation | Behavior |
| --- | --- |
| GET /v1/health and /v1/ready | Process liveness and service readiness |
| POST /v1/session | Send `provider: "local"`, username and password for a 15-minute opaque token. Existing v1 clients may omit provider. Configured directories accept explicit `provider: "ldap"`. |
| GET or DELETE /v1/session | Inspect or revoke the current session |
| GET /v1/assets | Discover up to 100 authorized assets and their scoped request histories |
| POST /v1/assets | Register a name, allowed fixture and explicit authorizeReadOnly flag |
| GET /v1/assets/{assetId} | Inspect authorized name and pinned snapshot digest |
| POST /v1/assets/{assetId}/assessments | Queue one assessment |
| GET /v1/assessments/{assessmentId} | Poll status, version, control results, coverage and gate |
| POST /v1/assessments/{assessmentId}/cancel | Require version matching a cancelable operation |
| GET /v1/evidence/{evidenceId} | Recheck scope and integrity, audit access, return manifest and observations |

Version-guarded mutations use the resource's current integer `version` in request bodies, with a stale value rejected as a conflict. The 0.2.0 contract rejects obsolete field names; upgrade the application, SDK, and database together. Prior migration checksums and historical request receipts are retained.

Registration and submission each require a distinct UUID `Idempotency-Key`. Identical repeats by the same user return the original ID. Changed requests, stale versions and terminal cancellations return 409. Inspect the latest state before retrying. Errors carry a machine code and correlation ID. Missing or corrupt evidence prevents a favorable report. Current evidence ages out after 24 hours for the fixture profile. Permission changes and account disabling take effect on subsequent access. Login permits at most five failed or in-flight attempts and 30 total admissions per provider/account window of one minute. A successfully committed login releases only its own failure-budget reservation. Existing bearer sessions are not blocked by the login limit; reuse a current session rather than reauthenticating for every API read. Wait for the window after HTTP 429. Targeted failed guesses can still temporarily prevent new logins, so no guarantee of authentication availability is implied.

## Verify and operate

Run `npm ci`, `npm run check`, `npm audit` and `npm test` with the pinned Node toolchain. Use `npm run coverage:unit` for the reconciled [Vitest source coverage baseline](docs/assessments/COVERAGE.md); it is not full system coverage. The coverage tooling changes the approved UCAP own configuration snapshot pin; drain queued self-assessments before upgrading and register the new pinned snapshot separately. In restricted Windows PowerShell use `npm.cmd`. Run the [full verification sequence](docs/assurance/1a/README.md) to include disposable PostgreSQL, worker recovery, sandbox, CLI and encrypted evidence tests. The domain suites have separate database opt-ins to prevent accidental use of existing data.

Run `bash scripts/diagnose.sh` from the same Compose project. It checks the running services and loopback health and readiness without credentials. Exit zero means all these checks passed. A live API with failed readiness can indicate a missing worker heartbeat or a database outage. Inspect service status and logs before restarting. Readiness does not certify evaluator isolation or evidence integrity. The full disposable verification also requires GnuPG with gpgconf, Python 3.11 or later, Node with the pinned npm toolchain and Chrome.

Use `docker compose logs --tail 60 api worker` to inspect sanitized events. Stop the trusted dispatcher first, then use `docker compose stop` to stop services, then rerun the installer to resume. Preserve the original PostgreSQL, encrypted evidence, password and key volumes together. Deleting volumes destroys data or its recovery dependencies. The installer refuses a partially missing project volume set, including loss of all secret volumes while database or evidence volumes remain. The normal provision command is validation-only; initialize new projects using the guarded installer, never by regenerating missing secrets. Keep backups and independent key custody outside the project. [ADR-002](docs/decisions/002-evidence.md) describes publication and recovery limits.

GitHub Actions runs the local and isolated directory suites. UCAP is under development. Production deployment and use with confidential evidence require further review.

## Independent source review

Use the [exact-revision reviewer guide](docs/assessments/AI_REVIEW.md) and the hosted source inventory to inspect the complete committed tree without executing repository content or accessing local secrets.

The `git-good` and successor `git-bad` synthetic revisions exercise immutable read-only Git ingestion, including exact commit and content lineage in authenticated evidence and separately scoped signed CI gates. See [repository source policy](docs/repository-sources.md). It does not authorize arbitrary repositories or Git remotes.

The [signed synthetic CI integration](docs/ci-integration.md) adds scoped Ed25519 event delivery, durable idempotent dispatch and a fail-closed evidence gate for that pinned source. The provider retains its private signing key. Historical disposable [cloud integration checkpoints](docs/assessments/CLOUD_QUALIFICATION.md) exercised accepted and rejected successor CI events, automated dispatch, and evidence-backed terminal gates. Current-candidate release qualification remains open; arbitrary live CI and repository access remain outside the authorized synthetic scope.
