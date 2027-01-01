# Remaining risks

No stable release, production deployment or confidential scope is authorized. No unconditional engineering floor has been confirmed for the new revision.

| Risk | Disposition | Required engineering or independent evidence |
| --- | --- | --- |
| Version-only breaking request rename | Corrective implementation; full regression pending | Exact 0.2.0 contract, SDK, current and legacy receipt replay, forward migration. |
| Three-control profile approval | Approval checks passed on c251da0; full regression pending | [Hosted run](https://github.com/shoyt/ucap/actions/runs/53216072013) verified both profile sizes and blocked missing, duplicate, foreign, failed and altered controls; later rate throttle prevented complete run. |
| Coverage and mutation qualification | Open | Measure 95% line/90% branch and decision edges; 100% critical invariants/mutants; 90% general mutants with inventories. |
| Dispatcher and readiness | Implementation in progress | Trusted-host continuous dispatch added, full hosted regression pending. Persistent schedule, actual work readiness, supervision/crash/recovery and revoked scope qualification remain open. |
| Networked transport | Open | Qualified TLS boundary, default-deny tested segmentation, actual host and certificate lifecycle, failure tests; loopback default preserved. |
| Repository ingestion / CI trigger | Open | Read-only pinned source adapter, authenticated scoped inbound trigger, bounded parsing/fetch and durable queue pipeline. Synthetic verification first; live source and credentials require approval. |
| Cross-distribution migration and lost key dependencies | Open | Automated logical transfer rehearsal, preservation of original volumes, interruption and rollback, independent custody and lost/wrong historical-key recovery tests. |
| Authentication availability vs guessing | Open | Current account-wide five/minute success-inclusive bucket; verify failure-only budgeting, bounded source/provider resource limits, shared-peer/targeted denial trade-offs and short-token reuse. |
| Single trusted host and unqualified broad inputs | Open | Independent execution isolation review; validate local socket, prepare dedicated runner alternative within synthetic scope; approved host and target scope only. |
| Evidence/key custody, disaster recovery | Open | Separation and external key provider path, off-host drill, scheduled encrypted backup/restore and RPO/RTO measurements. |
| Advisory freshness and embedded components | Open | Fresh independent runtime/dependency advisory checks and verified package/image identities. |
| Release trust and operational stability | Open | Authenticated independent signer and reviewer, representative sustained load and final complete 24-hour soak. |
| Accessibility and product breadth | Open | All browser states, automated WCAG checks, human assistive-technology review, and approved target expansion. |
| Repository reuse rights/metadata | Open | Accurate description and topics, owner licensing decision, root license and compatibility review. |

The [previous readiness review](../assurance/1d/readiness.md) distinguishes local synthetic demonstrations from operational qualifications. Retain all historical results and repeat applicable gates for the current candidate.
