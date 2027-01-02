import {
  complete,
  evaluate,
  fail,
  rules,
  sourceFor,
  transaction,
  validateResult,
} from "@ucap/core";
import { EvidenceStore, MountedKeys } from "@ucap/evidence";
import { completionTarget, pool, readAttempt, target } from "./dispatch.js";

const store = new EvidenceStore(pool, {
  directory: "/evidence",
  keys: new MountedKeys("/run/keys"),
});
async function finish() {
  const job = await readAttempt();
  const { jobId, fence, result } = job;
  try {
    // A denied heartbeat also causes the launcher to send a sandbox error.
    const scope = await target(job);
    if (job.error !== undefined) throw Error("SANDBOX_FAILED");
    const { profile } = scope;
    validateResult(result, profile);
    if (typeof job.imageId !== "string" || !/^sha256:[0-9a-f]{64}$/.test(job.imageId))
      throw Error("INVALID_RESULT");
    const policy = await rules(pool, profile);
    const { findings } = evaluate(policy, result, false, profile);
    const source = sourceFor(scope.fixture);
    const manifest = {
      imageId: job.imageId,
      profile,
      fixture: scope.fixture,
      snapshotDigest: scope.snapshotDigest,
      ...(source ? { source } : {}),
      evaluator: "ucap-static@1.1.0",
      runtime: "node@26.15.1",
      method: "independent-static",
      classification: scope.fixture === "ucap" ? "internal-configuration" : "synthetic",
      scope: "approved-fixtures",
      constraints: {
        network: "none",
        cpu: 0.5,
        memoryMiB: 256,
        processes: 64,
        deadlineSeconds: 120,
      },
      observedAt: new Date().toISOString(),
      collectionAuthorization: scope.actorId,
      assessmentId: jobId,
      assetId: scope.assetId,
      retention: "synthetic-local",
      limitations: "Declarations only. No runtime or full-framework conclusion.",
    };
    const bytes = Buffer.from(JSON.stringify({ manifest, result }));
    const prepared = await store
      .prepare({ ...scope, assessmentId: jobId, purpose: "static.v1" }, bytes)
      .finally(() => bytes.fill(0));
    await target(job);
    await transaction(pool, async (client) => {
      await completionTarget(job, scope.organizationId, client);
      const id = await store.commit(client, prepared);
      await client.query(
        "INSERT INTO reports(assessment_id,evidence_id,manifest,outcomes) VALUES($1,$2,$3,$4)",
        [jobId, id, manifest, JSON.stringify(findings)],
      );
      await complete(client, jobId, fence);
    });
  } catch (err) {
    const safe = ["SCOPE_REVOKED", "INVALID_RESULT", "SANDBOX_FAILED"];
    const code = err instanceof Error && safe.includes(err.message) ? err.message : "STORAGE_ERROR";
    await fail(pool, jobId, fence, code);
    console.error(JSON.stringify({ jobId, code }));
    process.exitCode = 1;
  }
}
try {
  await finish();
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
