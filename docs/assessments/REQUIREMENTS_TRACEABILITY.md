# Requirements and evidence traceability

Use stable A/S/C/R/M/O/D/U/F identifiers in [the engineering scorecard](ENGINEERING_SCORECARD.md) in addition to the [1a–1d milestone criteria](../../TODO.md). Each criterion requires exact commit/image, source paths, test command, actual result, artifact/digest, and limitations. This register is an initial evidence map, not a completed qualification record.

| Area | Implementation/contract | Baseline evidence and next gate |
| --- | --- | --- |
| A, C | [OpenAPI](../../contracts/openapi.json), [api](../../apps/api), [core](../../packages/core), [database](../../db), [evaluator](../../evaluator) | [1a gate](../assurance/1a/README.md), [1c gate](../assurance/1c/gate.md); run current version-only and all-profile approval regressions. |
| S | [threat model](../security/threat-model.md), [evidence](../../packages/evidence), [identity](../../packages/identity), [launcher](../../scripts/launcher.py) | [1b gate](../assurance/1b/gate.md) and [1d readiness](../assurance/1d/readiness.md); complete updated security/invariant, independent review, transport and host gate. |
| R, O | [worker](../../apps/worker), [operations](../operations.md), [reassessment](../reassessment.md), [restore](../security/restore.md) | [throughput](../assurance/1d/throughput.json), [queue](../assurance/1d/queue.json); autonomous dispatch, sustained load, off-host recovery, observation and soak open. |
| M, D | [ci](../../.github/workflows/verify.yml), [contract tests](../../tests/contract.test.ts), [SDK](../../sdk/javascript/README.md), [AGENTS.md](../../AGENTS.md) | [previous hosted run](https://github.com/shoyt/ucap/actions/runs/53181793645); [Vitest source coverage baseline](COVERAGE.md) is measured; merged system, multi-language coverage, decision edges and mutations remain open; verify documentation against current candidate. |
| U | [web](../../apps/web), [access guide](../security/access.md), [system/browser tests](../../tests/system.sh) | [1b verification](../assurance/1b/README.md); full current accessibility and independent usability review pending. |

| F | [Integration mandate](../../AGENTS.md#289-feature-maturity-and-production-integration-qualification), [reassessment](../reassessment.md), [SDK](../../sdk/javascript/README.md) | [Pinned synthetic Git source](../repository-sources.md): F01/F02 implementation partial; real loose-object Git read, exact commit/content binding and eight local negative-control tests. Hosted actual API/sandbox lineage pending. F03–F10 remain separately qualified: signed CI/CD events, topology, migration, and representative live integration. Synthetic work proceeds first. |

Maintain machine-readable criterion record, original result and evidence rather than replacing evidence from failed or older revisions. A prior passing run is historical unless applicability to the new candidate is demonstrated and required regressions rerun.
