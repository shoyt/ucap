import { claim, fail } from "@ucap/core";
import { pool, target } from "./dispatch.js";

try {
  const job = await claim(pool);
  if (!job) console.log("null");
  else {
    try {
      const { fixture, snapshotDigest } = await target(job);
      console.log(JSON.stringify({ jobId: job.jobId, fence: job.fence, fixture, snapshotDigest }));
    } catch (err) {
      await fail(
        pool,
        job.jobId,
        job.fence,
        err instanceof Error && err.message === "SCOPE_REVOKED" ? "SCOPE_REVOKED" : "INTERRUPTED",
      );
      process.exitCode = 1;
    }
  }
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
