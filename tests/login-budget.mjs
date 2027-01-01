// Executed only inside the API container of the disposable system suite.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createPool, transaction } from "@ucap/core";
import { creditLogin, reserveLogin } from "./packages/identity/dist/login-budget.js";

const pool = createPool();
const key = randomBytes(32);
async function counts() {
  const { rows } = await pool.query(
    "SELECT attempts,total_attempts FROM login_windows WHERE account_key=$1",
    [key],
  );
  return rows[0];
}
try {
  const admissions = (
    await Promise.all(Array.from({ length: 8 }, () => reserveLogin(pool, key)))
  ).filter(Boolean);
  assert.equal(admissions.length, 5);
  assert.deepEqual(await counts(), { attempts: 5, total_attempts: 5 });
  await transaction(pool, (client) => creditLogin(client, admissions[0]));
  assert.deepEqual(await counts(), { attempts: 4, total_attempts: 5 });
  const prior = await reserveLogin(pool, key);
  assert.ok(prior);
  assert.equal(await reserveLogin(pool, key), undefined);
  await assert.rejects(
    transaction(pool, async (client) => {
      await creditLogin(client, prior);
      throw Error("synthetic rollback");
    }),
  );
  assert.deepEqual(await counts(), { attempts: 5, total_attempts: 6 });
  // Only the disposable test advances the clock; production uses DB timestamps.
  await pool.query(
    "UPDATE login_windows SET starts_at=now()-interval '2 minutes' WHERE account_key=$1",
    [key],
  );
  const current = await reserveLogin(pool, key);
  assert.ok(current);
  assert.notEqual(current.windowStart, prior.windowStart);
  await transaction(pool, (client) => creditLogin(client, prior));
  assert.deepEqual(await counts(), { attempts: 1, total_attempts: 1 });
  await transaction(pool, (client) => creditLogin(client, current));
  for (let i = 1; i < 30; i++) {
    const reservation = await reserveLogin(pool, key);
    assert.ok(reservation);
    await transaction(pool, (client) => creditLogin(client, reservation));
  }
  assert.deepEqual(await counts(), { attempts: 0, total_attempts: 30 });
  assert.equal(await reserveLogin(pool, key), undefined);
  console.log(
    "PASS concurrent admission, transactional credit rollback, stale window and total cap",
  );
} finally {
  try {
    await pool.query("DELETE FROM login_windows WHERE account_key=$1", [key]);
  } finally {
    await pool.end();
  }
}
