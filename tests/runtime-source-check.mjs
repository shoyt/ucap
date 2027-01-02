// Local real-process mapping regression: a child calls a compiled UCAP helper,
// then actual V8 ranges are mapped without ever deploying mapped output.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CanonicalRuntime, zeroFunctions } from "./canonical-runtime-coverage.mjs";
import {
  buildMaps,
  lineEvidence,
  mergeExact,
  remap,
  sourceLines,
  unionLines,
} from "./merge-runtime-coverage.mjs";

const path = "packages/core/dist/ci-event.js";
const code = readFileSync(path);
const inventory = { [path]: createHash("sha256").update(code).digest("hex") };
const builds = buildMaps(inventory);
assert.deepEqual(readFileSync(path), code);
const folder = mkdtempSync(join(tmpdir(), "ucap-map-probe-"));
try {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {freshCiEvent} from "${pathToFileURL(resolve(path)).href}"; if(!freshCiEvent(100,100))throw Error("probe")`,
    ],
    { env: { ...process.env, NODE_V8_COVERAGE: folder } },
  );
  const raw = JSON.parse(readFileSync(join(folder, readdirSync(folder)[0]), "utf8"));
  const actual = raw.result.find((item) => item.url === pathToFileURL(resolve(path)).href);
  assert.ok(actual);
  const mapped = await remap(path, builds.get(path), actual.functions);
  assert.ok(Object.values(mapped.s).some((n) => n > 0));
  assert.ok(Object.values(mapped.s).some((n) => n === 0));
  const zero = structuredClone(mapped);
  for (const key of Object.keys(zero.s)) zero.s[key] = 0;
  for (const key of Object.keys(zero.f)) zero.f[key] = 0;
  for (const key of Object.keys(zero.b)) zero.b[key] = zero.b[key].map(() => 0);
  const staticMap = await remap(path, builds.get(path), zeroFunctions(code.toString("utf8")));
  const original = "packages/core/src/ci-event.ts";
  const canonical = new CanonicalRuntime({ [original]: { sha256: builds.get(path).sourceSha256 } });
  canonical.register(original, staticMap, { kind: "backend", name: path, sha256: inventory[path] });
  assert.equal(canonical.report().summary.branches.covered, 0);
  canonical.observe(original, mapped, "first");
  const initial = canonical.report().summary;
  assert.ok(initial.statements.covered > 0 && initial.branches.covered > 0);
  canonical.observe(original, mapped, "second");
  assert.deepEqual(canonical.report().summary, initial);
  assert.throws(() => canonical.observe(original, mapped, "first"));
  const drifted = structuredClone(mapped);
  Object.values(drifted.statementMap)[0].start.line += 1;
  assert.throws(
    () => canonical.observe(original, drifted, "drift"),
    /Runtime executable map changed/,
  );
  const first = mergeExact(zero, mapped);
  assert.ok(first.statements.credited > 0);
  assert.equal(mergeExact(zero, mapped).statements.credited, 0);
  const partial = {
    path: original,
    statementMap: { 0: { start: { line: 1, column: 0 }, end: { line: 1, column: null } } },
    s: { 0: 0 },
    fnMap: {},
    f: {},
    branchMap: {},
    b: {},
  };
  const observed = structuredClone(partial);
  observed.s[0] = 1;
  assert.equal(mergeExact(partial, observed).statements.credited, 0);
  assert.equal(partial.s[0], 0);
  const observedLines = sourceLines(observed, 1);
  assert.equal(observedLines[1], 1);
  assert.equal(Object.keys(observedLines).length, 1);
  const lineMap = sourceLines(mapped, 1000);
  const union = unionLines({ 1: 0, 999: 0 }, lineMap);
  assert.equal(union[999], 0);
  assert.deepEqual(unionLines({ ...union }, lineMap), union);
  const report = lineEvidence(
    new Map([["sample", { unit: { 1: 1, 2: 0 }, runtime: { 2: 1, 3: 0 } }]]),
  );
  assert.deepEqual(report.summary, { total: 3, covered: 2, baselineTotal: 2, baselineCovered: 1 });
  const changed = structuredClone(mapped);
  const statement = Object.keys(changed.s).find((key) => changed.s[key] > 0);
  changed.statementMap[statement].start.line += 10000;
  changed.statementMap[statement].end.line += 10000;
  assert.ok(mergeExact(zero, changed).statements.unmatched > 0);
  assert.throws(() => sourceLines(changed, 1000));
  assert.equal(Object.keys(zero.s).length, Object.keys(mapped.s).length);
  console.log(
    "PASS exact compiled bytes, real process source mapping, no duplicate or unmatched credit",
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
