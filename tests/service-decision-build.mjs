// Derive and identify an alternate source-transformed execution before any
// diagnostic project is started. Ordinary images and dist files stay intact.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
const alternateSources = {};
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
  alternateSources[path] = alternate;
  files[path] = {
    dist,
    sourceSha256: data.sha256,
    sourceLength: data.length,
    ordinarySha256: hash(readFileSync(join(root, dist))),
    instrumentedSourceSha256: hash(alternate),
    decisions,
  };
}
assert.ok(files["apps/api/src/main.ts"] && files["apps/worker/src/main.ts"]);
// The pinned Node 26 runtime provides only erasable type stripping. Use the
// already pinned production TypeScript compiler in two throwaway source trees.
// The probes deliberately prevent some compile-time type narrowing, so only
// this alternate verification build skips type checking. The ordinary strict
// build remains mandatory and no original source/output file is rewritten.
const compiler = join(root, "node_modules/.bin/tsc");
const compilerVersion = spawnSync(compiler, ["--version"], {
  encoding: "utf8",
  timeout: 10000,
  maxBuffer: 65536,
});
const metadata = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const pinned = metadata.devDependencies.typescript;
assert.equal(compilerVersion.status, 0);
assert.equal(compilerVersion.stdout.trim(), `Version ${pinned}`);
const options = {
  ...JSON.parse(readFileSync(join(root, "tsconfig.base.json"), "utf8")).compilerOptions,
  composite: false,
  declaration: false,
  noCheck: true,
  rootDir: ".",
  outDir: "out",
};
function compile() {
  const directory = mkdtempSync(join(tmpdir(), "ucap-service-probe-"));
  try {
    symlinkSync(join(root, "node_modules"), join(directory, "node_modules"), "dir");
    writeFileSync(join(directory, "package.json"), '{"private":true,"type":"module"}\n');
    writeFileSync(
      join(directory, "tsconfig.json"),
      JSON.stringify({ compilerOptions: options, files: Object.keys(alternateSources) }),
    );
    for (const [path, alternate] of Object.entries(alternateSources)) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), alternate);
    }
    const result = spawnSync(compiler, ["--project", "tsconfig.json"], {
      cwd: directory,
      encoding: "utf8",
      timeout: 90000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(result.status, 0, "Disposable alternate TypeScript compile refused");
    const output = {};
    for (const [path, entry] of Object.entries(files)) {
      const file = join(directory, "out", path.replace(/\.ts$/, ".js"));
      const stat = lstatSync(file);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024);
      output[entry.dist] = readFileSync(file, "utf8");
    }
    return output;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const code = compile();
assert.deepEqual(compile(), code, "Alternate TypeScript output was not reproducible");
for (const row of Object.values(files)) row.compiledSha256 = hash(code[row.dist]);
const codeRaw = `${JSON.stringify(code)}\n`;
assert.ok(Buffer.byteLength(codeRaw) <= 4 * 1024 * 1024);
const preload = readFileSync(join(root, "tests/service-decision-preload.mjs"), "utf8");
const manifest = {
  scope: "test-only-service-decision-build",
  qualifies: false,
  inventorySha256: hash(inventoryRaw),
  probeSha256: hash(preload),
  instrumenterSha256: hash(readFileSync(join(root, "tests/decision-inventory.mjs"))),
  nodeVersion: process.version,
  compilerVersion: pinned,
  compilerOptions: options,
  codeSha256: hash(codeRaw),
  reproducible: true,
  files,
};
const raw = JSON.stringify(manifest) + "\n";
assert.ok(Buffer.byteLength(raw) <= 1024 * 1024);
// All payload bytes are public repository sources or compiler output. Split
// the compressed value below each Linux per-variable execve limit. No mount,
// credential, role, networking or production image change is introduced.
const packed = gzipSync(JSON.stringify({ manifest: raw, code: codeRaw })).toString("base64");
const parts = packed.match(/.{1,49152}/g);
assert.ok(parts && parts.length <= 16);
const call = `\ninstall((${instrument.toString()}));\n`;
const encoded = Buffer.from(preload + call).toString("base64");
const directive = `--import=data:text/javascript;base64,${encoded}`;
assert.ok(Buffer.byteLength(directive) <= 32 * 1024);
const environment = {
  NODE_OPTIONS: directive,
  UCAP_DECISION_PARTS: String(parts.length),
  ...Object.fromEntries(parts.map((part, index) => [`UCAP_DECISION_${index}`, part])),
};
const override = {
  services: { api: { environment }, worker: { environment } },
};
writeFileSync(manifestPath, raw, { flag: "wx", mode: 0o600 });
writeFileSync(overridePath, `${JSON.stringify(override)}\n`, { flag: "wx", mode: 0o600 });
writeFileSync(codePath, codeRaw, { flag: "wx", mode: 0o600 });
console.log("PASS source-bound alternate service build without rewriting ordinary images");
