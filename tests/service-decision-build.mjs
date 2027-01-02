// Derive and identify an alternate source-transformed execution before any
// diagnostic project is started. Ordinary images and dist files stay intact.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { instrument } from "./decision-inventory.mjs";

const [, , inventoryPath, manifestPath, overridePath, codePath] = process.argv;
assert.equal(process.argv.length, 6);
const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inventoryRaw = readFileSync(inventoryPath);
const inventory = JSON.parse(inventoryRaw);
assert.equal(inventory.scope, "js-ts-syntactic-decision-inventory");
assert.equal(inventory.qualifies, false);
const files = {};
const code = {};
for (const [path, data] of Object.entries(inventory.files)) {
  if (!/^(apps\/(api|worker)|packages\/[a-z-]+)\/src\/[a-zA-Z0-9_-]+\.ts$/.test(path)) {
    continue;
  }
  const dist = path.replace("/src/", "/dist/").replace(/\.ts$/, ".js");
  for (const file of [path, dist]) {
    const stat = lstatSync(join(root, file));
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024);
  }
  const source = readFileSync(join(root, path), "utf8");
  assert.equal(hash(source), data.sha256);
  assert.equal(source.length, data.length);
  const decisions = data.decisions.filter((row) => row.mode !== null);
  const alternate = instrument(source, path, decisions);
  const compiled = stripTypeScriptTypes(alternate, { mode: "transform" });
  code[dist] = compiled;
  files[path] = {
    dist,
    sourceSha256: data.sha256,
    sourceLength: data.length,
    ordinarySha256: hash(readFileSync(join(root, dist))),
    instrumentedSourceSha256: hash(alternate),
    compiledSha256: hash(compiled),
    decisions,
  };
}
assert.ok(files["apps/api/src/main.ts"] && files["apps/worker/src/main.ts"]);
const preload = readFileSync(join(root, "tests/service-decision-preload.mjs"), "utf8");
const manifest = {
  scope: "test-only-service-decision-build",
  qualifies: false,
  inventorySha256: hash(inventoryRaw),
  probeSha256: hash(preload),
  instrumenterSha256: hash(readFileSync(join(root, "tests/decision-inventory.mjs"))),
  nodeVersion: process.version,
  files,
};
const raw = JSON.stringify(manifest) + "\n";
assert.ok(Buffer.byteLength(raw) <= 1024 * 1024);
const packed = gzipSync(raw).toString("base64");
const call = "\ninstall(" + JSON.stringify(packed) + ", (" + instrument.toString() + "));\n";
const encoded = Buffer.from(preload + call).toString("base64");
const directive = `--import=data:text/javascript;base64,${encoded}`;
assert.ok(Buffer.byteLength(directive) <= 112 * 1024, "Diagnostic preload exceeds argument bound");
const override = {
  services: {
    api: { environment: { NODE_OPTIONS: directive } },
    worker: { environment: { NODE_OPTIONS: directive } },
  },
};
writeFileSync(manifestPath, raw, { flag: "wx", mode: 0o600 });
writeFileSync(overridePath, `${JSON.stringify(override)}\n`, { flag: "wx", mode: 0o600 });
writeFileSync(codePath, `${JSON.stringify(code)}\n`, { flag: "wx", mode: 0o600 });
console.log("PASS source-bound alternate service build without rewriting ordinary images");
