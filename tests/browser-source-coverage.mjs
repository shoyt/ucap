// Map only browser-observed exact production bundles into tracked web source.
// Source maps are built in a private disposable directory and never served.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import convert from "ast-v8-to-istanbul";
import { parseAstAsync } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pathName = (path) => relative(root, path).split("\\").join("/");
const firstParty = (path) => /^apps\/web\/src\/[a-zA-Z0-9_-]+\.tsx?$/.test(path);
const dependency = (path) => path.startsWith("node_modules/");
const bundleName = (name) => /^[a-zA-Z0-9_-]+\.js$/.test(name);

export function validateBrowserMap(raw, mapPath, name, unitInventory) {
  const map = JSON.parse(raw);
  assert.equal(map.version, 3);
  assert.equal(map.file, name);
  assert.ok(!map.sourceRoot && Array.isArray(map.sources) && Array.isArray(map.sourcesContent));
  assert.equal(map.sources.length, map.sourcesContent.length);
  const originals = new Map();
  const dependencies = new Set();
  const sources = new Set();
  map.sources = map.sources.map((source, index) => {
    assert.ok(typeof source === "string" && !source.includes("\\") && !source.includes("\0"));
    const path = resolve(dirname(mapPath), source);
    const relativePath = pathName(path);
    assert.ok(
      firstParty(relativePath) || dependency(relativePath),
      "Unexpected browser source mapping",
    );
    assert.ok(!sources.has(path), "Duplicate browser source mapping");
    sources.add(path);
    if (firstParty(relativePath)) {
      const bytes = readFileSync(path);
      const sha256 = hash(bytes);
      assert.equal(
        bytes.toString("utf8"),
        map.sourcesContent[index],
        "Browser source bytes differ",
      );
      assert.equal(
        unitInventory[relativePath]?.sha256,
        sha256,
        "Browser source not in unit inventory",
      );
      originals.set(path, { relativePath, sha256 });
    } else {
      dependencies.add(path);
    }
    return pathToFileURL(path).href;
  });
  map.sourceRoot = "";
  return { map, originals, dependencies, mapSha256: hash(raw) };
}

export function buildBrowserMaps(inventory, unitInventory) {
  const expected = Object.keys(inventory).sort();
  assert.ok(expected.length > 0 && expected.length <= 32 && expected.every(bundleName));
  const normalDir = join(root, "apps/web/dist/assets");
  assert.deepEqual(readdirSync(normalDir).filter(bundleName).sort(), expected);
  const workspace = join(root, ".local");
  mkdirSync(workspace, { recursive: true });
  const output = mkdtempSync(join(workspace, "browser-source-"));
  try {
    execFileSync(
      join(root, "node_modules/.bin/vite"),
      ["build", "--sourcemap", "hidden", "--outDir", output],
      { cwd: join(root, "apps/web"), stdio: "pipe" },
    );
    const mappedDir = join(output, "assets");
    assert.deepEqual(readdirSync(mappedDir).filter(bundleName).sort(), expected);
    return new Map(
      expected.map((name) => {
        const normal = readFileSync(join(normalDir, name));
        const mapped = readFileSync(join(mappedDir, name));
        assert.equal(
          hash(normal),
          inventory[name],
          "Local browser bundle differs from observed build",
        );
        assert.deepEqual(mapped, normal, "Hidden-source-map build differs from ordinary bundle");
        const mapPath = join(mappedDir, name + ".map");
        return [
          name,
          {
            code: normal.toString("utf8"),
            ...validateBrowserMap(readFileSync(mapPath), mapPath, name, unitInventory),
            compiledSha256: inventory[name],
          },
        ];
      }),
    );
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

export async function remapBrowser(name, build, functions) {
  const coverage = await convert({
    code: build.code,
    sourceMap: build.map,
    ast: await parseAstAsync(build.code),
    coverage: { url: pathToFileURL(join(root, "apps/web/dist/assets", name)).href, functions },
  });
  const result = new Map();
  for (const mapped of Object.values(coverage)) {
    const source = resolve(mapped.path);
    const original = build.originals.get(source);
    if (!original) {
      assert.ok(build.dependencies.has(source), "Unexpected browser coverage source");
      continue;
    }
    assert.ok(!result.has(original.relativePath), "Duplicate mapped browser coverage");
    result.set(original.relativePath, mapped);
  }
  return result;
}

export function browserMapEvidence(builds) {
  return Object.fromEntries(
    [...builds].map(([name, build]) => [
      name,
      {
        compiledSha256: build.compiledSha256,
        mapSha256: build.mapSha256,
        firstPartySources: Object.fromEntries(
          [...build.originals.values()].map(({ relativePath, sha256 }) => [relativePath, sha256]),
        ),
        dependencySourcesExcluded: build.dependencies.size,
      },
    ]),
  );
}
