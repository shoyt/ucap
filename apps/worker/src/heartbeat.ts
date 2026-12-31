import { renew } from "@ucap/core";
import { pool, readAttempt, target } from "./dispatch.js";

try {
  const job = await readAttempt();
  await target(job);
  console.log(JSON.stringify({ active: await renew(pool, job.jobId, job.fence) }));
} catch {
  console.log('{"active":false}');
} finally {
  await pool.end();
}
