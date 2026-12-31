import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { createPool, log, recover } from "@ucap/core";
import { advanceRotation } from "./rotation.js";

const pool = createPool();
const id = randomUUID();
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    stopping = true;
  });
log("worker.start", { id });
while (!stopping) {
  try {
    await recover(pool);
    await pool.query(
      "INSERT INTO worker_status VALUES($1,now()) ON CONFLICT(id) DO UPDATE SET seen_at=excluded.seen_at",
      [id],
    );
    await pool.query("DELETE FROM worker_status WHERE seen_at<now()-interval '1 hour'");
    await advanceRotation(pool);
  } catch {
    log("worker.unavailable", { id });
  }
  await wait(2000);
}
await pool.query("DELETE FROM worker_status WHERE id=$1", [id]).catch(() => {});
await pool.end();
