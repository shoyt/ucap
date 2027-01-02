import { createPool, profileFor, snapshot } from "@ucap/core";
import type { PoolClient } from "pg";
export const pool = createPool();
export type Attempt = { jobId: string; fence: string };
type Target = {
  organizationId: string;
  assetId: string;
  actorId: string;
  correlationId: string;
  fixture: string;
  profile: string;
  snapshotDigest: string;
};
export async function target(job: Attempt, db: Pick<typeof pool, "query"> = pool) {
  const result = await db.query<Target>(
    `SELECT a.organization_id AS "organizationId",a.asset_id AS "assetId", a.requested_by AS "actorId",
 a.correlation_id AS "correlationId", s.fixture,a.profile,a.snapshot_digest AS "snapshotDigest"
 FROM assessments a JOIN assets s ON s.id=a.asset_id AND s.organization_id=a.organization_id
 JOIN jobs j ON j.id=a.id AND j.organization_id=a.organization_id
 JOIN users u ON u.id=a.requested_by AND u.organization_id=a.organization_id
 WHERE a.id=$1 AND j.fence=$2 AND j.status='running' AND j.lease_until>clock_timestamp() AND NOT u.disabled
 AND EXISTS (SELECT FROM effective_grants g JOIN role_permissions p ON g.role_id=p.role_id WHERE g.user_id=u.id
 AND (u.directory_role IS NULL OR u.directory_role=g.role_id)
 AND g.organization_id=a.organization_id AND (g.asset_id IS NULL OR g.asset_id=s.id) AND p.permission='assessment.start')`,
    [job.jobId, job.fence],
  );
  const scope = result.rows[0];
  if (
    result.rows.length !== 1 ||
    !scope ||
    scope.profile !== profileFor(scope.fixture) ||
    !scope.snapshotDigest ||
    snapshot(scope.fixture) !== scope.snapshotDigest
  )
    throw Error("SCOPE_REVOKED");
  return scope;
}
// The caller is inside the short report publication transaction. Use the same
// organization lock as access and team changes, then recheck live scope in a
// separate statement so READ COMMITTED observes a revocation that won the lock.
export async function completionTarget(job: Attempt, organizationId: string, db: PoolClient) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text,812))", [organizationId]);
  const scope = await target(job, db);
  if (scope.organizationId !== organizationId) throw Error("SCOPE_REVOKED");
  return scope;
}
export async function readAttempt(
  input: AsyncIterable<Buffer> = process.stdin,
): Promise<Attempt & { imageId?: unknown; result?: unknown; error?: unknown }> {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    if (!Buffer.isBuffer(chunk)) throw Error("INVALID_RESULT");
    size += chunk.length;
    if (size > 70000) throw Error("INVALID_RESULT");
    buffers.push(chunk);
  }
  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(buffers)));
  } catch {
    throw Error("INVALID_RESULT");
  }
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
  if (
    !message ||
    typeof message !== "object" ||
    Array.isArray(message) ||
    Object.keys(message).some(
      (key) => !["jobId", "fence", "imageId", "result", "error"].includes(key),
    )
  )
    throw Error("INVALID_ATTEMPT");
  const attempt = message as Record<string, unknown>;
  if (
    typeof attempt.jobId !== "string" ||
    typeof attempt.fence !== "string" ||
    !uuid.test(attempt.jobId) ||
    !uuid.test(attempt.fence)
  )
    throw Error("INVALID_ATTEMPT");
  return { ...attempt, jobId: attempt.jobId, fence: attempt.fence };
}
