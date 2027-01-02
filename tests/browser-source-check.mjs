// Validate the map against the actual normal web build. A zero-count synthetic
// V8 envelope tests mapping semantics only; it is NOT browser-execution evidence.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { buildBrowserMaps, remapBrowser, validateBrowserMap } from "./browser-source-coverage.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const files = readdirSync("apps/web/src").filter((name) => /\.tsx?$/.test(name));
const unitInventory = Object.fromEntries(
  files.map((name) => {
    const path = `apps/web/src/${name}`;
    return [path, { sha256: sha(readFileSync(path)) }];
  }),
);
const inventory = Object.fromEntries(
  readdirSync("apps/web/dist/assets")
    .filter((name) => /\.js$/.test(name))
    .map((name) => [name, sha(readFileSync(`apps/web/dist/assets/${name}`))]),
);
const builds = buildBrowserMaps(inventory, unitInventory);
const seen = new Set();
let excluded = 0;
for (const [name, build] of builds) {
  excluded += build.dependencies.size;
  const mapped = await remapBrowser(name, build, [
    {
      functionName: "",
      isBlockCoverage: true,
      ranges: [{ startOffset: 0, endOffset: build.code.length, count: 0 }],
    },
  ]);
  for (const [path, data] of mapped) {
    seen.add(path);
    assert.ok(Object.values(data.s).every((count) => count === 0));
    const source = build.originals.get(data.path);
    assert.ok(source && unitInventory[path]);
    const map = {
      version: 3,
      file: name,
      sources: [data.path],
      sourcesContent: ["altered source"],
    };
    assert.throws(
      () => validateBrowserMap(JSON.stringify(map), "/tmp/irrelevant.map", name, unitInventory),
      /source bytes differ/,
    );
    map.sources = ["/other/untrusted.ts"];
    assert.throws(
      () => validateBrowserMap(JSON.stringify(map), "/tmp/irrelevant.map", name, unitInventory),
      /Unexpected browser source mapping/,
    );
  }
}
assert.deepEqual([...seen].sort(), Object.keys(unitInventory).sort());
assert.ok(excluded > 0);
const name = Object.keys(inventory)[0];
assert.throws(
  () => buildBrowserMaps({ ...inventory, [name]: "0".repeat(64) }, unitInventory),
  /Local browser bundle differs/,
);
console.log(
  "PASS byte-identical hidden browser maps, exact tracked sources, no dependency credit or unexecuted credit",
);
