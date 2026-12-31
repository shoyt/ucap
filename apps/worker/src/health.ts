import { createPool } from "@ucap/core";

const pool = createPool();
try {
  const r = await pool.query(
    "SELECT 1 FROM worker_status WHERE seen_at>now()-interval '12 seconds' LIMIT 1",
  );
  if (!r.rowCount) process.exitCode = 1;
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
