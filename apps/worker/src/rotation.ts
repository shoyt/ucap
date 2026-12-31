import { type createPool, transaction } from "@ucap/core";
import { EvidenceStore, MountedKeys } from "@ucap/evidence";
import type { PoolClient } from "pg";

type Job = {
  id: string;
  target: number;
  version: number;
  state: "queued" | "running";
  fingerprint: string;
  actorId: string;
  correlationId: string;
};
class Superseded extends Error {}

async function transition(db: PoolClient, job: Job, state: "running" | "completed" | "failed") {
  const result = await db.query(
    `UPDATE rotations SET state=$4,version=version+1,updated_at=clock_timestamp(),
      activated=activated OR $4='running'
      WHERE id=$1 AND version=$2 AND state=$3`,
    [job.id, job.version, job.state, state],
  );
  if (!result.rowCount) throw new Superseded();
  await db.query(
    "INSERT INTO rotation_events(rotation_id,version,actor,correlation_id,state) VALUES($1,$2,$3,$4,$5)",
    [job.id, job.version + 1, job.actorId, job.correlationId, state],
  );
}

export async function advanceRotation(pool: ReturnType<typeof createPool>) {
  const {
    rows: [job],
  } = await pool.query<Job>(
    `SELECT id,target,version,state,fingerprint,actor AS "actorId",correlation_id AS "correlationId"
    FROM rotations WHERE state IN ('queued','running') LIMIT 1`,
  );
  if (!job) return;
  const keys = new MountedKeys("/run/keys");
  const store = new EvidenceStore(pool, { keys, directory: "/evidence" });
  try {
    if ((await keys.fingerprint(job.target)) !== job.fingerprint) throw Error("Key mount mismatch");
    const actor = { actorId: job.actorId, correlationId: job.correlationId };
    if (job.state === "queued") {
      // Job advancement and key activation share the same commit.
      await store.activate(actor, job.target, (db) => transition(db, job, "running"));
      return;
    }
    // Fence every envelope write, including after a cancel/resume race.
    await store.rewrapBatch(actor, 8, async (db) => {
      const current = await db.query(
        `SELECT 1 FROM rotations WHERE id=$1 AND version=$2 AND state='running'
        AND target=(SELECT version FROM evidence_key_versions WHERE active) FOR SHARE`,
        [job.id, job.version],
      );
      if (!current.rowCount) throw new Superseded();
    });
    await transaction(pool, async (db) => {
      const remaining = await db.query(
        "SELECT 1 FROM evidence_objects WHERE state='verified' AND key_version<>$1 LIMIT 1",
        [job.target],
      );
      if (!remaining.rowCount) await transition(db, job, "completed");
    });
  } catch (error) {
    if (error instanceof Superseded) return;
    // No unbounded retries on missing keys, integrity failures or exhausted nonce budgets.
    await transaction(pool, (db) => transition(db, job, "failed")).catch((e) => {
      if (!(e instanceof Superseded)) throw e;
    });
  }
}
