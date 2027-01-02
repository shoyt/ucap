// Test-only alternate browser bundle, never placed in the application image.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { instrument } from "../../tests/decision-inventory.mjs";

const [, , inventoryPath, outputDirectory, manifestPath] = process.argv;
assert.equal(process.argv.length, 5);
const web = fileURLToPath(new URL("./", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));
const out = resolve(outputDirectory);
assert.ok(outputDirectory && manifestPath);
assert.ok(
  relative(root, out).startsWith("../"),
  "Diagnostic build must be outside repository",
);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const raw = readFileSync(inventoryPath);
const inventory = JSON.parse(raw);
assert.equal(inventory.scope, "js-ts-syntactic-decision-inventory");
assert.equal(inventory.qualifies, false);
const transformed = {};
await build({
  root: web,
  configFile: false,
  plugins: [
    {
      name: "ucap-disposable-browser-decision-probe",
      enforce: "pre",
      transform(code, id) {
        const path = relative(root, id.split("?")[0]);
        if (!path.startsWith("apps/web/src/") || !Object.hasOwn(inventory.files, path)) return;
        const record = inventory.files[path];
        assert.equal(hash(code), record.sha256, "Diagnostic browser source changed");
        assert.equal(code.length, record.length);
        const changed = instrument(code, path, record.decisions);
        const result = { sourceSha256: record.sha256, transformedSha256: hash(changed) };
        if (Object.hasOwn(transformed, path)) assert.deepEqual(transformed[path], result);
        transformed[path] = result;
        return { code: changed, map: null };
      },
    },
  ],
  build: { outDir: out, emptyOutDir: true },
});
assert.ok(Object.keys(transformed).length > 0 && transformed["apps/web/src/main.tsx"]);
assert.deepEqual(readdirSync(out).sort(), ["assets", "index.html"]);
const names = readdirSync(join(out, "assets")).sort();
assert.ok(names.length > 0 && names.length <= 32);
const outputs = {};
for (const path of ["index.html", ...names.map((name) => `assets/${name}`)]) {
  assert.match(path, /^(index\.html|assets\/[a-zA-Z0-9_-]+\.(js|css))$/);
  const file = join(out, path);
  const metadata = lstatSync(file);
  assert.ok(metadata.isFile() && !metadata.isSymbolicLink() && metadata.size <= 8 * 1024 * 1024);
  outputs[path] = { sha256: hash(readFileSync(file)), bytes: metadata.size };
}
writeFileSync(
  manifestPath,
  `${JSON.stringify({
    scope: "test-only-browser-decision-build",
    qualifies: false,
    inventorySha256: hash(raw),
    transformed,
    outputs,
  })}\n`,
);
