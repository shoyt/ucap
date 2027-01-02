import { argon2, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import {
  bootstrap,
  boundedSecret,
  createVerifier,
  derive,
  matches,
  normalizeLogin,
} from "../packages/identity/src/credentials.js";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    argon2: vi.fn(actual.argon2),
    timingSafeEqual: vi.fn(actual.timingSafeEqual),
  };
});

// Fixed, public synthetic input, never an account's real password.
const input = { username: "Fixture.Admin", password: "synthetic passphrase only" };
const salt = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");

it("enforces ASCII login grammar and canonical case", () => {
  expect(normalizeLogin("A-1")).toBe("a-1");
  expect(() => normalizeLogin("A".repeat(64))).not.toThrow();
  expect(normalizeLogin("A".repeat(64))).toBe("a".repeat(64));
  expect(normalizeLogin(input.username)).toBe("fixture.admin");
  for (const name of [
    123,
    null,
    "ab",
    "_admin",
    "-admin",
    "admin/",
    "admin ",
    "a\u212A1",
    "a".repeat(65),
  ]) {
    expect(() => normalizeLogin(name)).toThrow("INVALID_REQUEST");
  }
});

it("accepts bounded Unicode scalars and rejects invalid secret encodings", () => {
  for (const value of ["", "a".repeat(128), "🔐".repeat(128), " leading and trailing "]) {
    expect(boundedSecret(value)).toBe(true);
  }
  for (const value of [
    null,
    undefined,
    123,
    "a".repeat(129),
    "🔐".repeat(129),
    "\ud800",
    "\udfff",
  ]) {
    expect(() => boundedSecret(value)).not.toThrow();
    expect(boundedSecret(value)).toBe(false);
  }
});

it("rejects missing inherited extra array and malformed verifier fields", async () => {
  const inherited = Object.assign(Object.create(input), { extra: true, other: 1 });
  const partial = Object.assign(Object.create({ password: input.password }), { username: "Admin" });
  for (const value of [
    null,
    undefined,
    {},
    { username: "admin" },
    { password: input.password },
    { ...input, role: "admin" },
    inherited,
    partial,
    Object.assign([], input),
    { ...input, password: 123 },
    { ...input, password: "a".repeat(14) },
    { ...input, password: "a".repeat(129) },
    { ...input, password: "\ud800".repeat(15) },
    { ...input, password: " ".repeat(15) },
    { ...input, username: "_admin" },
  ]) {
    const outcome = await Promise.allSettled([createVerifier(value)]);
    expect(outcome).toMatchObject([
      { status: "rejected", reason: { statusCode: 400, code: "INVALID_REQUEST" } },
    ]);
  }
});

it("generates fresh canonical verifiers at both password boundaries", async () => {
  const results = [];
  for (const length of [15, 15, 128]) {
    const [result] = await Promise.allSettled([
      createVerifier({ ...input, password: "🔐".repeat(length) }),
    ]);
    expect(result?.status).toBe("fulfilled");
    if (result?.status !== "fulfilled") throw Error("Expected valid verifier");
    results.push(result.value);
  }
  const [first, second, upper] = results;
  if (!first || !second || !upper) throw Error("Missing verifier");
  expect(first.name).toBe("fixture.admin");
  expect(first.salt).toHaveLength(16);
  expect(first.hash).toHaveLength(32);
  expect(second.salt).not.toEqual(first.salt);
  expect(second.hash).not.toEqual(first.hash);
  expect(upper.hash).toHaveLength(32);
});

