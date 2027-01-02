// Source reconciliation for trusted disposable runtime reports.
// Transitive converter/parser versions are pinned by the existing lockfile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCoverageMap, createFileCoverage } from "@vitest/istanbul-lib-coverage";
import convert from "ast-v8-to-istanbul";
import { parseAstAsync } from "vite";
import { browserMapEvidence, buildBrowserMaps, remapBrowser } from "./browser-source-coverage.mjs";
import { CanonicalRuntime, zeroFunctions } from "./canonical-runtime-coverage.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const location = (loc) => {
  if (!loc) return null;
  const coordinates = [loc.start?.line, loc.start?.column, loc.end?.line, loc.end?.column];
  return coordinates.every(Number.isSafeInteger) ? JSON.stringify(coordinates) : null;
};
const exactKey = (...locations) => (locations.includes(null) ? null : JSON.stringify(locations));
const sourcePath = (path) => relative(root, resolve(path)).split("\\").join("/");
const validSource = (path) =>
  /^(?:apps\/(?:api|worker)|packages\/[a-z-]+)\/src\/[a-zA-Z0-9_-]+\.ts$/.test(path);
const validBuild = (path) =>
  /^(?:apps\/(?:api|worker)|packages\/[a-z-]+)\/dist\/[a-zA-Z0-9_-]+\.js$/.test(path);

