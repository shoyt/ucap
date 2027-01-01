import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Authenticator } from "@ucap/identity";
import type { Pool, PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import { bootstrap, matches, normalizeLogin } from "../packages/identity/src/credentials.js";
import { creditLogin, reserveLogin } from "../packages/identity/src/login-budget.js";

// These tests check the authentication boundary and database bind values.
// A real deployment is required to verify SQL grants, expiration and scope.
type Query = (
  sql: string,
  bindings?: unknown[],
) => Promise<{
  rows: unknown[];
  rowCount: number;
}>;
const ok = { rows: [], rowCount: 1 };
const secret = () => randomBytes(24).toString("base64url");
const denied = { statusCode: 401, code: "UNAUTHORIZED" };

describe("local account setup", () => {
  it("normalizes account keys and rejects ambiguous names", () => {
    expect(normalizeLogin("LOCAL.Admin")).toBe("local.admin");
    for (const name of ["ad", " admin", "admin ", "a\u212A1", "a".repeat(65)]) {
      expect(() => normalizeLogin(name)).toThrow("INVALID_REQUEST");
    }
  });

  it("rejects unbounded, malformed and missing passwords and unexpected claims before database access", async () => {
    const query = vi.fn<Query>();
    const pool = { query } as unknown as Pool;
    for (const password of [
      "x".repeat(14),
      "y".repeat(129),
      " ".repeat(15),
      "\ud800".repeat(15),
      undefined,
    ]) {
      await expect(bootstrap(pool, { username: "admin", password })).rejects.toThrow(
        "INVALID_REQUEST",
      );
    }
    await expect(
      bootstrap(pool, { username: "admin", password: secret(), role: "admin" }),
    ).rejects.toThrow("INVALID_REQUEST");
    expect(query).not.toHaveBeenCalled();
  });

  it("uses a fresh salt, stores only verifier material and preserves significant whitespace", async () => {
    const query = vi
      .fn<Query>()
      .mockResolvedValueOnce({ ...ok, rows: [{ created: true }] })
      .mockResolvedValueOnce({ ...ok, rows: [{ created: false }] });
    const pool = { query } as unknown as Pool;
    const input = { username: "Admin", password: ` ${secret()}🔐 ` };
    await bootstrap(pool, input);
    await expect(bootstrap(pool, input)).rejects.toThrow("ALREADY_BOOTSTRAPPED");
    const [name, salt, hash] = (query.mock.calls[0]?.[1] ?? []) as [string, Buffer, Buffer];
    expect(name).toBe("admin");
    expect(salt).toHaveLength(16);
    expect(hash).toHaveLength(32);
    expect(query.mock.calls[1]?.[1]?.[1]).not.toEqual(salt);
    expect(query.mock.calls[1]?.[1]?.[2]).not.toEqual(hash);
    expect(JSON.stringify(query.mock.calls)).not.toContain(input.password);
    const saved = { password_hash: hash, password_salt: salt, password_profile: "argon2id-v1" };
    expect(await matches(input.password, saved)).toBe(true);
    expect(await matches(input.password.trim(), saved)).toBe(false);
    expect(await matches(input.password, { ...saved, password_profile: "other" })).toBe(false);
  });
});

describe("authentication boundaries", () => {
  it("rejects malformed credentials and binds only the SHA-256 digest of a well-formed bearer", async () => {
    const token = randomBytes(32).toString("base64url");
    const query = vi.fn<Query>().mockResolvedValue({ rows: [], rowCount: 0 });
    const auth = new Authenticator({ query } as unknown as Pool);
    for (const value of [
      undefined,
      token,
      "Bearer ",
      `bearer ${token}!`,
      `Bearer ${token}, Bearer ${token}`,
    ]) {
      await expect(auth.authenticate(value)).rejects.toMatchObject(denied);
    }
    expect(query).not.toHaveBeenCalled();
    await expect(auth.authenticate(`Bearer ${token}`)).rejects.toMatchObject(denied);
    expect(query.mock.calls[0]?.[1]).toEqual([createHash("sha256").update(token).digest()]);
  });

  it("rejects other providers before touching local accounts or throttle buckets", async () => {
    const query = vi.fn<Query>();
    const auth = new Authenticator({ query } as unknown as Pool);
    for (const provider of ["ldap", "LOCAL", "", "unknown"]) {
      await expect(auth.login("admin", secret(), provider)).rejects.toMatchObject({
        statusCode: 400,
        code: "INVALID_REQUEST",
      });
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects ambiguous directory input before using a database or directory", async () => {
    const query = vi.fn<Query>();
    const auth = new Authenticator({ query } as unknown as Pool, "ldaps://directory:1636");
    for (const [name, password] of [
      ["a*)(uid=*)", secret()],
      ["admin", ""],
      ["admin", "a\0b"],
    ]) {
      await expect(auth.login(name, password, "ldap")).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("honors the database throttle before user lookup and uses the same key across username casing", async () => {
    const query = vi.fn<Query>().mockResolvedValue({ rows: [], rowCount: 0 });
    const auth = new Authenticator({ query } as unknown as Pool);
    for (const name of ["Admin", "admin"]) {
      await expect(auth.login(name, secret())).rejects.toMatchObject({
        statusCode: 429,
        code: "RATE_LIMIT",
      });
    }
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.[1]).toEqual(query.mock.calls[1]?.[1]);
  });

  it("keeps exact reservation-window identity for a committed success credit", async () => {
    const key = createHash("sha256").update("admin").digest();
    const windowStart = "2027-01-01 12:00:00.123456+00";
    const query = vi.fn<Query>().mockResolvedValue({ rows: [{ windowStart }], rowCount: 1 });
    const reservation = await reserveLogin({ query } as unknown as Pool, key);
    expect(reservation).toEqual({ key, windowStart });
    if (!reservation) throw Error("no reservation");
    await creditLogin({ query } as unknown as PoolClient, reservation);
    expect(query.mock.calls[0]?.[1]).toEqual([key]);
    expect(query.mock.calls[1]?.[1]).toEqual([key, windowStart]);
    expect(query.mock.calls[1]?.[0]).toContain("starts_at=$2::timestamptz");
  });

  it("caps concurrent work and releases capacity on failures", async () => {
    const gate = Promise.withResolvers<{ rows: unknown[]; rowCount: number }>();
    const query = vi.fn<Query>().mockReturnValue(gate.promise);
    const auth = new Authenticator({ query } as unknown as Pool);
    const attempts = Promise.allSettled([auth.login("one", secret()), auth.login("two", secret())]);
    await expect(auth.login("three", secret())).rejects.toThrow("RATE_LIMIT");
    expect(query).toHaveBeenCalledTimes(2);
    gate.reject(new Error("database unavailable"));
    expect((await attempts).map((x) => x.status)).toEqual(["rejected", "rejected"]);
    await expect(auth.login("four", secret())).rejects.toThrow("database unavailable");
  });

  it("denies missing role grants and passes the session, organization, user and asset for every check", async () => {
    const query = vi
      .fn<Query>()
      .mockResolvedValueOnce(ok)
      .mockResolvedValue({ rows: [], rowCount: 0 });
    const auth = new Authenticator({ query } as unknown as Pool);
    const principal = {
      sessionId: randomUUID(),
      organizationId: randomUUID(),
      userId: randomUUID(),
    };
    const assetId = randomUUID();
    await auth.require(principal, "asset.read", assetId);
    await expect(auth.require(principal, "asset.read", assetId)).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    expect(query.mock.calls[1]?.[1]).toEqual([
      principal.sessionId,
      principal.organizationId,
      principal.userId,
      "asset.read",
      assetId,
    ]);
  });
});
