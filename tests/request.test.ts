import { describe, expect, it } from "vitest";
import { checkRequestHeaders, readBody } from "../apps/api/src/request.js";

const badJson = { statusCode: 400, code: "BAD_JSON" };
function request(chunks: Buffer[], headers: Record<string, string> = {}) {
  return {
    headers: { "content-type": "application/json", ...headers },
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
}
const json = (value: string) => request([Buffer.from(value)]);
async function outcome(promise: Promise<unknown>) {
  try {
    return { value: await promise };
  } catch (error) {
    return { error };
  }
}

describe("bounded unambiguous HTTP request", () => {
  it("accepts valid distinct keys, nested objects, escaped text and chunk boundaries", async () => {
    const input = '{"x":[{"name":"a"},{"name":"b"}],"escape":"a\\"b:","ok":true}';
    const bytes = Buffer.from(input);
    expect(await readBody(request([bytes.subarray(0, 9), bytes.subarray(9)]), true)).toEqual(
      JSON.parse(input),
    );
    const deepest = `${"[".repeat(32)}0${"]".repeat(32)}`;
    expect(await outcome(readBody(json(deepest), true))).toEqual({ value: JSON.parse(deepest) });
    // Many shallow sibling objects are not deep nesting and may reuse keys.
    const siblings = { objects: Array.from({ length: 48 }, (_, n) => ({ same: n })) };
    const siblingResult = await outcome(readBody(json(JSON.stringify(siblings)), true));
    expect(siblingResult).toEqual({ value: siblings });
  });
  it("rejects duplicate, escaped-equivalent and nested keys and excessive depth", async () => {
    for (const input of [
      '{"a":1,"a":2}',
      '{"a":1,"\\u0061":2}',
      '{"outer":{"version":1,"version":2}}',
      '{"x":[{"a":1,"a":2}]}',
      '{"a":1,}',
      '{"unterminated":"value',
      `${"[".repeat(33)}0${"]".repeat(33)}`,
    ])
      await expect(readBody(json(input), true)).rejects.toMatchObject(badJson);
    await expect(readBody(request([Buffer.from([0xff])]), true)).rejects.toMatchObject(badJson);
    // The invalid byte within a valid JSON string would be accepted as U+FFFD
    // by a permissive UTF-8 decoder.
    await expect(
      readBody(request([Buffer.from('{"name":"'), Buffer.from([0xff]), Buffer.from('"}')]), true),
    ).rejects.toMatchObject(badJson);
  });
  it("fails closed on body and media-type limits", async () => {
    expect(await readBody(request([]), false)).toBeUndefined();
    expect(await readBody(request([], { "content-length": "0" }), false)).toBeUndefined();
    await expect(readBody(request([], { "content-length": "1" }), false)).rejects.toMatchObject({
      code: "BODY_UNEXPECTED",
    });
    await expect(
      readBody(request([], { "transfer-encoding": "chunked" }), false),
    ).rejects.toMatchObject({ code: "BODY_UNEXPECTED" });
    const wrongMedia = await outcome(readBody(request([], { "content-type": "text/plain" }), true));
    expect(wrongMedia).toMatchObject({ error: { code: "JSON_REQUIRED" } });
    const overLimit = await outcome(readBody(request([Buffer.alloc(8192), Buffer.alloc(1)]), true));
    expect(overLimit).toMatchObject({ error: { code: "LIMIT" } });
    const accepted = await outcome(readBody(json(`"${"a".repeat(8190)}"`), true));
    expect(accepted).toEqual({ value: "a".repeat(8190) });
  });
  it("denies duplicate sensitive headers and query ambiguity", () => {
    for (const name of [
      "authorization",
      "idempotency-key",
      "content-type",
      "content-length",
      "transfer-encoding",
    ])
      expect(() =>
        checkRequestHeaders({ url: "/v1/session", headersDistinct: { [name]: ["a", "b"] } }),
      ).toThrow("BAD_REQUEST");
    expect(() => checkRequestHeaders({ url: "/v1/session?x=1", headersDistinct: {} })).toThrow(
      "BAD_REQUEST",
    );
    expect(() =>
      checkRequestHeaders({
        url: "/v1/session",
        headersDistinct: {
          authorization: ["Bearer example"],
          "content-type": ["application/json"],
        },
      }),
    ).not.toThrow();
  });
});
