// Export only exact first-party source coverage and bounded test identities.
// Runs in the existing disposable workspace volume, read-only, network none.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = "/work";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function read(path, maximum) {
  const file = join(root, path);
  const info = lstatSync(file);
  assert.ok(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maximum);
  const bytes = readFileSync(file);
  assert.equal(bytes.length, info.size);
  return bytes;
}
const sources = {};
for (const name of ["core", "evidence"]) {
  const directory = `packages/${name}/src`;
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    assert.ok(entry.isFile() && /^[a-zA-Z0-9_-]+\.ts$/.test(entry.name));
    const path = `${directory}/${entry.name}`;
    sources[path] = hash(read(path, 1048576));
  }
}
const raw = JSON.parse(read("evidence-db-coverage/coverage-final.json", 8 * 1024 * 1024));
const coverage = {};
for (const [name, data] of Object.entries(raw)) {
  assert.ok(name.startsWith("/work/"));
  const path = name.slice(6);
  assert.ok(Object.hasOwn(sources, path) && !Object.hasOwn(coverage, path));
  assert.equal(data.path, name);
  coverage[path] = data;
}
assert.deepEqual(Object.keys(coverage).sort(), Object.keys(sources).sort());
const report = JSON.parse(read("evidence-db-tests.json", 1048576));
assert.equal(report.success, true);
assert.ok(report.numTotalTests > 0 && report.numPassedTests === report.numTotalTests);
for (const field of ["numFailedTests", "numPendingTests", "numTodoTests"]) {
  assert.equal(report[field], 0);
}
const tests = {};
for (const file of report.testResults) {
  const name = file.name.replace(/^\/work\//, "");
  assert.ok(["tests/evidence-pg.test.ts", "tests/evidence.test.ts"].includes(name));
  assert.ok(!Object.hasOwn(tests, name));
  assert.ok(file.assertionResults.every((test) => test.status === "passed"));
  tests[name] = file.assertionResults.map((test) => test.title).sort();
  assert.equal(new Set(tests[name]).size, tests[name].length);
}
assert.equal(Object.values(tests).flat().length, report.numTotalTests);
const materials = Object.fromEntries(
  [
    "package-lock.json",
    "vitest.coverage.config.ts",
    "tests/evidence-db-coverage-export.mjs",
    "tests/evidence.test.ts",
    "tests/evidence-pg.test.ts",
    "scripts/check-evidence.sh",
  ].map((path) => [path, hash(read(path, 4 * 1024 * 1024))]),
);
console.log(
  JSON.stringify({
    scope: "disposable-postgresql-evidence-source-v8",
    qualifies: false,
    materials,
    sources,
    tests,
    coverage,
  }),
);
