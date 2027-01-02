// This executes only fixed, synthetic language fixtures, not repository targets.
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { instrument, inventorySource } from "./decision-inventory.mjs";

const example = `
type Hidden<T> = T extends string ? 1 : 0;
function check(x = 1, { y = 2 } = {}) {
  let a = x ?? y;
  a &&= y;
  a ||= x;
  a ??= y;
  const k = a?.toString?.();
  if (x && y) a = y;
  for (let i = 0; i < 1; i++) {}
  while (false) {}
  do {} while (false);
  for (const i of []) {}
  for (const key in {}) {}
  switch (a) { case 1: break; default: break; }
  return x ? y : a;
}
`;
const rows = inventorySource("fixture.ts", example);
const counts = {};
for (const row of rows) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
assert.deepEqual(counts, {
  and: 1,
  "and-assignment": 1,
  conditional: 1,
  default: 3,
  do: 1,
  for: 1,
  "for-in": 1,
  "for-of": 1,
  if: 1,
  nullish: 1,
  "nullish-assignment": 1,
  optional: 2,
  "or-assignment": 1,
  switch: 1,
  while: 1,
});
assert.equal(rows.filter((row) => row.mode).length, 8);
assert.ok(rows.every((row) => row.start <= row.anchorStart && row.anchorEnd <= row.end));
assert.throws(() => inventorySource("invalid.ts", "if ("));
assert.deepEqual(inventorySource("empty-switch.js", "switch (x) {}")[0].edges, ["no-match"]);

const code = `
function evaluate(x, y) {
  const log = [];
  function note(v) { log.push(v); return v; }
  if (note(x) && note(y)) log.push("then"); else log.push("else");
  const a = note(x) || note(y);
  const b = note(x) ?? note(y);
  const c = x ? y : x;
  for (let i = 0; i < 2; i++) log.push(i);
  return [log, a, b, c];
}
JSON.stringify([evaluate(0, 2), evaluate(1, 2), evaluate(null, 3), evaluate(1, 0)]);
`;
const instrumentedRows = inventorySource("fixture.js", code);
const seen = new Map();
const actual = runInNewContext(instrument(code, "fixture.js", instrumentedRows), {
  __ucapDecisionProbe(path, id, mode, value) {
    assert.equal(path, "fixture.js");
    assert.ok(instrumentedRows.some((row) => row.id === id && row.mode === mode));
    const edge =
      mode === "boolean"
        ? value
          ? "true"
          : "false"
        : value === null || value === undefined
          ? "nullish"
          : "present";
    if (!seen.has(id)) seen.set(id, new Set());
    seen.get(id).add(edge);
    return value;
  },
});
assert.equal(actual, runInNewContext(code));
for (const row of instrumentedRows) {
  assert.deepEqual([...seen.get(row.id)].sort(), [...row.edges].sort());
}
// Both optional outcomes must be real reached decisions. The outer member
// of a continued optional chain and the member-call edge remain unsupported.
const optional = `
"use strict";
function evaluate(obj, callback) {
  const log = [];
  function note(value) { log.push(value); return value; }
  const method = obj?.method?.(note("method argument"));
  const nested = obj?.inner?.value;
  const computed = obj?.[note("marker")];
  const called = callback?.(note("callback argument"));
  return [method, nested, computed, called, log];
}
let reads = 0;
const target = {
  marker: "receiver",
  inner: { value: 7 },
  get method() { reads++; return function (x) { return this.marker + x; }; },
};
function callback(x) { return [this === undefined, x]; }
JSON.stringify([
  evaluate(target, callback),
  evaluate(null, undefined),
  evaluate({ method: null, inner: null }, callback),
  reads,
]);
`;
const optionalRows = inventorySource("optional.js", optional);
assert.equal(optionalRows.length, 6);
assert.equal(optionalRows.filter((row) => row.mode === "nullish").length, 4);
assert.equal(optionalRows.filter((row) => row.mode === null).length, 2);
const optionalSeen = new Map();
const optionalResult = runInNewContext(instrument(optional, "optional.js", optionalRows), {
  __ucapDecisionProbe(path, id, mode, value) {
    assert.equal(path, "optional.js");
    assert.ok(optionalRows.some((row) => row.id === id && row.mode === "nullish"));
    assert.equal(mode, "nullish");
    if (!optionalSeen.has(id)) optionalSeen.set(id, new Set());
    optionalSeen.get(id).add(value === null || value === undefined ? "nullish" : "present");
    return value;
  },
});
assert.equal(optionalResult, runInNewContext(optional));
for (const row of optionalRows) {
  if (row.mode === null) assert.equal(optionalSeen.has(row.id), false);
  else assert.deepEqual([...optionalSeen.get(row.id)].sort(), [...row.edges].sort());
}
assert.throws(() => instrument("__ucapDecisionProbe", "fixture.js", []));
console.log("PASS independent syntactic inventory and nested expression instrumentation fixture");
