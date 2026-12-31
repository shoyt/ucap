import type { Pool, PoolClient } from "pg";

export type Claim = { jobId: string; fence: string };

export async function enqueue(
  client: PoolClient,
  id: string,
  organizationId: string,
): Promise<void> {
  try {
    const result = await client.query(
      "INSERT INTO jobs(id,organization_id) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING",
      [id, organizationId],
    );
    if (!result.rowCount) {
      const existing = await client.query("SELECT 1 FROM jobs WHERE id=$1 AND organization_id=$2", [
        id,
        organizationId,
      ]);
      if (!existing.rowCount) throw new Error("JOB_CONFLICT");
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "UQ001")
      throw new Error("QUEUE_FULL");
    throw error;
  }
}

export async function cancel(
  client: PoolClient,
  id: string,
  expectedVersion: number,
): Promise<boolean> {
  const { rows } = await client.query<{ changed: boolean }>("SELECT cancel_job($1,$2) AS changed", [
    id,
    expectedVersion,
  ]);
  return rows[0]?.changed === true;
}

export async function claim(pool: Pool): Promise<Claim | null> {
  const { rows } = await pool.query<Claim>(
    'SELECT job_id AS "jobId", token AS fence FROM claim_job()',
  );
  return rows[0] ?? null;
}

export async function renew(pool: Pool, jobId: string, fence: string): Promise<boolean> {
  const { rows } = await pool.query<{ changed: boolean }>("SELECT renew_job($1,$2) AS changed", [
    jobId,
    fence,
  ]);
  return rows[0]?.changed === true;
}

// Invoke inside the transaction that persists the result. Throwing rolls
// everything back when a newer attempt or cancellation won the race.
export async function complete(client: PoolClient, jobId: string, fence: string): Promise<void> {
  const { rows } = await client.query<{ changed: boolean }>(
    "SELECT finish_job($1,$2,NULL) AS changed",
    [jobId, fence],
  );
  if (!rows[0]?.changed) throw new Error("LEASE_LOST");
}

export async function fail(pool: Pool, jobId: string, fence: string, code: string): Promise<void> {
  // Never pass arbitrary exception text to database logs or event history.
  const allowed = [
    "INTERRUPTED",
    "STORAGE_ERROR",
    "INVALID_RESULT",
    "SCOPE_REVOKED",
    "SANDBOX_FAILED",
  ];
  await pool.query("SELECT finish_job($1,$2,$3)", [
    jobId,
    fence,
    allowed.includes(code) ? code : "INVALID_RESULT",
  ]);
}

export async function recover(pool: Pool): Promise<void> {
  await pool.query("SELECT recover_jobs()");
}
