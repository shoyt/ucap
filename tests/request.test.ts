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

describe("bounded unambiguous HTTP request", () => {
  it("accepts valid distinct keys, nested objects, escaped text and chunk boundaries", async () => {
    const input = '{"x":[{"name":"a"},{"name":"b"}],"escape":"a\\"b:","ok":true}';
    const bytes = Buffer.from(input);
    expect(await readBody(request([bytes.subarray(0, 9), bytes.subarray(9)]), true)).toEqual(
      JSON.parse(input),
    );
    expect(await readBody(json(`${"[".repeat(32)}0${"]".repeat(32)}`), true)).toBeDefined();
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
  });
  it("fails closed on body and media-type limits", async () => {
    expect(await readBody(request([]), false)).toBeUndefined();
    await expect(readBody(request([], { "content-length": "1" }), false)).rejects.toMatchObject({
      code: "BODY_UNEXPECTED",
    });
    await expect(
      readBody(request([], { "transfer-encoding": "chunked" }), false),
    ).rejects.toMatchObject({ code: "BODY_UNEXPECTED" });
    await expect(
      readBody(request([], { "content-type": "text/plain" }), true),
    ).rejects.toMatchObject({
      code: "JSON_REQUIRED",
    });
    await expect(
      readBody(request([Buffer.alloc(8192), Buffer.alloc(1)]), true),
    ).rejects.toMatchObject({
      code: "LIMIT",
    });
    expect(await readBody(json(`"${"a".repeat(8190)}"`), true)).toHaveLength(8190);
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
