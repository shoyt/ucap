import { randomBytes, randomUUID } from "node:crypto";
import { InvalidCredentialsError, NoSuchObjectError } from "ldapts";
import type { Pool } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { directoryLogin, verifyDirectory } from "../packages/identity/src/directory.js";

const adapters = vi.hoisted(() => ({
  readFile: vi.fn(),
  construct: vi.fn(),
  bind: vi.fn(),
  compare: vi.fn(),
  unbind: vi.fn(),
  bound: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  readFileSync: adapters.readFile,
}));
vi.mock("ldapts", async (original) => ({
  ...(await original<typeof import("ldapts")>()),
  Client: class {
    bind = adapters.bind;
    compare = adapters.compare;
    unbind = adapters.unbind;
    constructor(options: unknown) {
      adapters.construct(options);
    }
    get isBound() {
      return adapters.bound();
    }
  },
}));
vi.mock("@ucap/core", () => ({ transaction: adapters.transaction }));

const account = {
  id: randomUUID(),
  organization_id: randomUUID(),
  directory_dn: "cn=synthetic,ou=people,dc=fixture",
  directory_subject: randomUUID(),
  directory_group: "cn=approved,ou=groups,dc=fixture",
  directory_version: randomUUID(),
};
const url = "ldaps://directory:1636";
const password = "synthetic password";
const ca = Buffer.from("synthetic CA contents");
const tokenDigest = randomBytes(32);
const reservation = { key: randomBytes(32), windowStart: "2027-01-01 12:00:00.123456+00" };
const expiresAt = new Date("2027-01-01T12:15:00.123Z");

beforeEach(() => {
  for (const mock of Object.values(adapters)) mock.mockReset();
  adapters.readFile.mockReturnValue(ca);
  adapters.bind.mockResolvedValue(undefined);
  adapters.compare.mockResolvedValue(true);
  adapters.unbind.mockResolvedValue(undefined);
  adapters.bound.mockReturnValue(true);
});

function database() {
  const query = vi.fn().mockResolvedValue({});
  const txQuery = vi.fn().mockResolvedValue({});
  const pool = { query } as unknown as Pool;
  const client = { query: txQuery };
  adapters.transaction.mockImplementation(async (supplied, work) => {
    expect(supplied).toBe(pool);
    return work(client);
  });
  return { query, txQuery, pool, client };
}
async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic LDAP outcome");
  return result.value;
}
async function denied(pending: Promise<unknown>, statusCode: number, code: string) {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic LDAP denial");
  expect(result.reason).toMatchObject({ message: code, statusCode, code });
}

it("rejects unsafe endpoint and empty or NUL password before directory work", async () => {
  for (const endpoint of [
    "ldap://directory:1636",
    "ldaps:///",
    "ldaps://fixture@directory:1636",
    "ldaps://:fixture@directory:1636",
    "ldaps://directory:1636?fixture",
    "ldaps://directory:1636#fixture",
    "ldaps://directory:1636/fixture",
    "not a URL",
  ])
    await denied(verifyDirectory(endpoint, account, password), 503, "UNAVAILABLE");
  for (const secret of ["", "synthetic\0password"])
    expect(await successful(verifyDirectory(url, account, secret))).toBe(false);
  expect(adapters.readFile).not.toHaveBeenCalled();
  expect(adapters.construct).not.toHaveBeenCalled();
  expect(adapters.bind).not.toHaveBeenCalled();
  expect(adapters.unbind).not.toHaveBeenCalled();
});

it("binds only the approved DN with strict TLS and verifies identity and membership", async () => {
  for (const endpoint of [url, `${url}/`]) {
    expect(await successful(verifyDirectory(endpoint, account, password))).toBe(true);
    expect(adapters.readFile).toHaveBeenLastCalledWith("/run/directory/ca.pem");
    expect(adapters.construct).toHaveBeenLastCalledWith({
      url: endpoint,
      connectTimeout: 2000,
      timeout: 2000,
      tlsOptions: {
        ca,
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        servername: "directory",
      },
    });
    expect(adapters.bind).toHaveBeenLastCalledWith(account.directory_dn, password);
    expect(adapters.compare.mock.calls.slice(-2)).toEqual([
      [account.directory_dn, "entryUUID", account.directory_subject],
      [account.directory_group, "member", account.directory_dn],
    ]);
  }
  expect(adapters.unbind).toHaveBeenCalledTimes(2);
  expect(adapters.bound).toHaveBeenCalledTimes(4);
});

