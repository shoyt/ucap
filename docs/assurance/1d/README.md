# Synthetic release checks

The [workflow](../../../.github/workflows/verify.yml) runs on disposable Ubuntu hosts. Only the pinned static fixtures and isolated test server are approved. Never point the deployment tests at a production instance. No release, external service or production key is used.

## How to read the evidence

- [Timer and queue measurements](../../reassessment.md) describe the service-account permissions and workload. The PostgreSQL benchmark runs before rootless setup, in a separate container. Its enforced CPU and memory limits are checked directly in the container.
- `secret-scan.json` covers a tracked HEAD archive with checksum-pinned Gitleaks 8.30.1. It excludes repository history, local files and workflow output. The single reviewed match is the access.txt SHA-256 on line 23 of the archived 1c index. The rule ID, file path, line and full index digest must match. A changed index requires new review.
- `sbom.json` is the CycloneDX lockfile inventory, including development packages. It excludes OS packages and global utilities in the runtime images. npm audit evaluates known npm advisories at execution time. Biome and TypeScript check source. Image checks cover the declared user, volume metadata and identity of the evaluator used for the UCAP self-assessment. An OS-layer vulnerability scan and independent review remain open.
- `verification.json` binds test output to a revision and tools. `provenance.json` covers that index, the SBOM, queue report, secret scan, test results, Git tree and image identifiers. Verify from the downloaded results directory with `openssl pkeyutl -verify -rawin -pubin -inkey rehearsal.pub -sigfile provenance.sig -in provenance.json`. Recompute each referenced SHA-256 before relying on the files. A deliberately changed copy must fail verification.
- Only the disposable public key accompanies this signature. The job discards its private key. This tests the mechanics of signing and corruption detection. Anyone replacing both the public key and files can create a new matching set. Production releases require an independently trusted signer, restricted key access and a separately distributed trust anchor.

Review [1c limitations](../1c/gate.md), [installation](../../../README.md), [rotation](../../security/rotation.md) and [recovery](../../security/restore.md). The reproducible self-check in ucap.json covers only the declared container user and root dependency pins. It does not support production readiness, certification, arbitrary code execution or claims about independent external review.