it("uses the exact Argon2id parameters and clears temporary password bytes", async () => {
  const expected = await new Promise<Buffer>((resolve, reject) => {
    argon2(
      "argon2id",
      {
        message: Buffer.from(input.password, "utf8"),
        nonce: salt,
        parallelism: 4,
        memory: 65536,
        passes: 3,
        tagLength: 32,
      },
      (err, tag) => (err ? reject(err) : resolve(tag)),
    );
  });
  const [derived] = await Promise.allSettled([derive(input.password, salt)]);
  expect(derived).toEqual({ status: "fulfilled", value: expected });
  const parameters = vi.mocked(argon2).mock.calls.at(-1)?.[1];
  expect(parameters).toMatchObject({
    nonce: salt,
    parallelism: 4,
    memory: 65536,
    passes: 3,
    tagLength: 32,
  });
  const message = parameters?.message;
  expect(Buffer.isBuffer(message)).toBe(true);
  if (!Buffer.isBuffer(message)) throw Error("Expected owned password bytes");
  expect(message).toEqual(Buffer.alloc(message.length));

  vi.mocked(argon2).mockImplementationOnce((_type, _parameters, callback) => {
    callback(Error("synthetic derivation failure"), Buffer.alloc(0));
  });
  await expect(derive(input.password, salt)).rejects.toThrow("synthetic derivation failure");
  const failed = vi.mocked(argon2).mock.calls.at(-1)?.[1].message;
  expect(Buffer.isBuffer(failed)).toBe(true);
  if (!Buffer.isBuffer(failed)) throw Error("Expected owned password bytes");
  expect(failed).toEqual(Buffer.alloc(failed.length));
  await expect(derive(input.password, Buffer.alloc(1))).rejects.toThrow();
  const invalid = vi.mocked(argon2).mock.calls.at(-1)?.[1].message;
  expect(Buffer.isBuffer(invalid)).toBe(true);
  if (!Buffer.isBuffer(invalid)) throw Error("Expected owned password bytes");
  expect(invalid).toEqual(Buffer.alloc(invalid.length));
});

it("denies wrong passwords unsupported profiles and absent accounts", async () => {
  const hash = await derive(input.password, salt);
  const saved = { password_hash: hash, password_salt: salt, password_profile: "argon2id-v1" };
  expect(await Promise.allSettled([matches(input.password, saved)])).toEqual([
    { status: "fulfilled", value: true },
  ]);
  const derived = vi.mocked(timingSafeEqual).mock.calls.at(-1)?.[1];
  expect(derived).toEqual(Buffer.alloc(32));
  expect(hash).not.toEqual(Buffer.alloc(32));
  for (const [password, verifier] of [
    ["different synthetic password", saved],
    [input.password, { ...saved, password_profile: "unknown" }],
    [input.password, undefined],
  ] as const) {
    expect(await Promise.allSettled([matches(password, verifier)])).toEqual([
      { status: "fulfilled", value: false },
    ]);
    expect(vi.mocked(timingSafeEqual).mock.calls.at(-1)?.[1]).toEqual(Buffer.alloc(32));
  }
  const dummyNonce = vi.mocked(argon2).mock.calls.at(-1)?.[1].nonce;
  expect(Buffer.isBuffer(dummyNonce)).toBe(true);
  expect(dummyNonce).toHaveLength(16);
  // A controlled comparison outcome proves that even a dummy equality
  // cannot authenticate an absent account. Other checks use real crypto.
  vi.mocked(timingSafeEqual).mockReturnValueOnce(true);
  expect(await Promise.allSettled([matches(input.password, undefined)])).toEqual([
    { status: "fulfilled", value: false },
  ]);
  expect(vi.mocked(timingSafeEqual).mock.calls.at(-1)?.[1]).toEqual(Buffer.alloc(32));
  expect(vi.mocked(argon2).mock.calls.at(-1)?.[1].nonce).toEqual(dummyNonce);
  const malformed = await Promise.allSettled([
    matches(input.password, { ...saved, password_hash: Buffer.alloc(31) }),
  ]);
  expect(malformed[0]?.status).toBe("rejected");
  expect(vi.mocked(timingSafeEqual).mock.calls.at(-1)?.[1]).toEqual(Buffer.alloc(32));
});

it("passes only normalized verifier material to one-time bootstrap", async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ created: true }] })
    .mockResolvedValueOnce({ rows: [{ created: false }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ created: "true" }] })
    .mockResolvedValueOnce({ rows: [{ created: 1 }] });
  const pool = { query } as unknown as Pool;
  expect(await Promise.allSettled([bootstrap(pool, input)])).toEqual([
    { status: "fulfilled", value: undefined },
  ]);
  for (let index = 0; index < 4; index++) {
    expect(await Promise.allSettled([bootstrap(pool, input)])).toMatchObject([
      { status: "rejected", reason: { statusCode: 409, code: "ALREADY_BOOTSTRAPPED" } },
    ]);
  }
  const [sql, bindings] = query.mock.calls[0] ?? [];
  expect(sql).toBe("SELECT bootstrap_local($1, $2, $3) AS created");
  expect(bindings).toEqual(["fixture.admin", expect.any(Buffer), expect.any(Buffer)]);
  expect(bindings[1]).toHaveLength(16);
  expect(bindings[2]).toHaveLength(32);
  expect(JSON.stringify(query.mock.calls)).not.toContain(input.password);
});
