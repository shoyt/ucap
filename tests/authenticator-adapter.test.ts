import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { Authenticator } from "../packages/identity/src/index.js";

const adapters = vi.hoisted(() => ({
  matches: vi.fn(),
  transaction: vi.fn(),
  reserve: vi.fn(),
  credit: vi.fn(),
  directory: vi.fn(),
}));
vi.mock("@ucap/core", () => ({ transaction: adapters.transaction }));
vi.mock("../packages/identity/src/credentials.js", async (original) => ({
  ...(await original<typeof import("../packages/identity/src/credentials.js")>()),
  matches: adapters.matches,
}));
vi.mock("../packages/identity/src/login-budget.js", () => ({
  reserveLogin: adapters.reserve,
  creditLogin: adapters.credit,
}));
vi.mock("../packages/identity/src/directory.js", () => ({ directoryLogin: adapters.directory }));

const principal = {
  organizationId: "fixture-org",
  userId: "fixture-user",
  sessionId: "fixture-session",
};
const { organizationId, userId, sessionId } = principal;
const account = {
  id: userId,
  organization_id: organizationId,
  disabled: false,
  password_hash: Buffer.alloc(32, 1),
  password_salt: Buffer.alloc(16, 2),
  password_profile: "argon2id-v1",
};
const password = "synthetic credential";
const username = "Fixture.Admin";
const canonical = username.toLowerCase();
const windowStart = "2027-01-01 00:00:00.123456+00";
const reservation = { key: Buffer.alloc(32, 3), windowStart };
const expiry = new Date("2027-01-01T00:15:00Z");
const url = "ldaps://directory:1636";
const digest = (value: string) => createHash("sha256").update(value).digest();

beforeEach(() => {
  vi.resetAllMocks();
  adapters.matches.mockResolvedValue(true);
  adapters.reserve.mockResolvedValue(reservation);
  adapters.credit.mockResolvedValue(undefined);
  adapters.directory.mockResolvedValue(expiry.toISOString());
});

function database(directory?: string) {
  const query = vi.fn();
  const transactionQuery = vi.fn();
  const pool = { query } as unknown as Pool;
  const client = { query: transactionQuery } as unknown as PoolClient;
  adapters.transaction.mockImplementation(
    async (db: Pool, fn: (c: PoolClient) => Promise<unknown>) => {
      expect(db).toBe(pool);
      return fn(client);
    },
  );
  return { query, transactionQuery, pool, client, auth: new Authenticator(pool, directory) };
}

async function successful<T>(pending: Promise<T>): Promise<T> {
  const [outcome] = await Promise.allSettled([pending]);
  expect(outcome.status).toBe("fulfilled");
  if (outcome.status !== "fulfilled") throw Error("Expected synthetic success");
  return outcome.value;
}

async function rejected(pending: Promise<unknown>): Promise<unknown> {
  const [outcome] = await Promise.allSettled([pending]);
  expect(outcome.status).toBe("rejected");
  if (outcome.status !== "rejected") throw Error("Expected synthetic denial");
  return outcome.reason;
}

async function problem(pending: Promise<unknown>, statusCode: number, code: string) {
  expect(await rejected(pending)).toMatchObject({ statusCode, code, message: code });
}

it("rejects unknown providers and unbounded credentials before reserving work", async () => {
  const db = database(url);
  for (const [name, secret, provider] of [
    [username, password, "LOCAL"],
    [username, password, ""],
    [username, password, "other"],
    ["a*)(uid=*)", password, "ldap"],
    [username, "", "local"],
    [username, "", "ldap"],
    [username, "a".repeat(129), "local"],
    [username, "\ud800", "local"],
    [username, "a\0b", "ldap"],
  ]) {
    await problem(db.auth.login(name, secret, provider), 400, "INVALID_REQUEST");
  }
  const local = database();
  await problem(local.auth.login(username, password, "ldap"), 400, "INVALID_REQUEST");
  expect(adapters.reserve).not.toHaveBeenCalled();
  expect(adapters.matches).not.toHaveBeenCalled();
  expect(adapters.directory).not.toHaveBeenCalled();
  expect(db.query).not.toHaveBeenCalled();
  expect(local.query).not.toHaveBeenCalled();
});

