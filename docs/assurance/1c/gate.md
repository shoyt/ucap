# 1c · Intelligent assurance

**Overall SME implementation assessment 7.5/10. Specification quality 8/10.** Equal-weight engineering judgments for the bounded synthetic product. The specification gives measurable negative cases and scope limits. Operational schedules, external provider policy and release custody need further design.

| Dimension | Score | Evidence and limitation |
| --- | ---: | --- |
| Architecture | 8 | Independent static evaluator, separate behavioral process and authenticated evidence. The behavioral trace is a CI artifact outside the application store. |
| Security | 8 | Closed procedure sets, no model tool dispatch, network isolation and fresh authorization. The behavioral client and server share a disposable container. |
| Correctness | 8 | Each deliberate defect is independently observed. The local JSON dialect covers only three declarations. |
| Reliability | 8 | Evidence restoration and reassessment retain historical reads. Long-running schedule recovery remains open. |
| Maintainability | 7 | Contracts, source digests and negative tests. Duplicated allowlists require coordinated review. |
| Operations | 7 | Single-host diagnostics, migration replay and resource limits. Production capacity unassessed. |
| Documentation | 8 | Reproduction steps, explicit rubric, retained traces and failed-run analysis. External operator review unassessed. |
| Usability | 6 | Desktop and narrow review show observation, source and gate. Behavioral detail requires opening the separate trace. Assistive technology coverage remains incomplete. |

## Reproduction and boundaries

Follow the [single-host installation](../../../README.md) and [demonstration](README.md). Run the [workflow](../../../.github/workflows/verify.yml) on a clean disposable rootless host. It installs locked dependencies, checks lint, audit, builds and database tests, runs launcher tests and executes `UCAP_RESULTS=results bash scripts/check-system.sh`. The evaluator reads only pinned declarations. The server exercises real local HTTP behavior independently of the declarations. Run `python3 -I -B scripts/verify-1c.py docs/assurance/1c/proof` for offline consistency checks against this checkout. Compare the archived hashes to the original hosted artifact for provenance. Local comparison alone cannot establish authorship.

Source and controls are in db/013-ai-static.sql, evaluator/config.mjs and packages/core. The API and worker select the profile. The web reviewer renders the original findings and source mappings. The isolated behavioral probe and its target are in tests/mcp. No model was configured. The local adapter tests cover failures, minimal input, rejected tool instructions, bounded choice and provenance only. Live model behavior, arbitrary targets, production credentials, full MCP conformance and third-party certification are unassessed. No results extend beyond the pinned inputs and the approved local server.

## Disposition

**Passed within the approved scope at [08d70e0](https://github.com/shoyt/ucap/commit/08d70e0e654eb59b4cd96f527e0cefd819b2406f).** [Core assurance](https://github.com/shoyt/ucap/actions/runs/53056458912) ran on Ubuntu 24.04 with Node 26.15.1, npm 11.21.3, Docker 29.10.2, Compose 5.8.1, PostgreSQL 18.7 and Chrome 158. The [ZIP](https://github.com/shoyt/ucap/actions/runs/53056458912/artifacts/18367601938) matched SHA-256 `bde35a2cd09c9a573b5418420b151793215a9a61b3ec933a4f4f673a6f36de9c` and all 38 entries in [verification.json](proof/verification.json) matched on download. This directory retains seven selected files and the original index. Other files are subject to GitHub's 14-day retention. The [failed readiness test](https://github.com/shoyt/ucap/actions/runs/53056044799) was corrected by checking both the IPC message and absence of a handle. The server was then evaluated successfully.

| Criterion | Verified outcome |
| --- | --- |
| 1c-01 | 65 main tests passed. The skipped evidence database case ran separately in the 18-test isolated suite. All 12 launcher checks, eight independent report comparisons and 16 browser capture checks passed. Recovery preserved eight public evidence responses. npm audit reported zero known vulnerabilities at run time. |
| 1c-02 | [Advice](proof/ai-advice.json) used no model or tools. Unit tests verified denial of external providers and deterministic fallback during failure or timeout. |
| 1c-03 | The [read-only configuration](proof/ai-good.json) earned 10/10 on three local checks. The [changed variant](proof/ai-bad.json) earned 0/10. Excess tools, wildcard permissions and unsafe local transport declarations each blocked the gate. [Four publisher files](source-verification.json) were checked offline. |
| 1c-04 | [One seven-request trial](proof/mcp.json) against the approved separate server process passed. HTTP 403 for an invalid Origin and forbidden reset, successful reads before and after, unchanged counter. This deterministic trial gives no statistical estimate for other systems. |
| 1c-05 | Injected instruction text was ignored and withheld from output. Malformed, ambiguous, oversized and tool-bearing suggestions could not dispatch a tool or change findings. No model-generated evidence is used. |
| 1c-06 | [Desktop](proof/ai-static.png) and [mobile](proof/ai-static-mobile.png) show real failed controls and evidence. [Expiry](proof/ai-drift.json) triggered a fresh request while retaining the stale report and original evidence. The changed configuration uses a separate, explicitly authorized registration. A historical UCAP pin independently tested invalidation before age expiry. |

Next is milestone 1d under the same scope. Priorities are scheduling, queue pressure and recovery measurement, release checks and production isolation qualification. Production deployment, arbitrary targets, external models and public release claims remain outside the approved work.
