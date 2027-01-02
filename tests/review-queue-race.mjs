// Direct compiled API boundary against the disposable system PostgreSQL only.
// Hold previously authenticated principals across a committed session revocation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPool } from "@ucap/core";
import { Authenticator } from "@ucap/identity";
import { Resources } from "./apps/api/dist/resources.js";

const pool = createPool();
let stage = "input";
try {
  assert.equal(process.env.UCAP_ROLE, "api");
  const input = await new Response(process.stdin).json();
  assert.deepEqual(Object.keys(input).sort(), ["password", "username"]);
  assert.equal(input.username, "reviewer");
  assert.equal(typeof input.password, "string");
  const auth = new Authenticator(pool);
  const resources = new Resources(pool, auth);
  stage = "fresh-sessions";
  const first = await auth.login(input.username, input.password);
  const sibling = await auth.login(input.username, input.password);
  const principal = await auth.authenticate(`Bearer ${first.token}`);
  const independent = await auth.authenticate(`Bearer ${sibling.token}`);
  assert.equal(principal.userId, independent.userId);
  assert.equal(principal.organizationId, independent.organizationId);
  assert.notEqual(principal.sessionId, independent.sessionId);
  const queue = (actor) => resources.handle("reviewQueue", actor, {}, null, randomUUID());
  stage = "positive-control";
  const before = await queue(principal);
  assert.equal(before.length, 2);
  assert.equal(new Set(before.map((row) => row.assessmentId)).size, 2);
  assert.ok(before.every((row) => row.canApprove && !row.requestedByMe));
  assert.deepEqual(await queue(independent), before);
  stage = "revocation";
  await auth.revoke(principal);
  await assert.rejects(
    auth.authenticate(`Bearer ${first.token}`),
    (error) => error?.statusCode === 401 && error?.code === "UNAUTHORIZED",
  );
  // Deliberately reuse the pre-revocation principal, without HTTP authentication.
  const after = await queue(principal);
  assert.deepEqual(after, []);
  const surviving = await queue(independent);
  assert.deepEqual(surviving, before);
  await auth.revoke(independent);
  console.log(
    JSON.stringify({
      scope: "disposable-review-queue-session-fence",
      qualifies: false,
      before: before.length,
      after: after.length,
      sibling: surviving.length,
      revokedAuthenticationDenied: true,
      stalePrincipalDenied: true,
    }),
  );
} catch {
  // Never print credentials, user identifiers, rows or exception text.
  console.error(`Disposable review queue race refused at ${stage}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