it("reserves exact provider buckets and rejects exhausted admission", async () => {
  adapters.reserve.mockResolvedValue(undefined);
  const db = database(url);
  for (const provider of ["local", "ldap"]) {
    await problem(db.auth.login(username, password, provider), 429, "RATE_LIMIT");
    expect(adapters.reserve).toHaveBeenLastCalledWith(
      db.pool,
      digest(provider === "local" ? canonical : `ldap:${canonical}`),
    );
  }
  expect(adapters.reserve).toHaveBeenCalledTimes(2);
  expect(db.query).not.toHaveBeenCalled();
  expect(adapters.directory).not.toHaveBeenCalled();
  expect(adapters.matches).not.toHaveBeenCalled();
});

it("denies wrong absent and disabled local accounts and writes only scoped denial", async () => {
  for (const [rows, equal, bindings] of [
    [[account], false, [organizationId, userId]],
    [[], true, [null, null]],
    [[{ ...account, disabled: true }], true, [organizationId, userId]],
  ] as const) {
    adapters.matches.mockResolvedValueOnce(equal);
    const db = database();
    db.query.mockResolvedValueOnce({ rows }).mockResolvedValueOnce({});
    await problem(db.auth.login(username, password), 401, "UNAUTHORIZED");
    expect(db.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("FROM users WHERE username = $1 AND provider='local'"),
      [canonical],
    );
    expect(adapters.matches).toHaveBeenLastCalledWith(password, rows[0]);
    expect(db.query).toHaveBeenLastCalledWith(
      "INSERT INTO identity_events(organization_id,user_id,event) VALUES ($1,$2,'login.denied')",
      bindings,
    );
  }
  expect(adapters.transaction).not.toHaveBeenCalled();
  expect(adapters.credit).not.toHaveBeenCalled();
});

it("issues a native token after verifier recheck and credits its reservation", async () => {
  const db = database(url);
  db.query.mockResolvedValueOnce({ rows: [account] });
  db.transactionQuery
    .mockResolvedValueOnce({ rows: [{ expires_at: expiry }] })
    .mockResolvedValueOnce({});
  const result = await successful(db.auth.login(username, password));
  expect(result.token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(result.expiresAt).toBe(expiry.toISOString());
  expect(db.transactionQuery).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining("AND password_hash=$4 AND password_salt=$5 AND password_profile=$6"),
    [
      digest(result.token),
      account.id,
      account.organization_id,
      account.password_hash,
      account.password_salt,
      account.password_profile,
    ],
  );
  expect(db.transactionQuery).toHaveBeenNthCalledWith(
    2,
    "INSERT INTO identity_events(organization_id,user_id,event) VALUES ($1,$2,'login.success')",
    [account.organization_id, account.id],
  );
  expect(adapters.credit).toHaveBeenCalledWith(db.client, reservation);
  expect(adapters.directory).not.toHaveBeenCalled();
  const refused = database();
  adapters.credit.mockClear();
  refused.query.mockResolvedValueOnce({ rows: [account] });
  refused.transactionQuery.mockResolvedValueOnce({ rows: [] });
  await problem(refused.auth.login(username, password), 401, "UNAUTHORIZED");
  expect(refused.transactionQuery).toHaveBeenCalledTimes(1);
  expect(adapters.credit).not.toHaveBeenCalled();
});

