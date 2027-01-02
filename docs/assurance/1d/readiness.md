# Milestone 1d internal readiness review

**Overall SME implementation assessment 7.5/10 for the synthetic deployment. Specification quality 8/10.** This is an equal-weight engineering judgment across eight dimensions. It is separate from the automated scores for pinned declarations. The specification defines the approval boundary, observable failures and gate criteria. The owner selected [99.9% monthly availability and one-hour recovery point and recovery time objectives](../../operations.md#service-objectives). These remain unverified.

**Decision · keep production on hold.** A locally reproducible synthetic installation is supported on the tested host. Production qualification remains open. No release, external deployment, confidential work product, external model or untrusted code is authorized by these results.

| Dimension | Score | Basis and remaining limitation |
| --- | ---: | --- |
| Architecture | 8 | API, worker, durable PostgreSQL queue, protected evidence and offline evaluators. The trusted operator remains a single-host dependency. |
| Security | 7 | Denial tests, rootless limits and key recovery passed. OS advisories and independent review remain open. |
| Correctness | 8 | Eight independent report comparisons including contradictory and incomplete inputs. Scope is limited to two profiles. |
| Reliability | 8 | Restart, lease fencing, concurrent rotation and two independent recovery deployments passed. Multi-host failover is unassessed. |
| Maintainability | 8 | Locked toolchain, SDK contract, migration checksums and mutation tests. Repeated image pins need coordinated updates. |
| Operations | 7 | Load samples and aggregate diagnostics exist. No off-host recovery, retention automation or long-duration capacity validation. |
| Documentation | 8 | Reproduction, restoration, administration and upgrade steps are recorded. An independent operator has yet to repeat the upgrade. |
| Usability | 6 | Browser workflows, recovery paths and narrow layouts passed. External assistive-technology review remains open. |

## Reproduce the tested scope

Use the [installation and demonstration](../../../README.md), [architecture](../../architecture.md), [operator guide](../../operations.md) and [local evidence record](README.md#local-installation-recovery-and-paired-assessments--2026-12-31). The API, console and supervisor live in apps. Shared contracts, evidence handling and authorization live in contracts and packages. The evaluator runs in a disposable container. PostgreSQL holds leases and references, keeping encrypted object files and wrapping keys on separate volumes. The [workflow](../../../.github/workflows/verify.yml) exercises this separation from a fresh checkout.

| Criterion | Observed outcome | Limit |
| --- | --- | --- |
| 1d-01 | [Hosted regression](https://github.com/shoyt/ucap/actions/runs/53064021883), [local replay](local-checks.txt), eight outcomes, scoped scheduling, MCP, drift, directory and Chrome checks passed. | No live directory, model or persistent scheduler. |
| 1d-02 | [Queue pressure](queue.json) and [paired workload](throughput.json) verified bounded admission, lease recovery, distinct evidence and service limits. | Three-minute paced workload. Long-term sizing and disaster recovery targets unassessed. |
| 1d-03 | [Encrypted recovery](../../security/restore.md) passed on fresh volumes in two projects, including historical reads and revocation of copied sessions. | Same host and operator. No independent key custody or off-host backup. |
| 1d-04 | Locked dependency audit, secret check, contract, proof mutations, static checks, system, browser, [OS inventory](os-review.ndjson), CycloneDX and signing rehearsal. | Trivy freshness and external signer trust remain open. |
| 1d-05 | Runtime limits, isolation and unsafe input rejection verified for authorized pinned fixtures. | **Production blocked.** No authorized production boundary or validated arbitrary execution. |
| 1d-06 | [Self-assessment](ucap.json) independently checks declared final user and seven direct root dependency pins. Repeat via tests/isolation_docker.py and scripts/verify_results.py after installation and system checks. | Self-review and static observations cannot certify runtime security. |
| 1d-07 | [Telemetry, upgrade and lifecycle procedures](../../operations.md), [key management](../../security/rotation.md) and this decision record. | No external release approval. Independent validation remains required for broader claims. |

## Replaying a readiness check

The system pipeline runs the 120-assessment paired profile on the just-built runtime in a new disposable Compose project. The signed result index includes `throughput.json`. Verification checks the revision, evaluator identity, 60 pair timings, nearest-rank percentiles, rate, seven database samples and service limits. The profile measures paced throughput. It does not establish maximum capacity or an operational service objective.

From a trusted checkout at the workflow revision, extract the assurance-results artifact into a separate directory. Run the following with the extracted directory as the last argument.

```bash
python3 -I -B scripts/verify-provenance.py .local/results
python3 -I -B scripts/verify-provenance.py --require-current .local/results
```

The first command checks historical evidence. It repeats all fixture comparisons, screenshot and trace checks, and independently derives the UCAP snapshot, final user declaration and direct root pins from that checkout. A passing self-assessment score covers only those two procedures. The second also requires the verification clock to fall between the download and the next scheduled database update, excluding the update instant. An expired report remains usable as history. Obtain a new scan before relying on current coverage.

An independent reviewer can provide a detached Ed25519 signature over the exact bytes of `provenance.json`. Obtain their public key separately from an authenticated source. Keep the private key outside the deployment, repository and CI. The verifier accepts only the public key and signature.

```bash
python3 -I -B scripts/verify-provenance.py --require-current \
  --review-key /trusted/reviewer.pub --review-signature /reviews/provenance.sig .local/results
```

Both review arguments are required together. A key inside the results directory or a copy of the rehearsal key is rejected. CI exercises this path with disposable test keys only. The operator must verify the reviewer's identity and authority. A signature confirms the reviewed manifest and cannot confer production approval or risk acceptance.

## Image findings and release policy

After building the rootless stack, run `mkdir -p .local/1d` and `UCAP_RESULTS=.local/1d bash scripts/check-images.sh`. Trivy 0.77.0 uses a downloaded advisory database, then analyzes locally saved images offline. The script compares ordered layer digests to Docker and challenges that comparison with a changed list. The shared API and worker image is scanned once. Findings count package and advisory pairs, including repeated dependencies. They do not establish exploitability. Full reports, database timestamps and the review summary are bound into the rehearsal signature. Missing results or mismatched layers fail verification. A successful evidence collection job does not mean a release is safe.

The Actions summary displays the signed `release-review.md` table. Production stays on hold even if a future scan lists no matches. A zero in the fixed-version column means the scanner supplied no fixed version. To check a downloaded assurance-results archive, extract it into a separate folder and run `python3 -I -B scripts/verify-provenance.py <folder>` from a trusted checkout of the exact run revision. The verifier requires the complete fixture and screenshot inventory, compares all three reports against signed ordered Docker layers and recomputes both review files. It cannot establish the identity of a signer using a bundled key.

**Historical Debian baseline.** Local database snapshot dated 2026-12-31 at 07:08 UTC. The application and evaluator each reported 222 matches, including 11 high and one critical. PostgreSQL reported 471 matches including 86 high and one critical. No fixed version was listed by this scan. Counts change with the advisory database. The [local review](os-review.ndjson) retains all severity counts and image identities.

- [Debian CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853) explains that the relevant MiniZip code was excluded from the Bookworm zlib binary build. Keep the scanner finding and check separately bundled software before making a broader determination.
- [Debian CVE-2026-6653](https://security-tracker.debian.org/tracker/CVE-2026-6653) lists the installed Trixie libxml2 package as vulnerable. Debian and the scanner assign different severity. No UCAP-specific reachability determination was made. Retain this as an unresolved production finding.

## Critical finding remediation

[Hosted baseline](https://github.com/shoyt/ucap/actions/runs/53155560570) recorded Bookworm zlib1g 1:1.2.13.dfsg-1+deb12u1 twice and Trixie libxml2 2.12.7+dfsg+really2.9.14-2.1+deb13u3 once. The replacement Node 26.15.1 Trixie image contains zlib1g 1:1.3.dfsg+really1.3.1-1+deb13u1. The replacement PostgreSQL 18.7 Alpine image contains libxml2 2.13.9-r5. These are fresh synthetic installations only. See [upgrade restrictions](../../operations.md#upgrade-and-recover).

The scanner now includes the package inventory. The signed review records the installed package version and checks both prior CVEs across all severities. Missing target packages, unexpected OS families and mismatched layers fail verification. No advisory is suppressed. Compare the current run with the historical baseline using its own database timestamp. A clean OS result cannot rule out separately bundled libraries.

[First replacement scan](https://github.com/shoyt/ucap/actions/runs/53157530171) passed after correcting the [directory TLS build failure](https://github.com/shoyt/ucap/actions/runs/53156966825). All 39 indexed outputs verified. Neither prior advisory matched. Critical counts fell from three to zero. High package matches changed from 11 to 53 per Node image and from 86 to three on PostgreSQL. The Node scan supplied no fixed versions. The database listed 13 fixable matches across four packages. Counts include repeated dependencies. The December 31 advisory database was already past its scheduled update at download. Repeat before release.

The installer builds a local PostgreSQL image from that Alpine pin. [Checksums](../../../deploy/alpine.sha256) select BusyBox, busybox-binsh and ssl_client 1.38.0-r13 and krb5-libs 1.22.5-r0 on x86-64 and ARM64. Only x86-64 was exercised locally. The build checks hashes, installs with Alpine signature verification offline and declares the postgres user. The signed report rechecks the package versions and advisory refresh window. If packages disappear from the mirror, review replacement revisions and hashes before rebuilding. The disposable host preflight and queue benchmark still exercise the upstream base, separately from the patched deployment and evidence tests.

### High advisory remediation

[The previous signed run](https://github.com/shoyt/ucap/actions/runs/53158501425) cleared all PostgreSQL matches. Its two Node inventories had the same [17 high advisories](high-baseline.json) across 20 Debian packages. There were 53 package matches per image. Seven advisories concerned SQLite, four concerned util-linux and six concerned ncurses, glibc, systemd, ACL, dpkg and Perl. The scanner listed no fixed Debian versions.

The application and evaluator now use the pinned Alpine 3.25 build of Node 26.15.1. The signed review records any prior package names still installed and checks all 19 previous advisory IDs at every severity. These observations apply to OS packages only. Node still bundles components such as SQLite. No assessment of separately linked code or general exploitability is implied. The isolated directory, MCP and evidence test helpers are outside the three runtime inventories.

On January 1, 2027, clean downloads from GHCR and the Google mirror both returned Trivy data updated December 31 at 07:08 UTC, past its scheduled refresh. A second check against [Alpine main](https://secdb.alpinelinux.org/v3.25/main.json) identified the musl 1.2.6-r9 security revision for OVE-20261229-0001. The installer pins musl and musl-utils to that revision on all three images and applies the BusyBox fixes to both Node images. The workflow downloads this vendor feed separately, compares installed source versions with listed fixes via isolated `apk version -t`, and signs the feed and results. The offline verifier checks coverage and counts using the recorded comparisons. A missing feed entry carries no assurance. Recheck against an updated Trivy snapshot before release.

BusyBox timeout needed a parent process. Docker init now runs in the evaluator namespace. A one-second canary must terminate with exit 137 and leave no container behind. The external launcher deadline remains independent. Drain queued self-assessments before registering the refreshed Dockerfile digest.

[Hosted Alpine regression](https://github.com/shoyt/ucap/actions/runs/53166027613) passed on e09ce5c. The three runtime reports showed zero package matches and no remaining names from the 20 affected Debian packages. The 399 Alpine comparisons were independently replayed. The Trivy snapshot was overdue. On January 1 at 17:26 UTC both clean registry downloads still returned the December 31 snapshot.

### Database portability check

Two isolated, network-disabled PostgreSQL 18.7 containers with disposable storage used the previous Debian and replacement Alpine pins. Both ran all 13 migrations. A custom-format logical dump and single-transaction restore preserved schema history digests, table grants and the IDs and names of four synthetic organizations. Reapplying the migrations succeeded. This check excluded application evidence and real user data.

Both clusters reported en_US.utf8. Default ordering differed for alpha, Álpha, Zeta and βeta. Repeating the check with `ORDER BY name COLLATE "C", id` produced identical results. The access API uses explicit byte ordering for its name and permission lists. The hosted access test checks the mixed-case and multilingual role names.

Before any production decision, review affected package paths and available image updates, repeat the inventory, and record independent risk decisions. A private candidate has been selected for synthetic verification. Run the [read-only preflight](../../operations.md#private-candidate-preflight) on that host before attempting isolation and recovery tests. No production data scope is approved. The release reviewer and independent recovery custodian remain unassigned. No external publication or certification is recommended.

For candidates that include the separate verification lifecycle proof, the corresponding `python3 -I -B scripts/verify-lifecycle.py <folder>` check is conjunctive with the primary provenance verifier. The new Python raw trace and exact union are signed separately because measuring the final verification of the primary index is otherwise self-referential. This proves that the measured replay checked the unchanged synthetic proof; it does not establish independent signer identity, full coverage qualification, or production readiness.
