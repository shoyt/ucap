// Actual API + PostgreSQL race test, used only by the disposable access suite.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createPool } from "@ucap/core";
import { Authenticator } from "@ucap/identity";

let stage = "input";
const pool = createPool();
try {
  assert.equal(process.env.UCAP_ROLE, "api");
  const administrator = await new Response(process.stdin).text();
  assert.match(administrator, /^[a-zA-Z0-9_-]{43}$/);
  const auth = new Authenticator(pool);
  const operator = await auth.authenticate(`Bearer ${administrator}`);
  const username = "race-reader";
  const password = randomBytes(24).toString("hex");
  const key = createHash("sha256").update(username).digest();
  const denied = { statusCode: 401, code: "UNAUTHORIZED" };
  const isDenied = (error) =>
    error?.statusCode === denied.statusCode && error?.code === denied.code;
  async function mutate(method, path, data) {
    const response = await fetch(`http://127.0.0.1:3000/v1/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${administrator}`,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    assert.equal(response.status, 200);
    return response.json();
  }

  stage = "create";
  const created = await mutate("POST", "admin/users", { username, password, grants: [] });
  assert.equal(created.version, 1);
  assert.match(created.id, /^[a-f0-9-]{36}$/);

  async function counts() {
    const {
      rows: [row],
    } = await pool.query(
      `SELECT count(*)::int AS sessions,
        (count(*) FILTER (WHERE revoked_at IS NULL))::int AS active
       FROM sessions WHERE user_id=$1 AND organization_id=$2`,
      [created.id, operator.organizationId],
    );
    const {
      rows: [window],
    } = await pool.query(
      "SELECT attempts,total_attempts FROM login_windows WHERE account_key=$1",
      [key],
    );
    return { ...row, failures: window?.attempts, admissions: window?.total_attempts };
  }

  stage = "initial-login";
  const initial = await auth.login(username, password);
  const initialPrincipal = await auth.authenticate(`Bearer ${initial.token}`);
  assert.equal(initialPrincipal.userId, created.id);
  assert.deepEqual(await counts(), { sessions: 1, active: 1, failures: 0, admissions: 1 });

  stage = "disable-between-read-and-issue";
  let intercepted = 0;
  const interposed = {
    async query(sql, bindings) {
      const result = await pool.query(sql, bindings);
      if (sql.includes("FROM users WHERE username = $1 AND provider='local'")) {
        assert.deepEqual(bindings, [username]);
        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].id, created.id);
        assert.equal(result.rows[0].disabled, false);
        // This is a real committed administrative mutation, not a fake row.
        const disabled = await mutate("PUT", `admin/users/${created.id}`, {
          disabled: true,
          grants: [],
          version: 1,
        });
        assert.equal(disabled.version, 2);
        intercepted++;
      }
      return result;
    },
    connect: () => pool.connect(),
  };
  await assert.rejects(new Authenticator(interposed).login(username, password), isDenied);
  assert.equal(intercepted, 1);
  const afterRace = await counts();
  assert.deepEqual(afterRace, { sessions: 1, active: 0, failures: 1, admissions: 2 });
  await assert.rejects(auth.authenticate(`Bearer ${initial.token}`), isDenied);

  stage = "disabled";
  await assert.rejects(auth.login(username, password), isDenied);
  const whileDisabled = await counts();
  assert.deepEqual(whileDisabled, { sessions: 1, active: 0, failures: 2, admissions: 3 });

  stage = "reenable";
  const enabled = await mutate("PUT", `admin/users/${created.id}`, {
    disabled: false,
    grants: [],
    version: 2,
  });
  assert.equal(enabled.version, 3);
  await assert.rejects(auth.authenticate(`Bearer ${initial.token}`), isDenied);
  const fresh = await auth.login(username, password);
  const principal = await auth.authenticate(`Bearer ${fresh.token}`);
  assert.equal(principal.userId, created.id);
  assert.notEqual(principal.sessionId, initialPrincipal.sessionId);
  const afterReenable = await counts();
  assert.deepEqual(afterReenable, { sessions: 2, active: 1, failures: 2, admissions: 4 });
  // Assert a denial using real database grants, then revoke the fresh session.
  await assert.rejects(
    auth.require(principal, "asset.read"),
    (error) => error?.statusCode === 403 && error?.code === "FORBIDDEN",
  );
  await auth.revoke(principal);
  await assert.rejects(auth.authenticate(`Bearer ${fresh.token}`), isDenied);
  const afterRevoke = await counts();
  assert.deepEqual(afterRevoke, { sessions: 2, active: 0, failures: 2, admissions: 4 });

  console.log(
    JSON.stringify({
      scope: "disposable-authentication-race",
      qualifies: false,
      intercepted,
      afterRace,
      whileDisabled,
      afterReenable,
      afterRevoke,
      initialSessionRevoked: true,
      oldSessionNotRestored: true,
      noGrantDenied: true,
      freshSessionRevoked: true,
    }),
  );
} catch {
  // Assertion details could contain credentials or account data. Report only fixed stage.
  console.error(`Disposable authentication race refused at ${stage}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
