import { describe, expect, it } from "vitest";
import { checkRequestHeaders, readBody } from "../apps/api/src/request.js";

const badJson = { statusCode: 400, code: "BAD_JSON" };
const badHeader = { statusCode: 400, code: "BAD_REQUEST" };
const unexpectedBody = { statusCode: 400, code: "BODY_UNEXPECTED" };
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
function headerOutcome(req: Parameters<typeof checkRequestHeaders>[0]) {
  try {
    checkRequestHeaders(req);
    return { accepted: true };
  } catch (error) {
    return { error };
  }
}

describe("bounded unambiguous HTTP request", () => {
  it("accepts valid distinct keys, nested objects, escaped text and chunk boundaries", async () => {
    const input = '{"x":[{"name":"a"},{"name":"b"}],"escape":"a\\"b:","ok":true}';
    const bytes = Buffer.from(input);
    const chunked = request([bytes.subarray(0, 9), bytes.subarray(9)]);
    expect(await outcome(readBody(chunked, true))).toEqual({ value: JSON.parse(input) });
    const deepest = "[".repeat(32) + "0" + "]".repeat(32);
    expect(await outcome(readBody(json(deepest), true))).toEqual({ value: JSON.parse(deepest) });
    const objects = '{"x":'.repeat(32) + "0" + "}".repeat(32);
    expect(await outcome(readBody(json(objects), true))).toEqual({ value: JSON.parse(objects) });
    // Many shallow sibling objects are not deep nesting and may reuse keys.
    const siblings = { objects: Array.from({ length: 48 }, (_, n) => ({ same: n })) };
    expect(await outcome(readBody(json(JSON.stringify(siblings)), true))).toEqual({
      value: siblings,
    });
    const whitespace = '{"key" \t\r\n : {"nested" : "value with } [ : \\" quotes"}}';
    expect(await outcome(readBody(json(whitespace), true))).toEqual({
      value: JSON.parse(whitespace),
    });
    for (const value of [
      null,
      true,
      0,
      "literal punctuation: {} [] and escaped \"key\"",
      { "": "", "a:b": "value", "escaped\\": "value", "🧪": "value" },
      [{ a: 1 }, [{ a: 2 }], { a: 3 }],
    ]) {
      expect(await outcome(readBody(json(JSON.stringify(value)), true))).toEqual({ value });
    }
  });
  it("rejects duplicate, escaped-equivalent and nested keys and excessive depth", async () => {
    for (const input of [
      '{"a":1,"a":2}',
      '{"a":1,"\\u0061":2}',
      '{"outer":{"version":1,"version":2}}',
      '{"x":[{"a":1,"a":2}]}',
      '{"a" \t:1,"\\u0061"\r\n :2}',
      '{"":1,"":2}',
      '{"🧪":1,"\\ud83e\\uddea":2}',
      '{"a":1,}',
      '{"unterminated":"value',
      "[".repeat(33) + "0" + "]".repeat(33),
      '{"x":'.repeat(33) + "0" + "}".repeat(33),
    ]) {
      expect(await outcome(readBody(json(input), true))).toMatchObject({ error: badJson });
    }
    expect(await outcome(readBody(request([Buffer.from([0xff])]), true))).toMatchObject({
      error: badJson,
    });
    // The invalid byte within a valid JSON string would be accepted as U+FFFD
    // by a permissive UTF-8 decoder.
    expect(
      await outcome(
        readBody(request([Buffer.from('{"name":"'), Buffer.from([0xff]), Buffer.from('"}')]), true),
      ),
    ).toMatchObject({ error: badJson });
  });
  it("fails closed on body and media-type limits", async () => {
    expect(await outcome(readBody(request([]), false))).toEqual({ value: undefined });
    for (const length of ["0", "00"]) {
      expect(await outcome(readBody(request([], { "content-length": length }), false))).toEqual({
        value: undefined,
      });
    }
    for (const length of ["1", "0.0", "-0", " ", "", "not-a-number"]) {
      expect(
        await outcome(readBody(request([], { "content-length": length }), false)),
      ).toMatchObject({ error: unexpectedBody });
    }
    for (const encoding of ["chunked", ""]) {
      expect(
        await outcome(readBody(request([], { "transfer-encoding": encoding }), false)),
      ).toMatchObject({ error: unexpectedBody });
    }
    const wrongMedia = await outcome(readBody(request([], { "content-type": "text/plain" }), true));
    expect(wrongMedia).toMatchObject({ error: { statusCode: 415, code: "JSON_REQUIRED" } });
    const media = request([Buffer.from("{}")], {
      "content-type": "application/json; charset=utf-8",
    });
    expect(await outcome(readBody(media, true))).toEqual({ value: {} });
    const overLimit = await outcome(readBody(request([Buffer.alloc(8192), Buffer.alloc(1)]), true));
    expect(overLimit).toMatchObject({ error: { statusCode: 413, code: "LIMIT" } });
    for (const value of ["a".repeat(8190), "é".repeat(4095)]) {
      expect(await outcome(readBody(json(JSON.stringify(value)), true))).toEqual({ value });
      expect(await outcome(readBody(json(JSON.stringify(value + "x")), true))).toMatchObject({
        error: { statusCode: 413, code: "LIMIT" },
      });
    }
  });
  it("denies duplicate sensitive headers and query ambiguity", () => {
    for (const name of [
      "authorization",
      "idempotency-key",
      "content-type",
      "content-length",
      "transfer-encoding",
    ]) {
      for (const values of [[], ["a"]]) {
        expect(
          headerOutcome({ url: "/v1/session", headersDistinct: { [name]: values } }),
        ).toEqual({ accepted: true });
      }
      expect(
        headerOutcome({ url: "/v1/session", headersDistinct: { [name]: ["a", "b"] } }),
      ).toMatchObject({ error: badHeader });
    }
    for (const url of ["/v1/session?x=1", "/v1/session?"]) {
      expect(headerOutcome({ url, headersDistinct: {} })).toMatchObject({ error: badHeader });
    }
    expect(
      headerOutcome({
        url: "/v1/session",
        headersDistinct: {
          authorization: ["Bearer example"],
          "content-type": ["application/json"],
        },
      }),
    ).toEqual({ accepted: true });
  });
});
