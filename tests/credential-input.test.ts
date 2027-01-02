import { expect, it, vi } from "vitest";
import { readCredentialInput } from "../packages/identity/src/input.js";

async function* chunks(...parts: Buffer[]) {
  for (const part of parts) yield part;
}

const valid = {
  username: "username",
  password: 'valid 🔐 password with "username": and \\ markers',
};
const content = Buffer.from(JSON.stringify(valid));

async function observed(...parts: Buffer[]) {
  const [result] = await Promise.allSettled([readCredentialInput(chunks(...parts))]);
  expect(result?.status).toBe("fulfilled");
  return result?.status === "fulfilled" ? result.value : undefined;
}

it("handles distinct string tokens, quoted colons and chunked Unicode", async () => {
  const parts = Array.from(content, (byte) => Buffer.from([byte]));
  const whitespace = Buffer.from('{"username" \t\r\n : "password", "password" : "username"}');
  expect(await observed(whitespace)).toEqual({ username: "password", password: "username" });
  expect(await observed(...parts)).toEqual(valid);
  expect(await observed(Buffer.from('{"username":"x","password":"x"}'))).toEqual({
    username: "x",
    password: "x",
  });
  expect(await observed(Buffer.from('{"\\u0075sername":"x","password":"y"}'))).toEqual({
    username: "x",
    password: "y",
  });
});

it("denies duplicate and escaped-equivalent credential member names", async () => {
  for (const source of [
    '{"username":"first","username":"second","password":"synthetic"}',
    '{"username":"first","\\u0075sername":"second","password":"synthetic"}',
    '{"username":"first","password":"one","password":"two"}',
    '{"username" \t:"first","username"\r\n :"second","password":"synthetic"}',
    '{"username":"first","password":"one","pass\\u0077ord":"two"}',
  ]) {
    const outcome = await Promise.allSettled([readCredentialInput(chunks(Buffer.from(source)))]);
    expect(outcome).toMatchObject([
      { status: "rejected", reason: { statusCode: 400, code: "INVALID_REQUEST" } },
    ]);
  }
});

it("rejects over-budget total bytes, malformed grammar and invalid UTF-8", async () => {
  const boundary = Buffer.concat([content, Buffer.alloc(4096 - content.length, 32)]);
  expect(await observed(boundary)).toEqual(valid);
  const wide = { username: "user", password: "é".repeat(2000) };
  const wideBytes = Buffer.from(JSON.stringify(wide));
  const wideBoundary = Buffer.concat([wideBytes, Buffer.alloc(4096 - wideBytes.length, 32)]);
  expect(await observed(wideBoundary)).toEqual(wide);
  expect(
    await Promise.allSettled([readCredentialInput(chunks(wideBoundary, Buffer.from(" ")))]),
  ).toMatchObject([{ status: "rejected", reason: { statusCode: 400, code: "INVALID_REQUEST" } }]);
  for (const input of [
    [boundary, Buffer.from(" ")],
    [Buffer.concat([boundary, Buffer.from(" ")])],
    [Buffer.from("{")],
    [Buffer.from('{"username":"first","password":"'), Buffer.from([0xff]), Buffer.from('"}')],
  ]) {
    expect(await Promise.allSettled([readCredentialInput(chunks(...input))])).toMatchObject([
      { status: "rejected", reason: { statusCode: 400, code: "INVALID_REQUEST" } },
    ]);
  }
});

it("clears its owned aggregate credential bytes after parsing and denial", async () => {
  const decode = vi.spyOn(TextDecoder.prototype, "decode");
  try {
    const good = await readCredentialInput(chunks(content));
    expect(good).toEqual(valid);
    const first = decode.mock.calls[0]?.[0];
    expect(Buffer.isBuffer(first)).toBe(true);
    if (!Buffer.isBuffer(first)) throw Error("Expected owned input bytes");
    expect(first).toEqual(Buffer.alloc(first.length));
    decode.mockClear();
    const outcome = await Promise.allSettled([readCredentialInput(chunks(Buffer.from("{")))]);
    expect(outcome).toMatchObject([
      { status: "rejected", reason: { statusCode: 400, code: "INVALID_REQUEST" } },
    ]);
    const failed = decode.mock.calls[0]?.[0];
    expect(Buffer.isBuffer(failed)).toBe(true);
    if (!Buffer.isBuffer(failed)) throw Error("Expected owned input bytes");
    expect(failed).toEqual(Buffer.alloc(failed.length));
  } finally {
    decode.mockRestore();
  }
});