it("does not admit an unbound or mismatched identity and always attempts cleanup", async () => {
  adapters.bound.mockReturnValueOnce(false);
  expect(await successful(verifyDirectory(url, account, password))).toBe(false);
  expect(adapters.compare).not.toHaveBeenCalled();
  adapters.compare.mockResolvedValueOnce(false);
  expect(await successful(verifyDirectory(url, account, password))).toBe(false);
  expect(adapters.compare).toHaveBeenCalledTimes(1);
  adapters.compare.mockClear().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await successful(verifyDirectory(url, account, password))).toBe(false);
  expect(adapters.compare).toHaveBeenCalledTimes(2);
  adapters.bound.mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect(await successful(verifyDirectory(url, account, password))).toBe(false);
  expect(adapters.unbind).toHaveBeenCalledTimes(4);
  adapters.unbind.mockRejectedValueOnce(Error("synthetic cleanup failure"));
  expect(await successful(verifyDirectory(url, account, password))).toBe(true);
  expect(adapters.unbind).toHaveBeenCalledTimes(5);
});

it("distinguishes credential denial from redacted directory outages", async () => {
  for (const type of [InvalidCredentialsError, NoSuchObjectError]) {
    adapters.bind.mockRejectedValueOnce(Object.create(type.prototype));
    expect(await successful(verifyDirectory(url, account, password))).toBe(false);
  }
  expect(adapters.compare).not.toHaveBeenCalled();
  expect(adapters.unbind).toHaveBeenCalledTimes(2);
  adapters.bind.mockRejectedValueOnce(Error("synthetic transport diagnostic"));
  await denied(verifyDirectory(url, account, password), 503, "UNAVAILABLE");
  adapters.compare.mockRejectedValueOnce(Error("synthetic LDAP diagnostic"));
  await denied(verifyDirectory(url, account, password), 503, "UNAVAILABLE");
  expect(adapters.unbind).toHaveBeenCalledTimes(4);
  adapters.readFile.mockImplementationOnce(() => {
    throw Error("synthetic trust file error");
  });
  await denied(verifyDirectory(url, account, password), 503, "UNAVAILABLE");
  adapters.construct.mockImplementationOnce(() => {
    throw Error("synthetic constructor error");
  });
  await denied(verifyDirectory(url, account, password), 503, "UNAVAILABLE");
  expect(adapters.unbind).toHaveBeenCalledTimes(4);
});

it("issues and credits only an exact current directory mapping in one transaction", async () => {
  const db = database();
  db.query.mockResolvedValueOnce({ rows: [account] });
  db.txQuery.mockResolvedValueOnce({ rows: [{ expires_at: expiresAt }] });
  expect(
    await successful(directoryLogin(db.pool, url, "synthetic", password, tokenDigest, reservation)),
  ).toBe(expiresAt.toISOString());
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledWith(
    expect.stringContaining("provider='ldap' AND username=$1 AND NOT disabled"),
    ["synthetic"],
  );
  expect(adapters.transaction).toHaveBeenCalledTimes(1);
  const [statement, values] = db.txQuery.mock.calls[0];
  for (const guard of [
    "INSERT INTO sessions(organization_id,user_id,token_digest,directory_version)",
    "SELECT organization_id,id,$3,directory_version FROM users u",
    "WHERE id=$1 AND provider='ldap' AND directory_version=$2 AND NOT disabled",
    "g.user_id=u.id AND g.role_id=u.directory_role",
    "SELECT organization_id,user_id,'login.success','ldap' FROM issued",
  ])
    expect(statement).toContain(guard);
  expect(values).toEqual([account.id, account.directory_version, tokenDigest]);
  expect(db.txQuery).toHaveBeenLastCalledWith(
    expect.stringContaining("account_key=$1 AND starts_at=$2::timestamptz AND attempts>0"),
    [reservation.key, reservation.windowStart],
  );
  expect(db.txQuery).toHaveBeenCalledTimes(2);
});

it("records generic directory denial without credit on unknown or stale mappings", async () => {
  for (const mode of ["unknown", "credential", "outage", "stale"]) {
    const db = database();
    adapters.bind.mockClear();
    adapters.transaction.mockClear();
    db.query.mockResolvedValueOnce({ rows: mode === "unknown" ? [] : [account] });
    if (mode === "credential")
      adapters.bind.mockRejectedValueOnce(Object.create(InvalidCredentialsError.prototype));
    if (mode === "outage") adapters.bind.mockRejectedValueOnce(Error("synthetic directory outage"));
    if (mode === "stale") db.txQuery.mockResolvedValueOnce({ rows: [] });
    await denied(
      directoryLogin(db.pool, url, "synthetic", password, tokenDigest, reservation),
      mode === "outage" ? 503 : 401,
      mode === "outage" ? "UNAVAILABLE" : "UNAUTHORIZED",
    );
    expect(db.query).toHaveBeenLastCalledWith(
      expect.stringContaining("'login.denied','ldap'"),
      mode === "unknown" ? [null, null] : [account.organization_id, account.id],
    );
    expect(db.query).toHaveBeenCalledTimes(2);
    if (mode === "unknown") expect(adapters.bind).not.toHaveBeenCalled();
    if (mode === "stale") {
      expect(adapters.transaction).toHaveBeenCalledTimes(1);
      expect(db.txQuery).toHaveBeenCalledTimes(1);
    } else {
      expect(adapters.transaction).not.toHaveBeenCalled();
      expect(db.txQuery).not.toHaveBeenCalled();
    }
  }
});
