// Run only in the already-disposable access test worker container.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transaction } from "@ucap/core";
import { completionTarget, pool, target } from "./apps/worker/dist/dispatch.js";

const [mode, organizationId] = process.argv.slice(1);
const job = JSON.parse(readFileSync(0, "utf8"));
const tryLock = async () =>
  (
    await pool.query(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1::text,812)) AS acquired",
      [organizationId],
    )
  ).rows[0].acquired;
try {
  assert.ok(["active", "revoked"].includes(mode));
  if (mode === "active") {
    assert.equal((await target(job)).organizationId, organizationId);
    await transaction(pool, async (client) => {
      assert.equal(
        (await completionTarget(job, organizationId, client)).organizationId,
        organizationId,
      );
      // The transaction has checked scope; a separate PostgreSQL connection
      // must be unable to obtain the grant-mutation lock until commit.
      assert.equal(await tryLock(), false);
    });
  } else {
    await assert.rejects(
      transaction(pool, (client) => completionTarget(job, organizationId, client)),
      { message: "SCOPE_REVOKED" },
    );
  }
  assert.equal(await tryLock(), true);
  console.log(
    JSON.stringify({
      scope: "disposable-worker-completion-fence",
      qualifies: false,
      mode,
      ...(mode === "active" ? { exclusiveUntilCommit: true } : { committedRevocationDenied: true }),
      released: true,
    }),
  );
} finally {
  await pool.end();
}
