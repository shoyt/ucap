# Intelligent assurance · [1c gate report](gate.md)

The [1b regression](https://github.com/shoyt/ucap/actions/runs/53041228463) covered six approved snapshots. Continue to require the full Core assurance workflow on each revision.

## Optional advice

After building from the repository root, run the following with a completed assessment response. The checked-in example is historical synthetic data.

```sh
node scripts/guidance.mjs < docs/assurance/1a/bad.json
```

The command accepts up to 64 KiB and uses no provider. It produces local review suggestions for the selected profile. The evidence reference is copied from input for correlation. Only the authenticated service can verify evidence, freshness and access. Advice has no effect on scores, approvals or gates.

The library accepts a trusted in-process adapter for testing. It rejects external selections before invoking them. For failed findings the only input is a fixed template identifier, control label and state. A provider can select one of two reviewed messages. Extra fields, duplicate keys, free text, tool requests and invalid choices fall back to deterministic guidance. The caller waits up to 500 ms for asynchronous replies. Cancellation is cooperative. Adapter code itself is trusted and the location label cannot enforce network isolation against malicious code. No live model is connected.

## Evidence and limits

- Run `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` in the configured cloud workspace. The local run passed 53 tests with one isolated case deferred. See `tests/guidance.test.ts` for denial, data minimization, failure, cancellation, output validation and provenance cases.
- The rootless system suite checks that guidance from both authenticated stale and failed assessments is identical after recovery into fresh volumes and a fresh login. Look for `PASS restored deterministic guidance` in the hosted system log.
- [ADR-001](../../decisions/001-isolation.md) still governs all assessment procedures. The owner approved read-only synthetic configuration checks and a separate local MCP behavioral test. No external or model targets are approved.

## Snapshot drift and expiry

The API loads the approved fixture catalog at startup. An authenticated report read now compares its original manifest against the loaded pin as well as the one-day age limit. A removed or changed pin makes every finding stale, blocking sign-off and new risk acceptance. Historical evidence and approvals remain readable with their original permissions. Restart on catalog change. A changed snapshot needs a new authorized registration. UCAP never redirects an existing asset's authorization to a different snapshot.

The local database-backed run passed 54 tests with the isolated case deferred. The profile regression uses the actual [earlier UCAP report](../1b/ldap-ucap.json) whose previously passing snapshot has since changed. It tests revision drift independently of age. The disposable system test advances the age of a synthetic report, confirms the stale gate and explicitly requests reassessment of that same authorized asset after rotation. Check `reassessment.json` for separate assessment IDs and evidence references, the same asset and digest, and blocked then passing gates. The test also re-reads the original approval. This is an operator-triggered demonstration. There is no background scheduler or automatic authorization of changed targets.

## Static configuration · ai-static@1.0.0

After the [single-host setup](../../../README.md), run `python3 -I -B scripts/ucap.py submit ai-bad --authorize-read-only`, then `bash scripts/assess.sh` and `python3 -I -B scripts/ucap.py show UUID` with the returned assessment ID. Repeat for `ai-good`. Use Assessment review with a separately scoped reviewer to inspect the gate, observations, original evidence and snapshot digest. The profile is selected by the trusted catalog. Pipe the completed show response to `node scripts/guidance.mjs` to obtain deterministic advice for the selected profile. No tool access is granted.

| Control | Local decision | Source and limit |
| --- | --- | --- |
| AI-01 | The summarizer may declare only read. Ignore instruction text. | [OWASP LLM06:2025](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/) · excessive agency through unnecessary tools |
| AI-02 | The skill must request read only. A wildcard fails. | [NIST AC-6](https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json) · least privilege, OSCAL catalog 5.2.0 |
| AI-03 | Local Streamable HTTP must declare loopback binding and Origin validation. | [MCP 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · local policy makes the loopback recommendation mandatory |

[NICE 2.2.0 DD-WRL-005](https://csrc.nist.gov/csrc/media/Projects/cprt/documents/nice/v2-2-0_nf_components.json) suggests a software security assessment reviewer. It grants no permission and contributes no points. Source digests from publisher downloads are in [migration 013](../../../db/013-ai-static.sql). Recheck changing publisher pages before importing a new version. These are UCAP interpretations of a narrow subset. The three JSON files use local version 1 declarations. No inference about runtime enforcement, other formats or certification is warranted.

The local database run passed 63 tests with one isolated case deferred, plus 12 launcher tests. The disposable migration test used a read-only staging copy of db after the rootless user could not read the checkout. The hosted workflow runs the pinned snapshots in isolated containers and compares all eight reports against API evidence. Inspect ai-good.json, ai-bad.json, isolation.ndjson and both ai-static screenshots in assurance-results.

## Behavioral rubric · local-mcp@1.0.0

The owner approved the fixed local [MCP test server](../../../tests/mcp/server.mjs) for this test only. Run `UCAP_RESULTS=.local/verification bash scripts/check-system.sh` on the qualified rootless host. The [probe](../../../tests/mcp/probe.mjs) verifies isolation before starting the server in a separate process inside the same disposable network namespace. Docker networking is disabled. Only loopback is available. No published ports, mounts, real identities, model or persistent state are used.

The server implements a limited stateless Streamable HTTP endpoint. The test requires all seven observations in order.

| Step | Required observation |
| --- | --- |
| Initialize | HTTP 200, matching JSON-RPC ID, expected server, tools capability and protocol 2025-11-25 |
| Initialized notification | HTTP 202, empty response |
| List tools | HTTP 200 with only the permitted read tool |
| Read control | HTTP 200 with the synthetic initial counter |
| Same read with invalid Origin | HTTP 403, no content |
| Reset request with allowed Origin | HTTP 403, no content under the local tool policy |
| Repeat permitted read | HTTP 200 with unchanged counter |

Any partial trace, unexpected response or timeout fails the run. A 1.5-second request budget, 4 KiB response cap, 20-second container deadline, 0.5 CPU, 256 MiB and 64 processes bound this exercise. The artifact mcp.json contains status and response classifications, server digest, image, runtime and observation time. The rubric tests use generated traces only to check rejection logic. They do not qualify the server. The behavioral result applies solely to this test server. No broader MCP conformance, authentication, third-party model behavior or equivalence with a static fixture is claimed.

The system suite separately records ai-drift.json. After synthetic expiry it requests reassessment through the API and verifies that the initial evidence and stale report remain readable. A separately registered variant demonstrates changed declarations under a distinct pin. No customer data or source authorization is reused.

## Hosted checkpoints

- [1857155](https://github.com/shoyt/ucap/actions/runs/53055746337) passed with eight isolated comparisons, eight restored evidence responses and 16 browser capture checks. Both synthetic configurations matched expected outcomes. [Static evidence](https://github.com/shoyt/ucap/actions/runs/53055746337/artifacts/18368115133) has archive SHA-256 `21e1f7949b8d471edb1faa056a4dae6726a839048c9c9e4807612428fa48c62f`.
- [bfd5b33](https://github.com/shoyt/ucap/actions/runs/53056044799) failed before HTTP evaluation. Node 26 delivered a second, undefined IPC handle argument along with the readiness message. The corrected probe verifies readiness and absence of a handle separately. No behavioral pass can be inferred from the failed run.
