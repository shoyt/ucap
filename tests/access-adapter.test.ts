import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { administer } from "../apps/api/src/access.js";

const adapters = vi.hoisted(() => ({
  createVerifier: vi.fn(),
  matches: vi.fn(),
  fingerprint: vi.fn(),
  keyPath: vi.fn(),
}));
vi.mock("@ucap/identity", () => ({
  createVerifier: adapters.createVerifier,
  matches: adapters.matches,
}));
vi.mock("@ucap/evidence", () => ({
  MountedKeys: class {
    constructor(directory: string) {
      adapters.keyPath(directory);
    }
    fingerprint(version: number) {
      return adapters.fingerprint(version);
    }
  },
}));

const actor = {
  organizationId: "fixture-organization",
  userId: "fixture-user",
  sessionId: "fixture-session",
};
const { organizationId, userId, sessionId } = actor;
const correlation = "fixture-correlation";
const params = { "Idempotency-Key": "fixture-idempotency", id: "fixture-target" };
const assetParams = { ...params, assetId: "fixture-asset" };
const change = { id: params.id, version: 2, replayed: false };
const verifier = { name: "fixture.admin", salt: Buffer.alloc(16, 1), hash: Buffer.alloc(32, 2) };
const password = "synthetic fixture credential";
const accessSql = "SELECT apply_access_change($1,$2,$3,$4,$5,$6,$7,$8,$9) AS change";
const teamSql = "SELECT apply_team_change($1,$2,$3,$4,$5,$6) AS change";

beforeEach(() => {
  vi.resetAllMocks();
  adapters.createVerifier.mockResolvedValue(verifier);
  adapters.matches.mockResolvedValue(true);
  adapters.fingerprint.mockImplementation(async (n: number) => `fixture-key-${n}`);
});

function database() {
  const query = vi.fn();
  const pool = { query } as unknown as Pool;
  query.mockResolvedValueOnce({ rowCount: 1 });
  return {
    query,
    invoke(operation: string, body: unknown = {}, route: Record<string, string> = params) {
      return administer(pool, actor, operation, route, body, correlation);
    },
  };
}

async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}

async function rejected(pending: Promise<unknown>): Promise<unknown> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic denial");
  return result.reason;
}

async function problem(pending: Promise<unknown>, statusCode: number, code: string) {
  expect(await rejected(pending)).toMatchObject({ statusCode, code, message: code });
}

function bindings(operation: string, data: unknown, target: string | null = params.id) {
  return [sessionId, params["Idempotency-Key"], correlation, operation, target, data];
}

it("denies administration before touching resources and binds scoped reads", async () => {
  const denied = database();
  denied.query.mockReset().mockResolvedValueOnce({ rowCount: 0 });
  await problem(denied.invoke("adminAccess"), 403, "FORBIDDEN");
  expect(denied.query).toHaveBeenCalledTimes(1);
  expect(denied.query).toHaveBeenCalledWith("SELECT 1 WHERE access_operator($1)=$2", [
    sessionId,
    userId,
  ]);
  const snapshot = { roles: [], teams: [], accounts: [], actorId: userId };
  const allowed = database();
  allowed.query.mockResolvedValueOnce({ rowCount: 1, rows: [{ value: snapshot }] });
  expect(await successful(allowed.invoke("adminAccess"))).toEqual(snapshot);
  expect(allowed.query).toHaveBeenNthCalledWith(2, expect.any(String), [
    organizationId,
    userId,
    sessionId,
  ]);
  const overflow = database();
  overflow.query.mockResolvedValueOnce({ rowCount: 0 });
  await problem(overflow.invoke("adminAccess"), 409, "CONSOLE_LIMIT");
  const missing = database();
  missing.query.mockResolvedValueOnce({ rowCount: 0 });
  await problem(missing.invoke("adminGetCiBinding", {}, assetParams), 404, "NOT_FOUND");
  const found = database();
  const row = { serviceId: "fixture-service", publicKey: "fixture-public-key", version: 1 };
  found.query.mockResolvedValueOnce({ rowCount: 1, rows: [row] });
  expect(await successful(found.invoke("adminGetCiBinding", {}, assetParams))).toEqual(row);
  expect(found.query).toHaveBeenLastCalledWith(
    expect.stringContaining("WHERE organization_id=$1 AND asset_id=$2"),
    [organizationId, assetParams.assetId],
  );
});

