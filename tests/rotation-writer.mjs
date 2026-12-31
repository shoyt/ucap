// Run from stdin inside the disposable worker image with its normal database grants.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { createPool, transaction } from "@ucap/core";
import { EvidenceStore, EvidenceUnavailable, MountedKeys } from "@ucap/evidence";
import { advanceRotation } from "./apps/worker/dist/rotation.js";

const [, , organizationId, assetId, actorId, assessmentId, snapshotDigest] = process.argv;
const scope = { organizationId, assetId, actorId, correlationId: randomUUID() };
const pool = createPool();
const store = new EvidenceStore(pool, {
  keys: new MountedKeys("/run/keys"),
  directory: "/evidence",
});
const bytes = Buffer.from("synthetic rotation observation");
const prepare = () =>
  store.prepare({ ...scope, assessmentId, purpose: `test.${randomUUID()}`, snapshotDigest }, bytes);
const publish = (record) => transaction(pool, (db) => store.commit(db, record));
try {
  const ids = [];
  for (let n = 0; n < 10; n++) ids.push(await publish(await prepare()));
  const stale = await prepare();
  await advanceRotation(pool);
  await assert.rejects(publish(stale), EvidenceUnavailable);
  const current = await prepare();

  // Hold the first old row until the batch is demonstrably blocked on our transaction.
  const blocker = await pool.connect();
  let batch;
  try {
    await blocker.query("BEGIN");
    await blocker.query(
      "SELECT id FROM evidence_objects WHERE state='verified' ORDER BY id LIMIT 1 FOR UPDATE",
    );
    batch = advanceRotation(pool);
    const deadline = Date.now() + 3000;
    while (true) {
      await blocker.query("SELECT pg_stat_clear_snapshot()");
      const waiting = await blocker.query(`SELECT 1 FROM pg_stat_activity
        WHERE usename=current_user AND pid<>pg_backend_pid()
        AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`);
      if (waiting.rowCount) break;
      assert(Date.now() < deadline, "Rewrap never reached the locked row");
      await wait(20);
    }
    ids.push(await publish(current));
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    await batch;
  }
  const { rows } = await pool.query(
    "SELECT key_version,count(*)::int AS total FROM evidence_objects WHERE state='verified' GROUP BY key_version ORDER BY key_version",
  );
  assert.deepEqual(rows, [
    { key_version: 1, total: 2 },
    { key_version: 2, total: 9 },
  ]);
  for (const id of ids) assert.deepEqual(await store.read(scope, id), bytes);
  console.log(
    "PASS stale write rejected, current write committed during blocked rewrap, all eleven mixed-version reads verified",
  );
} finally {
  await pool.end();
}
