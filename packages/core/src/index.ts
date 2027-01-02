import { readFileSync } from "node:fs";
import { Pool, type PoolClient } from "pg";
export function createPool(): Pool {
  const role = process.env.UCAP_ROLE;
  if (!role || !["worker", "api", "bootstrap"].includes(role))
    throw Error("Missing service identity");
  const password = readFileSync(`/run/${role}/password`, "utf8");
  if (!/^[a-f0-9]{64}$/.test(password)) throw Error("Invalid credentials");
  const pool = new Pool({
    host: "db",
    database: "ucap",
    user: `ucap_${role}`,
    password,
    max: role === "api" ? 8 : 3,
    connectionTimeoutMillis: 2500,
    statement_timeout: 5000,
    idle_in_transaction_session_timeout: 5000,
    application_name: `ucap-${role}`,
  });
  pool.on("error", () => log("database.disconnected"));
  return pool;
}
export async function transaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await c.query("ROLLBACK");
    } catch {
      // A connection with unknown transaction state must never return to the pool.
      discard = true;
    }
    throw err;
  } finally {
    c.release(discard);
  }
}
export function log(event: string, fields: Record<string, string | number> = {}) {
  console.log(JSON.stringify({ event, time: new Date().toISOString(), ...fields }));
}

export * from "./ci-event.js";
export * from "./guidance.js";
export * from "./jobs.js";
export * from "./profile.js";
