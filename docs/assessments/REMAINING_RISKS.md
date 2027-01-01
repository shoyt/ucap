# Remaining risks

No stable release, production deployment or confidential scope is authorized. No unconditional engineering floor has been confirmed for the new revision.

| Risk | Disposition | Required engineering or independent evidence |
| --- | --- | --- |
| Version-only breaking request rename | Full synthetic regression passed at eeff7b8 | [Hosted run](https://github.com/shoyt/ucap/actions/runs/53216780305); current candidate must rerun. |
| Three-control profile approval | Full synthetic regression passed at eeff7b8 | [Prior partial run](https://github.com/shoyt/ucap/actions/runs/53216072013) verified both profile sizes and five negative cases; [paced full run](https://github.com/shoyt/ucap/actions/runs/53216780305) passed. Current candidate must rerun. |
| Coverage and mutation qualification | Baseline measured; full qualification open | [38-file Vitest baseline](COVERAGE.md): 252/1670 lines, 257/1709 branch paths. Merge exact-source system/browser and Python/shell coverage; measure decision edges, critical invariants/mutants and general mutations against permanent thresholds. |
| Dispatcher and readiness | Implementation in progress | Trusted-host continuous dispatch added, full hosted regression pending. Persistent schedule, actual work readiness, supervision/crash/recovery and revoked scope qualification remain open. |
| Networked transport | Open | Qualified TLS boundary, default-deny tested segmentation, actual host and certificate lifecycle, failure tests; loopback default preserved. |
| Repository ingestion / CI trigger | Open | Read-only pinned source adapter, authenticated scoped inbound trigger, bounded parsing/fetch and durable queue pipeline. Synthetic verification first; live source and credentials require approval. |
| Cross-distribution migration and lost key dependencies | Open | Automated logical transfer rehearsal, preservation of original volumes, interruption and rollback, independent custody and lost/wrong historical-key recovery tests. |
| Authentication availability vs guessing | Implementation pending hosted qualification | Migration 016 credits verified session success and retains five failure/in-flight and 30 all-admission limits. Existing source/provider bounds preserved. Actual local/LDAP and transaction concurrency tests required; targeted account denial and shared-peer pressure remain documented residual risk, with additional session reuse and independent review open. |
| Single trusted host and unqualified broad inputs | Open | Local rootless socket pinning and remote/environment refusal added; hosted runtime and independent execution-isolation review pending. Prepare dedicated runner alternative within synthetic scope; approved host and target scope only. |
| Evidence/key custody, disaster recovery | Open | Separation and external key provider path, off-host drill, scheduled encrypted backup/restore and RPO/RTO measurements. |
| Advisory freshness and embedded components | Open | Fresh independent runtime/dependency advisory checks and verified package/image identities. |
| Release trust and operational stability | Open | Authenticated independent signer and reviewer, representative sustained load and final complete 24-hour soak. |
| Accessibility and product breadth | Open | All browser states, automated WCAG checks, human assistive-technology review, and approved target expansion. |
| Repository reuse rights/metadata | Open | Accurate description and topics, owner licensing decision, root license and compatibility review. |

The [previous readiness review](../assurance/1d/readiness.md) distinguishes local synthetic demonstrations from operational qualifications. Retain all historical results and repeat applicable gates for the current candidate.
