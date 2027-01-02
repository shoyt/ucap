// Test-only probes count edge admissions; never store runtime values.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const input = readFileSync(process.env.UCAP_DECISION_INVENTORY);
const catalog = JSON.parse(input);
const definitions = new Map();
for (const [path, record] of Object.entries(catalog.files)) {
  for (const row of record.decisions) {
    if (row.mode) definitions.set(`${path}\0${row.id}`, row);
  }
}
const observed = new Map();
Object.defineProperty(globalThis, "__ucapDecisionProbe", {
  configurable: true,
  value(path, id, mode, value) {
    const key = `${path}\0${id}`;
    const row = definitions.get(key);
    assert.ok(row && row.mode === mode);
    const edge =
      mode === "boolean"
        ? value
          ? "true"
          : "false"
        : value === null || value === undefined
          ? "nullish"
          : "present";
    if (!observed.has(key)) {
      observed.set(key, { path, id, counts: Object.fromEntries(row.edges.map((e) => [e, 0])) });
    }
    const counts = observed.get(key).counts;
    assert.ok(Number.isSafeInteger(++counts[edge]));
    return value;
  },
});
afterAll(() => {
  const file = expect.getState().testPath;
  assert.ok(typeof file === "string");
  const suite = relative(root, file);
  assert.match(suite, /^tests\/[a-zA-Z0-9_./-]+\.test\.(ts|tsx|mjs|js)$/);
  assert.ok(!suite.split("/").some((part) => !part || part === "." || part === ".."));
  const report = {
    suite,
    sourceSha256: hash(readFileSync(file)),
    inventorySha256: hash(input),
    rows: [...observed.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id),
    ),
  };
  writeFileSync(
    join(process.env.UCAP_DECISION_TRACES, `${hash(suite)}.json`),
    JSON.stringify(report),
    { mode: 0o600, flag: "wx" },
  );
});
