// Test-only inspector in the existing evaluator process. No socket, new file,
// mount, environment, target content, or additional runtime permissions.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = "/app";
assert.equal(process.argv[1], ROOT + "/evaluate.mjs");
const sources = Object.fromEntries(
  ["evaluate.mjs", "config.mjs", "static.mjs"].map((name) => {
    const file = ROOT + "/" + name;
    const code = readFileSync(file);
    return [
      name,
      {
        sha256: createHash("sha256").update(code).digest("hex"),
        length: code.toString("utf8").length,
      },
    ];
  }),
);
const urls = new Set(Object.keys(sources).map((name) => pathToFileURL(ROOT + "/" + name).href));
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
process.once("beforeExit", async () => {
  try {
    const result = (await session.post("Profiler.takePreciseCoverage")).result
      .filter((entry) => urls.has(entry.url))
      .map(({ url, functions }) => ({ url, functions }));
    await session.post("Profiler.stopPreciseCoverage");
    session.disconnect();
    assert.equal(result.length, urls.size);
    const blob = gzipSync(Buffer.from(JSON.stringify({ sources, result }))).toString("base64");
    const frame = "UCAP_EVALUATOR_COVERAGE_1:" + blob + "\n";
    assert.ok(Buffer.byteLength(frame) <= 8192);
    process.stderr.write(frame);
  } catch {
    process.stderr.write("Evaluator coverage capture refused\n");
    process.exitCode = 1;
  }
});