it("binds exact team access and CI operations without password material", async () => {
  for (const operation of ["adminCreateTeam", "adminSetTeam", "adminSetRole"]) {
    const db = database();
    const data = { name: "fixture-team", version: 1 };
    db.query.mockResolvedValueOnce({ rows: [{ change }] });
    expect(await successful(db.invoke(operation, { ...data, password }))).toEqual(change);
    const args = bindings(operation, data);
    if (operation === "adminSetRole")
      expect(db.query).toHaveBeenLastCalledWith(accessSql, [...args, null, null, null]);
    else expect(db.query).toHaveBeenLastCalledWith(teamSql, args);
  }
  const next = database();
  next.query.mockResolvedValueOnce({ rows: [{ change }] });
  const noId = { "Idempotency-Key": params["Idempotency-Key"] };
  expect(await successful(next.invoke("adminCreateRole", null, noId))).toEqual(change);
  expect(next.query).toHaveBeenLastCalledWith(accessSql, [
    ...bindings("adminCreateRole", {}, null),
    null,
    null,
    null,
  ]);
  const ci = database();
  const data = { enabled: true, version: 1 };
  ci.query.mockResolvedValueOnce({ rows: [{ value: change }] });
  expect(
    await successful(ci.invoke("adminSetCiBinding", { ...data, password }, assetParams)),
  ).toEqual(change);
  expect(ci.query).toHaveBeenLastCalledWith("SELECT apply_ci_binding($1,$2,$3,$4,$5) AS value", [
    sessionId,
    params["Idempotency-Key"],
    correlation,
    assetParams.assetId,
    data,
  ]);
  expect(adapters.createVerifier).not.toHaveBeenCalled();
});

it("normalizes new local accounts and proves password possession on replay", async () => {
  const data = { username: "Fixture.Admin", password };
  const original = database();
  original.query.mockResolvedValueOnce({ rows: [{ change }] });
  expect(await successful(original.invoke("adminCreateUser", data))).toEqual(change);
  expect(adapters.createVerifier).toHaveBeenCalledTimes(1);
  expect(adapters.createVerifier).toHaveBeenCalledWith(data);
  expect(original.query).toHaveBeenLastCalledWith(accessSql, [
    ...bindings("adminCreateUser", { username: verifier.name }),
    verifier.salt,
    verifier.hash,
    null,
  ]);
  expect(adapters.matches).not.toHaveBeenCalled();
  const replay = { ...change, replayed: true };
  const saved = { password_hash: verifier.hash, password_salt: verifier.salt };
  for (const match of [true, false]) {
    adapters.matches.mockResolvedValueOnce(match);
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [{ change: replay }] }).mockResolvedValueOnce({
      rows: [saved],
    });
    const result = db.invoke("adminCreateUser", data);
    if (match) expect(await successful(result)).toEqual(replay);
    else await problem(result, 409, "IDEMPOTENCY_CONFLICT");
    expect(db.query).toHaveBeenLastCalledWith(
      expect.stringContaining("WHERE organization_id=$1 AND id=$2 AND provider='local'"),
      [organizationId, change.id],
    );
    expect(adapters.matches).toHaveBeenLastCalledWith(password, saved);
  }
  adapters.matches.mockClear();
  const invalid = database();
  invalid.query.mockResolvedValueOnce({ rows: [{ change: replay }] }).mockResolvedValueOnce({
    rows: [saved],
  });
  await problem(
    invalid.invoke("adminCreateUser", { ...data, password: 7 }),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
  expect(adapters.matches).not.toHaveBeenCalled();
});

it("bounds concurrent local hashing and releases the admission after failure", async () => {
  let finish: (value: typeof verifier) => void = () => {
    throw Error("Missing synthetic resolver");
  };
  const pending = new Promise<typeof verifier>((resolve) => {
    finish = resolve;
  });
  adapters.createVerifier.mockReturnValueOnce(pending);
  const db = database();
  db.query.mockResolvedValueOnce({ rows: [{ change }] });
  const first = db.invoke("adminCreateUser", { username: verifier.name, password });
  try {
    await Promise.resolve();
    expect(adapters.createVerifier).toHaveBeenCalledTimes(1);
    const second = database();
    second.query.mockResolvedValueOnce({ rows: [{ change }] });
    await problem(
      second.invoke("adminCreateUser", { username: verifier.name, password }),
      429,
      "RATE_LIMIT",
    );
    expect(second.query).toHaveBeenCalledTimes(1);
    expect(adapters.createVerifier).toHaveBeenCalledTimes(1);
  } finally {
    finish(verifier);
    await Promise.allSettled([first]);
  }
  expect(await successful(first)).toEqual(change);
  const error = new Error("synthetic KDF failure");
  adapters.createVerifier.mockRejectedValueOnce(error);
  const failure = database();
  expect(await rejected(failure.invoke("adminCreateUser"))).toBe(error);
  const fresh = database();
  fresh.query.mockResolvedValueOnce({ rows: [{ change }] });
  expect(await successful(fresh.invoke("adminCreateUser"))).toEqual(change);
});

