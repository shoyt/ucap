# Synthetic release checks

[Current internal readiness review and OS findings](readiness.md) · Synthetic scope only. Production remains on hold.

The [workflow](../../../.github/workflows/verify.yml) runs on disposable Ubuntu hosts. Only the pinned static fixtures and isolated test server are approved. Never point the deployment tests at a production instance. No release, external service or production key is used.

## How to read the evidence

- [Timer and queue measurements](../../reassessment.md) describe the service-account permissions and workload. The PostgreSQL benchmark runs before rootless setup, in a separate container. Its enforced CPU and memory limits are checked directly in the container.
- `secret-scan.json` covers a tracked HEAD archive with checksum-pinned Gitleaks 8.30.1. It excludes repository history, local files and workflow output. The single reviewed match is the access.txt SHA-256 on line 23 of the archived 1c index. The rule ID, file path, line and full index digest must match. A changed index requires new review.
- `sbom.json` is the CycloneDX lockfile inventory, including development packages. It excludes OS packages and global utilities in the runtime images. npm audit evaluates known npm advisories at execution time. Biome and TypeScript check source. Image checks cover the declared user, volume metadata and identity of the evaluator used for the UCAP self-assessment. The [image review](readiness.md#image-findings-and-release-policy) adds a separate OS advisory inventory. Independent review remains open.
- `verification.json` binds test output to a revision and tools. `provenance.json` covers that index, the SBOM, queue report, secret scan, test results, Git tree and image identifiers. Verify from the downloaded results directory with `openssl pkeyutl -verify -rawin -pubin -inkey rehearsal.pub -sigfile provenance.sig -in provenance.json`. Recompute each referenced SHA-256 before relying on the files. A deliberately changed copy must fail verification.
- Only the disposable public key accompanies this signature. The job discards its private key. This tests the mechanics of signing and corruption detection. Anyone replacing both the public key and files can create a new matching set. Production releases require an independently trusted signer, restricted key access and a separately distributed trust anchor.

Review [1c limitations](../1c/gate.md), [installation](../../../README.md), [rotation](../../security/rotation.md) and [recovery](../../security/restore.md). The reproducible self-check in ucap.json covers only the declared container user and root dependency pins. It does not support production readiness, certification, arbitrary code execution or claims about independent external review.

## Entry regression and queue profile

[Core assurance on c3ac35c](https://github.com/shoyt/ucap/actions/runs/53057444697) passed. The downloaded [results](https://github.com/shoyt/ucap/actions/runs/53057444697/artifacts/18367724317) matched SHA-256 `fd207bdcbd3dc60df412c4a5a691fbc6b57330092878e125dc9c1d36137d049e` and all 38 indexed results matched. The service account started a timed assessment, skipped fresh evidence, reused the same expiry request and was denied across assets and after credential revocation. No persistent timer was installed.

The first hard limit in the [queue sample](queue.json) was the configured admission cap. In one burst of 40 requests, 32 were accepted and eight quota-denied. With one CPU, 512 MiB, eight pool connections and two concurrent claims, all 32 completed including the reclaimed job. Accepted p50 and p95 admission times were 31.15 and 41.14 ms. Peak container memory was 120,754,176 bytes. Recovery took 1.11 ms after forced expiry. The measured 397 queue transactions per second over 81 ms cannot predict sustained throughput. Dispatcher, encryption and application runtimes are excluded. Repeat before sizing.

The [UCAP assessment](ucap.json) recorded the numeric final-stage declaration and seven matching direct root dependency pins. Use the [isolated harness](../../../tests/isolation_docker.py) via the full workflow for independent comparison. Runtime privilege, transitive dependency safety, host trust and broader application security remain outside this result.

## Independent download check

Compare the downloaded archive digest with the GitHub Actions digest from the intended run. Extract to an empty directory. From a clean trusted checkout of exactly that commit run `python3 -I -B scripts/verify-provenance.py /path/to/extracted-directory`. The verification includes the Git tree, lockfile, signature and nested result digests. Starting with the metrics check, metrics.json is required. From the image review checkpoint, the verifier also requires os-api.json, os-db.json, os-evaluator.json, os-review.ndjson and scanner.txt. Use the verifier from the exact source revision for historical artifacts. Never treat the bundled rehearsal key as an independent trust anchor.

## Earlier readiness decision at 73c0deb · hold production

[73c0deb](https://github.com/shoyt/ucap/actions/runs/53057730729) passed the synthetic release rehearsal. The downloaded [archive](https://github.com/shoyt/ucap/actions/runs/53057730729/artifacts/18368980440) matched SHA-256 `f2c7246c7cbac9abf725825cad36661e3d33fcfffa6a8fbf07e6cbd5d6bd8861`. The disposable signature, Git tree, lockfile, five materials and 38 indexed output digests were independently rechecked after download. The inventory had 319 components. Gitleaks reported one reviewed digest match and zero unreviewed findings. The next workflow adds [operational counters](../../operations.md) to the index.

Use UCAP for the approved synthetic demonstrations only. Gate 1d remains open. A production-equivalent host and its authorization boundary have not been supplied. There is no production key custodian, trust anchor or off-host restore evidence. Sustained sizing, OS package vulnerability review and external accessibility and security review remain outstanding. A passing CI run cannot authorize deployment. The product owner must identify the intended host, permitted deployment scope and signing authority before production qualification or release.

## Local installation, recovery and paired assessments · 2026-12-31

[Workflow 53058398592](https://github.com/shoyt/ucap/actions/runs/53058398592) passed on bf4dae1. The [archive](https://github.com/shoyt/ucap/actions/runs/53058398592/artifacts/18367334228) SHA-256 matched `26b2db454d36b1f2c866ea54cfe5ceffa3a12d495b99cb4bc753a09053f82170`. After extraction, `python3 -I -B scripts/verify-provenance.py .local/1d/hosted-53058398592` verified the signature, commit, tree, lockfile, five materials and 39 results. The public key arrived with the archive.

The separate local run used Windows, Ubuntu 24.04 under WSL 2, 12 visible logical processors and 15 GiB guest RAM. Rootless Docker 29.10.2, Compose 5.8.1, PostgreSQL 18.7, Python 3.12.3, Node 26.15.1, npm 11.21.3 and Chrome 159.0.8154.113. The existing installation on 3710 remained separate. For a new trusted checkout on a host where the following project name, volumes and loopback port are unused, run in Ubuntu

```bash
export COMPOSE_PROJECT_NAME=ucap-1d UCAP_PORT=3711
bash scripts/start.sh
bash scripts/diagnose.sh
docker compose port api 3000
python3 -I -B tests/isolation_runtime.py
python3 -I -B tests/isolation.py
python3 -I -B tests/isolation_docker.py
```

All 13 migrations applied, health and readiness passed on 127.0.0.1 and the runtime killed the deadline probe in 1.42 seconds. All 12 launcher tests passed. No persistent administrator was created. Follow the [bootstrap instructions](../../../README.md) in the same shell. Keep the project name and port together for all operator commands. Build scripts use shared image tags, so retain previous images before rebuilding on a shared host.

For the [local checks](local-checks.txt) the Windows shell ran `npm ci --ignore-scripts --no-audit`, `npm run check`, `npm audit` and `npm test` with UCAP_JOB_DB_TEST=1. 66 cases passed. The skipped database case ran in the 18-case Linux suite. No npm advisories were reported. Reproduce the complete sequence on a prepared Linux host with `UCAP_RESULTS=.local/1d bash scripts/check-system.sh`. Locally the component scripts ran separately with the same results directory, Windows Node and Chrome for browser tests and the pinned Linux Node image for `bash scripts/check-sdk.sh`. The first attempt to verify 1c preceded creation of verification.json. Running `python3 -I -B scripts/verify_results.py .local/1d` before `python3 -I -B scripts/verify-1c.py .local/1d` corrected the order. Both passed, as did tests/proof.py and tests/reassess.py.

Eight independent comparisons and 16 screenshot checks passed. Two encrypted backup rehearsals used disposable sources and separate destinations. The first matched all eight evidence responses and preserved approvals and decisions. The second read 11 objects across two key versions. Both rejected the original session and completed resumed rotation. These archives were destroyed at test teardown. No existing installation was backed up or modified by the restore tests.

### End-to-end profile

After building, run `COMPOSE_PROGRESS=quiet python3 -I -B tests/throughput.py > .local/1d/throughput.json` with both launcher slots free. The [benchmark](../../../tests/throughput.py) added in this checkpoint measured the application at bf4dae1. It provisions a disposable project, registers good and contradictory fixtures and runs 60 pairs, starting at least three seconds apart. Each pair includes concurrent submissions, two launcher processes and authenticated reads of reports and encrypted evidence through the API. Both the favorable and blocked outcomes must match. No job states or clocks are changed.

[Raw observations](throughput.json) show 120 distinct jobs, reports and evidence objects in 178.588 s. Pair latency p50 was 1,670.40 ms and p95 was 2,086.51 ms. The paced rate was 0.672 assessments/s. Database size rose from 9,967,295 to 11,327,167 bytes. Seven between-batch samples saw 3–4 connections including the observer and no remaining work. Service peaks were 122,048,512 bytes for API, 115,097,600 for database and 67,653,632 for worker. Each service had one CPU, 512 MiB and 96 PIDs. Evaluator and host overhead are separate.

Limit use to the existing two launcher slots on the tested host. Pacing limited this sample. The separate queue burst hit the configured 32-job cap. Neither establishes peak throughput, multi-tenant capacity, long-term storage needs or a minimum host size. Other synthetic checks shared the host during this run.

## Restore restart regression

[Attempt 1 on 29cbb74](https://github.com/shoyt/ucap/actions/runs/53064833357/attempts/1) restored all eight evidence responses and completed rotation. Restarting the source API then failed because RootlessKit could not bind the original loopback port. The image and signing step did not run on that attempt.

The disposable restore now allocates a host-selected loopback port for each API startup and confirms the published endpoint. Only a matching address-in-use error permits a retry, with a maximum of three attempts. The source and destination remain separate projects. The source session and historical key checks still run after restart. Installed deployments keep their configured ports.

On the same WSL host, `bash tests/directory/port-test.sh` passed the simulated race, repeated collisions, wrong binding and unrelated error cases. `UCAP_RESULTS=.local/1d/port-fix bash tests/system.sh` passed the restored eight-object rotation, source API restart, historical key denial, recovery and SDK checks. Use the full workflow to verify the corrected commit, since rerunning the earlier commit uses the old port selection.

For candidates containing `scripts/verify-lifecycle.py`, also run `python3 -I -B scripts/verify-lifecycle.py /path/to/extracted-directory` after the primary provenance verifier. The second signature binds actual measured verification replay and the four-suite Python source/arc union to the unchanged primary proof and bundled rehearsal key. Both verifiers are required for the new candidate; use the exact historical verifier for earlier artifacts. Neither bundled signature establishes independent release authority.
