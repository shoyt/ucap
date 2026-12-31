# Intelligent assurance · verification in progress

The [1b regression](https://github.com/shoyt/ucap/actions/runs/53041228463) covered six approved snapshots. Continue to require the full Core assurance workflow on each revision.

## Optional advice

After building from the repository root, run the following with a completed assessment response. The checked-in example is historical synthetic data.

```sh
node scripts/guidance.mjs < docs/assurance/1a/bad.json
```

The command accepts up to 64 KiB and uses no provider. It produces local review suggestions for the two existing controls. The evidence reference is copied from input for correlation. Only the authenticated service can verify evidence, freshness and access. Advice has no effect on scores, approvals or gates.

The library accepts a trusted in-process adapter for testing. It rejects external selections before invoking them. For failed findings the only input is a fixed template identifier, control label and state. A provider can select one of two reviewed messages. Extra fields, duplicate keys, free text, tool requests and invalid choices fall back to deterministic guidance. The caller waits up to 500 ms for asynchronous replies. Cancellation is cooperative. Adapter code itself is trusted and the location label cannot enforce network isolation against malicious code. No live model is connected.

## Evidence and limits

- Run `UCAP_JOB_DB_TEST=1 bash scripts/cloud.sh check` in the configured cloud workspace. The local run passed 53 tests with one isolated case deferred. See `tests/guidance.test.ts` for denial, data minimization, failure, cancellation, output validation and provenance cases.
- The rootless system suite checks that guidance from both authenticated stale and failed assessments is identical after recovery into fresh volumes and a fresh login. Look for `PASS restored deterministic guidance` in the hosted system log.
- [ADR-001](../../decisions/001-isolation.md) still governs all assessment procedures. New synthetic configuration checks need authorization. Real behavioral evaluation needs an expressly approved target. No AI-specific findings, behavioral results or AI drift verification are claimed.

## Snapshot drift and expiry

The API loads the approved fixture catalog at startup. An authenticated report read now compares its original manifest against the loaded pin as well as the one-day age limit. A removed or changed pin makes every finding stale, blocking sign-off and new risk acceptance. Historical evidence and approvals remain readable with their original permissions. Restart on catalog change. A changed snapshot needs a new authorized registration. UCAP never redirects an existing asset's authorization to a different snapshot.

The local database-backed run passed 54 tests with the isolated case deferred. The profile regression uses the actual [earlier UCAP report](../1b/ldap-ucap.json) whose previously passing snapshot has since changed. It tests revision drift independently of age. The disposable system test advances the age of a synthetic report, confirms the stale gate and explicitly requests reassessment of that same authorized asset after rotation. Check `reassessment.json` for separate assessment IDs and evidence references, the same asset and digest, and blocked then passing gates. The test also re-reads the original approval. This is an operator-triggered demonstration. There is no background scheduler or automatic authorization of changed targets.
