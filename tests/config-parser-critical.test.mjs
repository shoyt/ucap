import { expect, it } from "vitest";
import { boundedJson } from "../evaluator/config.mjs";

function accepted(source) {
  let outcome;
  try {
    outcome = { ok: true, value: boundedJson(source) };
  } catch {
    outcome = { ok: false };
  }
  expect(outcome.ok).toBe(true);
  if (!outcome.ok) throw Error("Expected valid synthetic parser input");
  return outcome.value;
}

it("refuses decoded duplicates and malformed grammar without denying valid escaped keys", () => {
  const valid = { a: { x: 1 }, x: 2, escaped: { 'a"b': "\\", "a\\b": '["]' } };
  expect(accepted(JSON.stringify(valid))).toEqual(valid);
  for (const duplicate of [
    '{"a":1,"a":2}',
    '{"outer":{"a":1,"\\u0061":2}}',
    '{"a\\"b":1,"a\\u0022b":2}',
    '{"a\\\\b":1,"a\\u005cb":2}',
  ]) {
    expect(() => boundedJson(duplicate)).toThrow("Configuration duplicate key");
  }
  for (const bad of ["{", '["x",]', '{"a":1,}', '{"a":1 "b":2}', "1."]) {
    expect(() => boundedJson(bad)).toThrow();
  }
});

it("enforces independently specified exact depth and combined string and container token bounds", () => {
  const depth = (n) => "[".repeat(n) + "0" + "]".repeat(n);
  expect(accepted(depth(32))).toBeDefined();
  expect(() => boundedJson(depth(33))).toThrow("Configuration depth limit");
  const tokens = (n) => JSON.stringify(Array.from({ length: n }, () => "x"));
  expect(accepted(tokens(49999))).toHaveLength(49999);
  expect(() => boundedJson(tokens(50000))).toThrow("Configuration token limit");
  const mixed = (n) =>
    "[".repeat(32) + Array.from({ length: n }, () => '"x"').join(",") + "]".repeat(32);
  let deepest = accepted(mixed(49968));
  for (let index = 0; index < 31; index++) deepest = deepest[0];
  expect(deepest).toHaveLength(49968);
  expect(() => boundedJson(mixed(49969))).toThrow("Configuration token limit");
});

it("enforces the exact UTF-8 byte ceiling and rejects non-text input", () => {
  const ascii = "a".repeat(1048574);
  expect(accepted(JSON.stringify(ascii))).toHaveLength(ascii.length);
  expect(() => boundedJson(JSON.stringify(ascii + "a"))).toThrow("Configuration byte limit");
  const multibyte = "é".repeat(524287);
  expect(accepted(JSON.stringify(multibyte))).toHaveLength(multibyte.length);
  expect(() => boundedJson(JSON.stringify(multibyte + "é"))).toThrow("Configuration byte limit");
  for (const value of [null, [], {}, true, 7]) {
    expect(() => boundedJson(value)).toThrow("Configuration byte limit");
  }
});