// Build maps using the *same pinned compiler*. Verify the stripped mapped
// output is exactly the code identified by the independently captured hash.
// The mapped build is never deployed or substituted for the normal build.
export function buildMaps(inventory) {
  const normal = new Map();
  for (const [path, digest] of Object.entries(inventory)) {
    assert.ok(validBuild(path));
    const original = readFileSync(join(root, path), "utf8");
    assert.equal(hash(original), digest, "Local compiled inventory drift");
    normal.set(path, original);
  }
  const builds = new Map();
  const compiler = join(root, "node_modules/.bin/tsc");
  try {
    execFileSync(compiler, ["-b", "--force", "--sourceMap"], { cwd: root, stdio: "pipe" });
    for (const [path, original] of normal) {
      const full = join(root, path);
      const mapped = readFileSync(full, "utf8");
      const code = mapped.replace(/\/\/# sourceMappingURL=[^\r\n]+\r?\n?$/, "");
      assert.equal(original, code, "Source-mapped build is not byte-identical");
      const raw = readFileSync(`${full}.map`, "utf8");
      const map = JSON.parse(raw);
      assert.equal(map.version, 3);
      assert.equal(map.sources.length, 1);
      const source = resolve(dirname(full), map.sourceRoot ?? "", map.sources[0]);
      assert.ok(validSource(sourcePath(source)));
      assert.equal(sourcePath(source), path.replace("/dist/", "/src/").replace(/\.js$/, ".ts"));
      const sourceCode = readFileSync(source, "utf8");
      map.sources = [pathToFileURL(source).href];
      map.sourceRoot = "";
      map.sourcesContent = [sourceCode];
      builds.set(path, { code, map, source, sourceSha256: hash(sourceCode), mapSha256: hash(raw) });
    }
  } finally {
    execFileSync(compiler, ["-b", "--force"], { cwd: root, stdio: "pipe" });
    for (const [path, original] of normal)
      assert.equal(readFileSync(join(root, path), "utf8"), original, "Normal build not restored");
  }
  return builds;
}

export async function remap(path, build, functions) {
  const coverage = await convert({
    code: build.code,
    sourceMap: build.map,
    ast: await parseAstAsync(build.code),
    coverage: { url: pathToFileURL(join(root, path)).href, functions },
  });
  // No generated, dependency, virtual or unexpected original file is credited.
  const values = Object.values(coverage);
  assert.ok(values.length === 1 && resolve(values[0].path) === build.source);
  return values[0];
}

function entries(data, metric) {
  if (metric === "statements")
    return Object.entries(data.statementMap).map(([id, loc]) => ({
      key: location(loc),
      count: data.s[id],
      update: (count) => {
        data.s[id] = count;
      },
    }));
  if (metric === "functions")
    return Object.entries(data.fnMap).map(([id, fn]) => ({
      key: exactKey(location(fn.decl), location(fn.loc)),
      count: data.f[id],
      update: (count) => {
        data.f[id] = count;
      },
    }));
  return Object.entries(data.branchMap).flatMap(([id, branch]) =>
    branch.locations.map((loc, index) => ({
      key: exactKey(branch.type, location(branch.loc), location(loc)),
      count: data.b[id][index],
      update: (count) => {
        data.b[id][index] = count;
      },
    })),
  );
}
function unique(records) {
  const map = new Map();
  for (const record of records) {
    if (record.key !== null) map.set(record.key, map.has(record.key) ? null : record);
  }
  return map;
}
export function mergeExact(unit, runtime) {
  const outcome = {};
  for (const metric of ["statements", "functions", "branches"]) {
    const target = unique(entries(unit, metric));
    const source = unique(entries(runtime, metric));
    let credited = 0,
      unmatched = 0,
      matched = 0;
    for (const [key, record] of source) {
      if (!record || !(record.count > 0)) continue;
      const hit = target.get(key);
      if (!hit) {
        unmatched++;
        continue;
      }
      matched++;
      if (hit.count === 0) {
        hit.update(record.count);
        credited++;
      }
    }
    outcome[metric] = {
      matched,
      credited,
      unmatched,
      ambiguousRuntime: [...source.values()].filter((item) => item === null).length,
      ambiguousBaseline: [...target.values()].filter((item) => item === null).length,
    };
  }
  return outcome;
}

// A line is a source statement start, not a branch or a distinct statement.
// Different transforms can split a statement differently. Compare line numbers
// only after both reports bind to identical source bytes; retain the union of
// their executable-line denominators, including newly observed uncovered lines.
export function sourceLines(data, maxLine) {
  const result = createFileCoverage(data).getLineCoverage();
  for (const [line, count] of Object.entries(result)) {
    assert.ok(Number.isSafeInteger(Number(line)) && Number(line) >= 1 && Number(line) <= maxLine);
    assert.ok(Number.isSafeInteger(count) && count >= 0);
  }
  return result;
}

export function unionLines(target, source) {
  for (const [line, count] of Object.entries(source))
    target[line] = Math.max(target[line] ?? 0, count);
  return target;
}

export function lineEvidence(files) {
  const summary = { total: 0, covered: 0, baselineTotal: 0, baselineCovered: 0 };
  const evidence = {};
  for (const [path, file] of files) {
    const union = unionLines({ ...file.unit }, file.runtime);
    const total = Object.keys(union).length;
    const covered = Object.values(union).filter((n) => n > 0).length;
    const baselineTotal = Object.keys(file.unit).length;
    const baselineCovered = Object.values(file.unit).filter((n) => n > 0).length;
    summary.total += total;
    summary.covered += covered;
    summary.baselineTotal += baselineTotal;
    summary.baselineCovered += baselineCovered;
    evidence[path] = { ...file, union, total, covered, baselineTotal, baselineCovered };
  }
  return {
    scope: "exact-source-executable-line-union",
    qualifies: false,
    summary,
    files: evidence,
  };
}

async function main(folder) {
  const unit = json(join(folder, "coverage-vitest/coverage-final.json"));
  const unitInventory = json(join(folder, "coverage-vitest-inventory.json")).files;
  const report = new Map(Object.values(unit).map((data) => [sourcePath(data.path), data]));
  assert.equal(report.size, Object.keys(unitInventory).length, "Unit inventory mismatch");
  for (const [path, data] of report) {
    assert.equal(unitInventory[path]?.sha256, hash(readFileSync(join(root, path))));
    assert.equal(sourcePath(data.path), path);
  }
  const baseline = createCoverageMap(unit).getCoverageSummary().data;
  const canonical = new CanonicalRuntime(unitInventory);
  const lines = new Map(
    [...report].map(([path, data]) => {
      const maxLine = readFileSync(join(root, path), "utf8").split("\n").length;
      return [
        path,
        {
          sha256: unitInventory[path].sha256,
          maxLine,
          unit: sourceLines(data, maxLine),
          runtime: {},
        },
      ];
    }),
  );
  const phases = ["before-rotation", "before-restore", "final"];
  const snapshots = ["system", "access"].flatMap((suite) =>
    phases.map((phase) => {
      const snapshot = json(join(folder, `runtime-coverage-${suite}-${phase}.json`));
      assert.equal(snapshot.scope, "disposable-real-process-raw-v8");
      assert.equal(snapshot.qualifies, false);
      assert.equal(snapshot.phase, phase);
      assert.deepEqual(Object.keys(snapshot.services).sort(), ["api", "worker"]);
      return { ...snapshot, suite };
    }),
  );
  const inventory = snapshots[0].compiledInventory;
  const builds = buildMaps(inventory);
  for (const [path, build] of builds) {
    const zero = await remap(path, build, zeroFunctions(build.code));
    canonical.register(sourcePath(build.source), zero, {
      kind: "backend",
      name: path,
      sha256: inventory[path],
    });
  }
  const reconciliations = [];
  const cachedMaps = new Map();
  const observedChildren = new Set();
  const childEntries = new Set(
    ["claim", "finish", "heartbeat", "runner-status", "health"].map(
      (name) => `apps/worker/dist/${name}.js`,
    ),
  );
  const seenChildEntries = { system: new Set(), access: new Set() };
  async function mergeBackend(snapshot, service, path, record, observation, child = null) {
    const build = builds.get(path);
    assert.ok(build);
    assert.equal(record.sha256, inventory[path]);
    // Reuse identical raw range maps only; never approximate or combine counts.
    const key = `${path}:${hash(JSON.stringify(record.functions))}`;
    let mapped = cachedMaps.get(key);
    if (!mapped) {
      mapped = await remap(path, build, record.functions);
      cachedMaps.set(key, mapped);
    }
    const original = sourcePath(mapped.path);
    canonical.observe(original, mapped, observation);
    assert.equal(unitInventory[original].sha256, build.sourceSha256, "Source hash drift");
    const unitFile = report.get(original);
    assert.ok(unitFile);
    const lineFile = lines.get(original);
    unionLines(lineFile.runtime, sourceLines(mapped, lineFile.maxLine));
    const result = mergeExact(unitFile, mapped);
    reconciliations.push({
      suite: snapshot.suite,
      service,
      phase: snapshot.phase,
      source: original,
      ...(child ? { child } : {}),
      ...result,
    });
  }
  for (const snapshot of snapshots) {
    assert.deepEqual(snapshot.compiledInventory, inventory);
    assert.deepEqual(
      snapshot.compiledLengths,
      Object.fromEntries([...builds].map(([path, build]) => [path, build.code.length])),
    );
    for (const [service, result] of Object.entries(snapshot.services))
      for (const [path, record] of Object.entries(result.scripts))
        await mergeBackend(
          snapshot,
          service,
          path,
          record,
          `${snapshot.suite}:${snapshot.phase}:${service}`,
        );
    const children = snapshot.children;
    assert.ok(
      children && Number.isSafeInteger(children.captureCount) && children.captureCount >= 0,
    );
    let count = 0;
    for (const group of children.groups) {
      assert.ok(
        group.captures.length &&
          childEntries.has(group.entrypoint) &&
          group.scripts[group.entrypoint],
      );
      seenChildEntries[snapshot.suite].add(group.entrypoint);
      for (const id of group.captures) {
        assert.ok(
          /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) &&
            !observedChildren.has(id),
        );
        observedChildren.add(id);
        count++;
      }
      const observation = `${snapshot.suite}:${snapshot.phase}:child:${group.captures[0]}`;
      for (const [path, record] of Object.entries(group.scripts))
        await mergeBackend(snapshot, "worker-child", path, record, observation, {
          entrypoint: group.entrypoint,
          capture: group.captures[0],
          occurrences: group.captures.length,
        });
    }
    assert.equal(count, children.captureCount);
  }
  for (const suite of ["system", "access"]) {
    const required = [
      "claim",
      "finish",
      "health",
      suite === "system" ? "runner-status" : "heartbeat",
    ];
    assert.ok(
      required.every((name) => seenChildEntries[suite].has(`apps/worker/dist/${name}.js`)),
      "Missing actual worker child entrypoint",
    );
  }
  for (const phase of ["mapped", "hostname-mismatch", "outage-recovery"]) {
    const snapshot = json(join(folder, `directory-coverage-${phase}.json`));
    assert.equal(snapshot.scope, "disposable-directory-api-raw-v8");
    assert.equal(snapshot.qualifies, false);
    assert.equal(snapshot.phase, phase);
    assert.deepEqual(snapshot.compiledInventory, inventory);
    assert.deepEqual(
      snapshot.compiledLengths,
      Object.fromEntries([...builds].map(([path, build]) => [path, build.code.length])),
    );
    for (const [path, record] of Object.entries(snapshot.service.scripts))
      await mergeBackend(
        { suite: "directory", phase },
        "api",
        path,
        record,
        `directory:${phase}:api`,
      );
  }
  const browserSnapshots = ["system", "access"].map((suite) => {
    const snapshot = json(join(folder, `browser-coverage-${suite}.json`));
    assert.equal(snapshot.scope, "disposable-chromium-raw-v8");
    assert.equal(snapshot.qualifies, false);
    assert.equal(snapshot.suite, suite);
    return snapshot;
  });
  const browserInventory = browserSnapshots[0].bundleInventory;
  const browserBuilds = buildBrowserMaps(browserInventory, unitInventory);
  for (const [name, build] of browserBuilds) {
    const zero = await remapBrowser(name, build, zeroFunctions(build.code));
    assert.deepEqual(
      [...zero.keys()].sort(),
      [...build.originals.values()].map((entry) => entry.relativePath).sort(),
    );
    for (const [path, data] of zero)
      canonical.register(path, data, { kind: "browser", name, sha256: browserInventory[name] });
  }
  for (const snapshot of browserSnapshots) {
    assert.deepEqual(snapshot.bundleInventory, browserInventory);
    assert.deepEqual(Object.keys(snapshot.scripts).sort(), [...browserBuilds.keys()].sort());
    for (const [name, record] of Object.entries(snapshot.scripts)) {
      const build = browserBuilds.get(name);
      assert.equal(record.sha256, build.compiledSha256);
      assert.equal(record.length, build.code.length);
      const mapped = await remapBrowser(name, build, record.functions);
      assert.deepEqual(
        [...mapped.keys()].sort(),
        [...build.originals.values()].map((entry) => entry.relativePath).sort(),
      );
      for (const [original, data] of mapped) {
        canonical.observe(original, data, `${snapshot.suite}:final:browser`);
        const unitFile = report.get(original);
        assert.ok(unitFile);
        const lineFile = lines.get(original);
        unionLines(lineFile.runtime, sourceLines(data, lineFile.maxLine));
        reconciliations.push({
          suite: snapshot.suite,
          service: "browser",
          phase: "final",
          source: original,
          ...mergeExact(unitFile, data),
        });
      }
    }
  }
  async function directMap(path, functions) {
    const full = join(root, path);
    const code = readFileSync(full, "utf8");
    const mapped = Object.values(
      await convert({
        code,
        ast: await parseAstAsync(code),
        coverage: { url: pathToFileURL(full).href, functions },
      }),
    );
    assert.equal(mapped.length, 1);
    assert.equal(resolve(mapped[0].path), full);
    return mapped[0];
  }
  for (const path of [
    "sdk/javascript/build.mjs",
    "sdk/javascript/index.mjs",
    "sdk/javascript/ci-gate.mjs",
    "sdk/javascript/quickstart.mjs",
    "sdk/javascript/access.mjs",
  ]) {
    const code = readFileSync(join(root, path), "utf8");
    canonical.register(path, await directMap(path, zeroFunctions(code)), {
      kind: "sdk",
      name: path,
      sha256: hash(code),
    });
  }
  const sdkPaths = ["sdk/javascript/build.mjs", "sdk/javascript/index.mjs"];
  const sdkSources = Object.fromEntries(
    sdkPaths.map((path) => {
      const digest = hash(readFileSync(join(root, path)));
      assert.equal(unitInventory[path]?.sha256, digest, "SDK source identity drift");
      return [path, digest];
    }),
  );
  const sdk = json(join(folder, "sdk-native-coverage.json"));
  assert.equal(sdk.scope, "disposable-sdk-native-raw-v8");
  assert.equal(sdk.qualifies, false);
  assert.deepEqual(sdk.sourceInventory, sdkSources);
  assert.deepEqual(Object.keys(sdk.commands).sort(), ["build", "native"]);
  for (const [command, path] of [
    ["build", sdkPaths[0]],
    ["native", sdkPaths[1]],
  ]) {
    assert.deepEqual(Object.keys(sdk.commands[command]), [path]);
    await mergeSdk(command, path, sdk.commands[command][path], sdkSources, "sdk-native");
  }

  const sdkCiPaths = ["sdk/javascript/ci-gate.mjs", "sdk/javascript/index.mjs"];
  const sdkCiSources = Object.fromEntries(
    sdkCiPaths.map((path) => {
      const digest = hash(readFileSync(join(root, path)));
      assert.equal(unitInventory[path]?.sha256, digest, "CI CLI source identity drift");
      return [path, digest];
    }),
  );
  for (const [outcome, exitCode] of [
    ["pass", 0],
    ["blocked", 1],
    ["unavailable", 2],
  ]) {
    const raw = json(join(folder, `sdk-ci-coverage-${outcome}.json`));
    assert.equal(raw.scope, "disposable-sdk-ci-raw-v8");
    assert.equal(raw.qualifies, false);
    assert.equal(raw.outcome, outcome);
    assert.equal(raw.exitCode, exitCode);
    assert.deepEqual(raw.sourceInventory, sdkCiSources);
    assert.deepEqual(Object.keys(raw.scripts).sort(), sdkCiPaths);
    for (const path of sdkCiPaths)
      await mergeSdk(outcome, path, raw.scripts[path], sdkCiSources, "sdk-ci");
  }

  const sdkQuickSources = {};
  for (const [outcome, path, exitCode] of [
    ["submit", "sdk/javascript/quickstart.mjs", 0],
    ["replay", "sdk/javascript/quickstart.mjs", 0],
    ["gate-pass", "sdk/javascript/quickstart.mjs", 0],
    ["gate-blocked", "sdk/javascript/quickstart.mjs", 1],
    ["access", "sdk/javascript/access.mjs", 0],
  ]) {
    const raw = json(join(folder, `sdk-quickstart-coverage-${outcome}.json`));
    assert.equal(raw.scope, "disposable-sdk-quickstart-raw-v8");
    assert.equal(raw.qualifies, false);
    assert.equal(raw.outcome, outcome);
    assert.equal(raw.exitCode, exitCode);
    const paths = [path, "sdk/javascript/index.mjs"].sort();
    const sources = Object.fromEntries(
      paths.map((source) => {
        const digest = hash(readFileSync(join(root, source)));
        assert.equal(unitInventory[source]?.sha256, digest);
        sdkQuickSources[source] = digest;
        return [source, digest];
      }),
    );
    assert.deepEqual(raw.sourceInventory, sources);
    assert.deepEqual(Object.keys(raw.scripts).sort(), paths);
    for (const source of paths)
      await mergeSdk(outcome, source, raw.scripts[source], sources, "sdk-quickstart");
  }

  const evaluator = json(join(folder, "evaluator-coverage.json"));
  const evaluatorPaths = ["evaluator/config.mjs", "evaluator/evaluate.mjs", "evaluator/static.mjs"];
  const evaluatorSources = {};
  assert.equal(evaluator.scope, "disposable-exact-sandbox-evaluator-raw-v8");
  assert.equal(evaluator.qualifies, false);
  assert.match(evaluator.image, /^sha256:[a-f0-9]{64}$/);
  for (const path of evaluatorPaths) {
    const code = readFileSync(join(root, path), "utf8");
    const digest = hash(code);
    assert.equal(unitInventory[path]?.sha256, digest, "Evaluator source identity drift");
    evaluatorSources[path] = digest;
    canonical.register(path, await directMap(path, zeroFunctions(code)), {
      kind: "evaluator",
      name: path,
      sha256: digest,
    });
  }
  assert.deepEqual(evaluator.sourceInventory, evaluatorSources);
  const catalog = json(join(root, "contracts/fixtures.json"));
  assert.deepEqual(Object.keys(evaluator.fixtures).sort(), Object.keys(catalog).sort());
  for (const [fixture, record] of Object.entries(evaluator.fixtures)) {
    assert.equal(record.snapshotDigest, catalog[fixture]);
    assert.deepEqual(Object.keys(record.scripts).sort(), evaluatorPaths);
    for (const path of evaluatorPaths)
      await mergeSdk(fixture, path, record.scripts[path], evaluatorSources, "evaluator");
  }

  async function mergeSdk(command, path, record, sources, service) {
    assert.equal(record.sha256, sources[path]);
    const data = await directMap(path, record.functions);
    canonical.observe(path, data, `${service}:${command}`);
    const unitFile = report.get(path);
    assert.ok(unitFile);
    const lineFile = lines.get(path);
    unionLines(lineFile.runtime, sourceLines(data, lineFile.maxLine));
    reconciliations.push({
      suite: command,
      service,
      phase: "final",
      source: path,
      ...mergeExact(unitFile, data),
    });
  }
  const evidenceDb = json(join(folder, "evidence-db-coverage.json"));
  assert.equal(evidenceDb.scope, "disposable-postgresql-evidence-source-v8");
  assert.equal(evidenceDb.qualifies, false);
  const evidenceDbSources = Object.fromEntries(
    Object.entries(unitInventory)
      .filter(([path]) => /^packages\/(?:core|evidence)\/src\/[a-zA-Z0-9_-]+\.ts$/.test(path))
      .map(([path, value]) => [path, value.sha256]),
  );
  assert.deepEqual(evidenceDb.sources, evidenceDbSources);
  assert.deepEqual(Object.keys(evidenceDb.coverage).sort(), Object.keys(evidenceDbSources).sort());
  for (const [path, data] of Object.entries(evidenceDb.coverage)) {
    assert.equal(data.path, `/work/${path}`);
    const unitFile = report.get(path);
    assert.ok(unitFile);
    const lineFile = lines.get(path);
    unionLines(lineFile.runtime, sourceLines(data, lineFile.maxLine));
    reconciliations.push({
      suite: "evidence-db",
      service: "evidence-db",
      phase: "final",
      source: path,
      ...mergeExact(unitFile, data),
    });
  }
  // This is source coverage from a real DB suite, not compiled-runtime map
  // evidence. Keep the independent canonical runtime diagnostic unchanged.
  const guidance = json(join(folder, "guidance-coverage.json"));
  assert.equal(guidance.scope, "disposable-offline-guidance-raw-v8");
  assert.equal(guidance.qualifies, false);
  assert.deepEqual(guidance.compiledInventory, inventory);
  assert.deepEqual(
    guidance.compiledLengths,
    Object.fromEntries([...builds].map(([path, build]) => [path, build.code.length])),
  );
  const guidancePath = "scripts/guidance.mjs";
  const guidanceCode = readFileSync(join(root, guidancePath), "utf8");
  const guidanceHash = hash(guidanceCode);
  const guidanceSources = { [guidancePath]: guidanceHash };
  assert.equal(unitInventory[guidancePath]?.sha256, guidanceHash);
  assert.deepEqual(guidance.sourceInventory, guidanceSources);
  canonical.register(guidancePath, await directMap(guidancePath, zeroFunctions(guidanceCode)), {
    kind: "host-script",
    name: guidancePath,
    sha256: guidanceHash,
  });
  const guidanceCases = { assessment: 0, "invalid-json": 1, incomplete: 1, oversized: 1 };
  assert.deepEqual(Object.keys(guidance.scenarios).sort(), Object.keys(guidanceCases).sort());
  for (const [outcome, code] of Object.entries(guidanceCases)) {
    const record = guidance.scenarios[outcome];
    assert.equal(record.exitCode, code);
    await mergeSdk(outcome, guidancePath, record.script, guidanceSources, "guidance");
    for (const [path, data] of Object.entries(record.backend))
      await mergeBackend(
        { suite: "guidance", phase: outcome },
        "process",
        path,
        data,
        `guidance:${outcome}:process`,
      );
  }
  const provision = json(join(folder, "provision-coverage.json"));
  assert.equal(provision.scope, "disposable-provision-native-v8");
  assert.equal(provision.qualifies, false);
  assert.equal(provision.cleanupVerified, true);
  const provisionPath = "deploy/provision.mjs";
  const provisionCode = readFileSync(join(root, provisionPath), "utf8");
  const provisionHash = hash(provisionCode);
  const provisionSources = { [provisionPath]: provisionHash };
  assert.equal(unitInventory[provisionPath]?.sha256, provisionHash);
  assert.deepEqual(provision.sourceInventory, provisionSources);
  assert.deepEqual(provision.sourceLengths, { [provisionPath]: provisionCode.length });
  canonical.register(provisionPath, await directMap(provisionPath, zeroFunctions(provisionCode)), {
    kind: "provision",
    name: provisionPath,
    sha256: provisionHash,
  });
  const provisionCases = {
    "stage-uninitialized": 1,
    "validate-uninitialized": 1,
    create: 0,
    repeat: 0,
    stage: 0,
    "initialize-repeat": 1,
    "stage-duplicate": 1,
    "stage-missing-version": 1,
    "stage-leading-zero": 1,
    "stage-too-low": 1,
    "stage-too-high": 1,
    "stage-extra-argument": 1,
    "stage-unknown-command": 1,
    "stage-max": 0,
    "missing-db": 1,
    "missing-api": 1,
    "missing-worker": 1,
    "missing-bootstrap": 1,
    "missing-key": 1,
    "password-size": 1,
    "password-content": 1,
    "key-size": 1,
    "password-symlink": 1,
    "password-dangling-symlink": 1,
    "password-directory": 1,
    "password-hardlink": 1,
    "key-mode": 1,
    "final-repeat": 0,
  };
  assert.deepEqual(Object.keys(provision.scenarios).sort(), Object.keys(provisionCases).sort());
  for (const [outcome, code] of Object.entries(provisionCases)) {
    const row = provision.scenarios[outcome];
    assert.equal(row.exitCode, code);
    assert.deepEqual(Object.keys(row.scripts), [provisionPath]);
    await mergeSdk(
      outcome,
      provisionPath,
      row.scripts[provisionPath],
      provisionSources,
      "provision",
    );
  }
  for (const [outcome, service, code] of [
    ["bootstrap-duplicate", "bootstrap", 1],
    ["bootstrap-created", "bootstrap", 0],
    ["bootstrap-repeat", "bootstrap", 1],
    ["recovery-valid", "recovery-verifier", 0],
    ["recovery-invalid-json", "recovery-verifier", 1],
    ["recovery-duplicate", "recovery-verifier", 1],
    ["recovery-invalid-utf8", "recovery-verifier", 1],
    ["recovery-oversized", "recovery-verifier", 1],
  ]) {
    const raw = json(join(folder, `oneoff-coverage-${outcome}.json`));
    assert.equal(raw.scope, "disposable-real-oneoff-raw-v8");
    assert.equal(raw.qualifies, false);
    assert.equal(raw.entrypoint, `packages/identity/dist/${service}.js`);
    assert.equal(raw.scenario, outcome);
    assert.equal(raw.exitCode, code);
    assert.deepEqual(raw.compiledInventory, inventory);
    assert.deepEqual(
      raw.compiledLengths,
      Object.fromEntries([...builds].map(([path, build]) => [path, build.code.length])),
    );
    for (const [path, record] of Object.entries(raw.scripts))
      await mergeBackend(
        { suite: "oneoff", phase: outcome },
        service,
        path,
        record,
        `oneoff:${outcome}`,
      );
  }
  writeFileSync(
    join(folder, "coverage-runtime-canonical.json"),
    JSON.stringify(canonical.report()) + "\n",
  );
  const merged = Object.fromEntries([...report.values()].map((data) => [data.path, data]));
  const summary = createCoverageMap(merged).getCoverageSummary().data;
  for (const metric of ["lines", "statements", "functions", "branches"]) {
    assert.equal(summary[metric].total, baseline[metric].total, "Denominator drift");
    assert.ok(summary[metric].covered >= baseline[metric].covered, "Coverage regressed in overlay");
  }
  const lineReport = lineEvidence(lines);
  assert.equal(lineReport.summary.baselineTotal, baseline.lines.total);
  assert.equal(lineReport.summary.baselineCovered, baseline.lines.covered);
  writeFileSync(
    join(folder, "coverage-runtime-lines.json"),
    JSON.stringify(lineReport, null, 2) + "\n",
  );
  writeFileSync(
    join(folder, "coverage-runtime-overlay.json"),
    JSON.stringify(
      {
        scope: "exact-location-runtime-overlay-on-vitest-denominator",
        qualifies: false,
        baseline,
        summary,
        reconciliations,
        maps: Object.fromEntries(
          [...builds].map(([path, build]) => [
            path,
            {
              original: sourcePath(build.source),
              sourceSha256: build.sourceSha256,
              mapSha256: build.mapSha256,
              compiledSha256: inventory[path],
            },
          ]),
        ),
        browserMaps: browserMapEvidence(browserBuilds),
        sdkSources,
        sdkCiSources,
        sdkQuickSources,
        evaluatorSources,
        evaluatorImage: evaluator.image,
        evidenceDbSources,
        guidanceSources,
        provisionSources,
        missing: [
          "unmatched runtime locations",
          "unmatched browser locations and unobserved client behavior",
          "evaluator isolation failures and unobserved evaluator behavior",
          "unmeasured provisioning and one-off failure paths outside captured scenarios",
          "Python and shell",
          "decision edges",
          "mutation qualification",
        ],
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    join(folder, "coverage-runtime-overlay-istanbul.json"),
    JSON.stringify(merged) + "\n",
  );
  console.log("PASS exact-source runtime overlay; full qualification remains open");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 3);
    await main(resolve(process.argv[2]));
  } catch {
    console.error("Runtime/source coverage reconciliation failed");
    process.exitCode = 1;
  }
}