it("binds LDAP token digest and reservation without consulting a local verifier", async () => {
  const db = database(url);
  const result = await successful(db.auth.login(username, password, "ldap"));
  expect(result.token).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(result.expiresAt).toBe(expiry.toISOString());
  expect(adapters.directory).toHaveBeenCalledWith(
    db.pool,
    url,
    canonical,
    password,
    digest(result.token),
    reservation,
  );
  expect(adapters.matches).not.toHaveBeenCalled();
  expect(db.query).not.toHaveBeenCalled();
  expect(adapters.transaction).not.toHaveBeenCalled();
  const failed = new Error("fixture directory unavailable");
  adapters.directory.mockRejectedValueOnce(failed);
  expect(await rejected(db.auth.login(username, password, "ldap"))).toBe(failed);
  expect(await successful(db.auth.login(username, password, "ldap"))).toMatchObject({
    expiresAt: expiry.toISOString(),
  });
});

it("bounds independent local and LDAP work and restores admission after failure", async () => {
  const db = database(url);
  const pending = Promise.withResolvers<typeof reservation>();
  adapters.reserve.mockResolvedValue(undefined);
  for (let i = 0; i < 4; i++) adapters.reserve.mockReturnValueOnce(pending.promise);
  const attempts = Promise.allSettled([
    db.auth.login("local.one", password),
    db.auth.login("local.two", password),
    db.auth.login("ldap.one", password, "ldap"),
    db.auth.login("ldap.two", password, "ldap"),
  ]);
  try {
    await problem(db.auth.login("local.three", password), 429, "RATE_LIMIT");
    await problem(db.auth.login("ldap.three", password, "ldap"), 429, "RATE_LIMIT");
    expect(adapters.reserve).toHaveBeenCalledTimes(4);
  } finally {
    pending.reject(new Error("fixture unavailable"));
    await attempts;
  }
  const failed = new Error("fixture subsequent failure");
  adapters.reserve.mockRejectedValue(failed);
  for (const provider of ["local", "ldap"])
    expect(await rejected(db.auth.login(username, password, provider))).toBe(failed);
});

it("accepts exact bearer grammar and binds its digest to active session lookup", async () => {
  const token = randomBytes(32).toString("base64url");
  const db = database();
  for (const input of [undefined, "", token, `Bearer ${token}!`, `Bearer  ${token}`]) {
    await problem(db.auth.authenticate(input), 401, "UNAUTHORIZED");
  }
  expect(db.query).not.toHaveBeenCalled();
  db.query.mockResolvedValueOnce({ rows: [principal] }).mockResolvedValueOnce({ rows: [] });
  expect(await successful(db.auth.authenticate(`bEaReR ${token}`))).toEqual(principal);
  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining("s.token_digest=$1 AND s.expires_at>now() AND s.revoked_at IS NULL"),
    [digest(token)],
  );
  await problem(db.auth.authenticate(`Bearer ${token}`), 401, "UNAUTHORIZED");
  expect(db.query).toHaveBeenCalledTimes(2);
});

it("binds permission and revocation to the same exact principal and optional asset", async () => {
  const db = database();
  db.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
  const required = await successful(db.auth.require(principal, "asset.read", "fixture-asset"));
  expect(required).toBeUndefined();
  expect(db.query).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining("s.id=$1 AND s.organization_id=$2 AND s.user_id=$3"),
    [sessionId, organizationId, userId, "asset.read", "fixture-asset"],
  );
  await problem(db.auth.require(principal, "asset.register"), 403, "FORBIDDEN");
  expect(db.query).toHaveBeenLastCalledWith(
    expect.stringContaining("p.permission <> 'asset.register'"),
    [sessionId, organizationId, userId, "asset.register", null],
  );
  db.query.mockResolvedValueOnce({});
  expect(await successful(db.auth.revoke(principal))).toBeUndefined();
  expect(db.query).toHaveBeenLastCalledWith(
    expect.stringContaining(
      "UPDATE sessions SET revoked_at=now() WHERE id=$1 AND organization_id=$2",
    ),
    [sessionId, organizationId, userId],
  );
});