it("returns a fresh service token once and binds only its native SHA-256 digest", async () => {
  const db = database();
  db.query.mockResolvedValueOnce({ rows: [{ change }] });
  const result = (await successful(db.invoke("adminRotate"))) as typeof change & {
    token: string;
  };
  expect(result).toMatchObject(change);
  expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(db.query).toHaveBeenLastCalledWith(accessSql, [
    ...bindings("adminRotate", {}),
    null,
    null,
    createHash("sha256").update(result.token).digest(),
  ]);
  const replay = database();
  const saved = { ...change, replayed: true };
  replay.query.mockResolvedValueOnce({ rows: [{ change: saved }] });
  expect(await successful(replay.invoke("adminRotate"))).toEqual(saved);
  const revoke = database();
  revoke.query.mockResolvedValueOnce({ rows: [{ change }] });
  expect(await successful(revoke.invoke("adminRevoke"))).toEqual(change);
  expect(revoke.query).toHaveBeenLastCalledWith(accessSql, [
    ...bindings("adminRevoke", {}),
    null,
    null,
    null,
  ]);
  const absent = database();
  absent.query.mockResolvedValueOnce({ rows: [] });
  await problem(absent.invoke("adminRotate"), 503, "UNAVAILABLE");
});

it("rejects missing and recycled rotation keys while allowing cancellation", async () => {
  const status = { activeVersion: 2 };
  const state = database();
  state.query.mockResolvedValueOnce({ rows: [{ value: status }] });
  expect(await successful(state.invoke("adminKeyStatus"))).toEqual(status);
  expect(state.query).toHaveBeenLastCalledWith("SELECT rotation_status($1) AS value", [sessionId]);
  const requestSql = "SELECT request_rotation($1,$2,$3,$4,$5) AS value";
  for (const [action, target, fingerprint, reads] of [
    ["cancel", 3, null, []],
    ["resume", 3, "fixture-key-3", [[3]]],
    ["start", 3, "fixture-key-3", [[3], [1], [2]]],
    ["start", 4, "fixture-key-4", [[4]]],
  ] as const) {
    adapters.fingerprint.mockClear();
    const db = database();
    const data = { action, target, version: 1 };
    db.query
      .mockResolvedValueOnce({ rows: [{ value: status }] })
      .mockResolvedValueOnce({ rows: [{ value: change }] });
    expect(await successful(db.invoke("adminKeyRotation", data))).toEqual(change);
    expect(adapters.fingerprint.mock.calls).toEqual(reads);
    expect(db.query).toHaveBeenLastCalledWith(requestSql, [
      sessionId,
      params["Idempotency-Key"],
      correlation,
      data,
      fingerprint,
    ]);
  }
  expect(adapters.keyPath.mock.calls).toEqual([["/run/keys"], ["/run/keys"], ["/run/keys"]]);
  for (const mode of ["reused-first", "reused-last", "missing"]) {
    adapters.fingerprint.mockImplementation(async (n: number) => {
      if (mode === "missing" && n === 3) throw Error("fixture key absent");
      if (n === 3) return mode === "reused-first" ? "fixture-key-1" : "fixture-key-2";
      return `fixture-key-${n}`;
    });
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [{ value: status }] });
    await problem(
      db.invoke("adminKeyRotation", { action: "start", target: 3 }),
      409,
      "KEY_UNAVAILABLE",
    );
    expect(db.query).toHaveBeenCalledTimes(2);
  }
});

it("maps bounded database errors and preserves unexpected errors", async () => {
  const cases = [
    ["42501", "fixture", 403, "FORBIDDEN"],
    ["P0002", "fixture", 404, "NOT_FOUND"],
    ["23505", "fixture", 409, "DUPLICATE"],
    ...[
      "CONSOLE_LIMIT",
      "IDEMPOTENCY_CONFLICT",
      "VERSION_CONFLICT",
      "VERSION_OR_STATE_CONFLICT",
      "KEY_UNAVAILABLE",
      "ACCOUNT_DISABLED",
      "SCOPE_REQUIRED",
    ].map((code) => ["P0001", code, 409, code] as const),
  ] as const;
  for (const [sqlCode, message, status, code] of cases) {
    const db = database();
    db.query.mockRejectedValueOnce(Object.assign(new Error(message), { code: sqlCode }));
    await problem(db.invoke("adminSetRole"), status, code);
  }
  for (const error of [
    Object.assign(new Error("unknown code"), { code: "P0001" }),
    Object.assign(new Error("VERSION_CONFLICT"), { code: "foreign" }),
    new Error("synthetic failure"),
    { code: "42501" },
  ]) {
    const db = database();
    db.query.mockRejectedValueOnce(error);
    expect(await rejected(db.invoke("adminSetRole"))).toBe(error);
  }
});
