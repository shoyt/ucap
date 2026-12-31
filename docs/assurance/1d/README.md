# Synthetic release checks

The [workflow](../../../.github/workflows/verify.yml) runs on disposable Ubuntu hosts. Only the pinned static fixtures and isolated test server are approved. Never point the deployment tests at a production instance. No release, external service or production key is used.

## How to read the evidence

- [Timer and queue measurements](../../reassessment.md) describe the service-account permissions and workload. The PostgreSQL benchmark runs before rootless setup, in a separate container. Its enforced CPU and memory limits are checked directly in the container.
- `secret-scan.json` covers a tracked HEAD archive with checksum-pinned Gitleaks 8.30.1. It excludes repository history, local files and workflow output. The single reviewed match is the access.txt SHA-256 on line 23 of the archived 1c index. The rule ID, file path, line and full index digest must match. A changed index requires new review.
- `sbom.json` is the CycloneDX lockfile inventory, including development packages. It excludes OS packages and global utilities in the runtime images. npm audit evaluates known npm advisories at execution time. Biome and TypeScript check source. Image checks cover the declared user, volume metadata and identity of the evaluator used for the UCAP self-assessment. An OS-layer vulnerability scan and independent review remain open.
- `verification.json` binds test output to a revision and tools. `provenance.json` covers that index, the SBOM, queue report, secret scan, test results, Git tree and image identifiers. Verify from the downloaded results directory with `openssl pkeyutl -verify -rawin -pubin -inkey rehearsal.pub -sigfile provenance.sig -in provenance.json`. Recompute each referenced SHA-256 before relying on the files. A deliberately changed copy must fail verification.
- Only the disposable public key accompanies this signature. The job discards its private key. This tests the mechanics of signing and corruption detection. Anyone replacing both the public key and files can create a new matching set. Production releases require an independently trusted signer, restricted key access and a separately distributed trust anchor.

Review [1c limitations](../1c/gate.md), [installation](../../../README.md), [rotation](../../security/rotation.md) and [recovery](../../security/restore.md). The reproducible self-check in ucap.json covers only the declared container user and root dependency pins. It does not support production readiness, certification, arbitrary code execution or claims about independent external review.

## Entry regression and queue profile

[Core assurance on c3ac35c](https://github.com/shoyt/ucap/actions/runs/53057444697) passed. The downloaded [results](https://github.com/shoyt/ucap/actions/runs/53057444697/artifacts/18367724317) matched SHA-256 `fd207bdcbd3dc60df412c4a5a691fbc6b57330092878e125dc9c1d36137d049e` and all 38 indexed results matched. The service account started a timed assessment, skipped fresh evidence, reused the same expiry request and was denied across assets and after credential revocation. No persistent timer was installed.

The first hard limit in the [queue sample](queue.json) was the configured admission cap. In one burst of 40 requests, 32 were accepted and eight quota-denied. With one CPU, 512 MiB, eight pool connections and two concurrent claims, all 32 completed including the reclaimed job. Accepted p50 and p95 admission times were 31.15 and 41.14 ms. Peak container memory was 120,754,176 bytes. Recovery took 1.11 ms after forced expiry. The measured 397 queue transactions per second over 81 ms cannot predict sustained throughput. Dispatcher, encryption and application runtimes are excluded. Repeat before sizing.

The [UCAP assessment](ucap.json) recorded the numeric final-stage declaration and seven matching direct root dependency pins. Use the [isolated harness](../../../tests/isolation_docker.py) via the full workflow for independent comparison. Runtime privilege, transitive dependency safety, host trust and broader application security remain outside this result.

## Independent download check

Compare the downloaded archive digest with the GitHub Actions digest from the intended run. Extract to an empty directory. From a clean trusted checkout of exactly that commit run `python3 -I -B scripts/verify-provenance.py /path/to/extracted-directory`. The verification includes the Git tree, lockfile, signature and nested result digests. Starting with the metrics check, metrics.json is required. Never treat the bundled rehearsal key as an independent trust anchor.

## Internal readiness decision · hold production

[73c0deb](https://github.com/shoyt/ucap/actions/runs/53057730729) passed the synthetic release rehearsal. The downloaded [archive](https://github.com/shoyt/ucap/actions/runs/53057730729/artifacts/18368980440) matched SHA-256 `f2c7246c7cbac9abf725825cad36661e3d33fcfffa6a8fbf07e6cbd5d6bd8861`. The disposable signature, Git tree, lockfile, five materials and 38 indexed output digests were independently rechecked after download. The inventory had 319 components. Gitleaks reported one reviewed digest match and zero unreviewed findings. The next workflow adds [operational counters](../../operations.md) to the index.

Use UCAP for the approved synthetic demonstrations only. Gate 1d remains open. A production-equivalent host and its authorization boundary have not been supplied. There is no production key custodian, trust anchor or off-host restore evidence. Sustained sizing, OS package vulnerability review and external accessibility and security review remain outstanding. A passing CI run cannot authorize deployment. The product owner must identify the intended host, permitted deployment scope and signing authority before production qualification or release.
