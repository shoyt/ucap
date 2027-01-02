// Exact production-runtime executable maps are a second diagnostic denominator.
// Never use them to replace the full source or Vitest denominator.
import assert from "node:assert/strict";
import { createFileCoverage } from "@vitest/istanbul-lib-coverage";

export function zeroFunctions(code) {
  assert.ok(code.length > 0);
  return [
    {
      functionName: "",
      isBlockCoverage: true,
      ranges: [{ startOffset: 0, endOffset: code.length, count: 0 }],
    },
  ];
}

function counters(data) {
  return [...Object.values(data.s), ...Object.values(data.f), ...Object.values(data.b).flat()];
}

export function mergeStable(target, observed) {
  assert.equal(target.path, observed.path);
  for (const name of ["statementMap", "fnMap", "branchMap"])
    assert.deepEqual(target[name], observed[name], "Runtime executable map changed");
  for (const name of ["s", "f", "b"])
    assert.deepEqual(
      Object.keys(target[name]),
      Object.keys(observed[name]),
      "Runtime counter inventory changed",
    );
  assert.ok(counters(observed).every((value) => Number.isSafeInteger(value) && value >= 0));
  for (const name of ["s", "f"])
    for (const id of Object.keys(target[name]))
      target[name][id] = Math.max(target[name][id], observed[name][id]);
  for (const id of Object.keys(target.b)) {
    assert.equal(target.b[id].length, observed.b[id].length);
    target.b[id] = target.b[id].map((value, index) => Math.max(value, observed.b[id][index]));
  }
}

const metrics = ["lines", "statements", "functions", "branches"];
const empty = () => Object.fromEntries(metrics.map((name) => [name, { total: 0, covered: 0 }]));

function counts(data) {
  const summary = createFileCoverage(data).toSummary().data;
  return Object.fromEntries(
    metrics.map((name) => [
      name,
      {
        total: summary[name].total,
        covered: summary[name].covered,
      },
    ]),
  );
}

function unresolvedLocations(data) {
  const complete = (loc) =>
    [loc.start, loc.end].every(
      (point) => Number.isSafeInteger(point.line) && Number.isSafeInteger(point.column),
    );
  const result = {
    statements: { total: 0, covered: 0 },
    functions: { total: 0, covered: 0 },
    branchPaths: { total: 0, covered: 0 },
    branchParents: 0,
  };
  const add = (name, count) => {
    result[name].total++;
    result[name].covered += Number(count > 0);
  };
  for (const [id, loc] of Object.entries(data.statementMap))
    if (!complete(loc)) add("statements", data.s[id]);
  for (const [id, fn] of Object.entries(data.fnMap))
    if (!complete(fn.loc) || !complete(fn.decl)) add("functions", data.f[id]);
  for (const [id, branch] of Object.entries(data.branchMap)) {
    if (!complete(branch.loc)) result.branchParents++;
    for (const [index, loc] of branch.locations.entries())
      if (!complete(loc)) add("branchPaths", data.b[id][index]);
  }
  return result;
}

function accumulate(target, source) {
  for (const name of metrics) {
    target[name].total += source[name].total;
    target[name].covered += source[name].covered;
  }
}

export class CanonicalRuntime {
  constructor(unitInventory) {
    this.unitInventory = unitInventory;
    this.files = new Map();
  }

  register(path, data, artifact) {
    assert.ok(!this.files.has(path), "Duplicate canonical runtime source");
    const sha256 = this.unitInventory[path]?.sha256;
    assert.ok(sha256 && counters(data).every((value) => value === 0), "Nonzero static runtime map");
    this.files.set(path, { sha256, artifact, observations: [], coverage: structuredClone(data) });
  }

  observe(path, data, observation) {
    const record = this.files.get(path);
    assert.ok(
      record && !record.observations.includes(observation),
      "Unknown or duplicate runtime observation",
    );
    mergeStable(record.coverage, data);
    record.observations.push(observation);
  }

  report() {
    const summary = empty();
    const byKind = {};
    const files = {};
    for (const [path, record] of [...this.files].sort(([a], [b]) => a.localeCompare(b))) {
      const result = counts(record.coverage);
      accumulate(summary, result);
      byKind[record.artifact.kind] ??= empty();
      accumulate(byKind[record.artifact.kind], result);
      files[path] = {
        ...record,
        observations: record.observations.sort(),
        coverage: Object.fromEntries(
          ["statementMap", "fnMap", "branchMap", "s", "f", "b"].map((name) => [
            name,
            record.coverage[name],
          ]),
        ),
        metrics: result,
        incompleteLocations: unresolvedLocations(record.coverage),
      };
    }
    const unitOnly = Object.fromEntries(
      Object.entries(this.unitInventory)
        .filter(([path]) => !this.files.has(path))
        .map(([path, data]) => [path, data.sha256]),
    );
    return {
      scope: "exact-build-runtime-map-diagnostic",
      qualifies: false,
      summary,
      byKind,
      files,
      unitOnly,
    };
  }
}
