// Independent syntactic decision inventory. Never run caller-supplied code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// Test-only parser already pinned by package-lock.json.
import { parse } from "@babel/parser";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const bool = ["false", "true"];
const nullish = ["nullish", "present"];
const defaults = ["undefined", "provided"];
const iterator = ["next", "done"];
const logical = new Map([
  ["&&", ["and", "boolean", bool]],
  ["||", ["or", "boolean", bool]],
  ["??", ["nullish", "nullish", nullish]],
  ["&&=", ["and-assignment", null, bool]],
  ["||=", ["or-assignment", null, bool]],
  ["??=", ["nullish-assignment", null, nullish]],
]);

export function inventorySource(path, source) {
  const plugins = ["decorators-legacy"];
  if (/\.tsx?$/.test(path)) plugins.push("typescript");
  if (path.endsWith(".tsx")) plugins.push("jsx");
  const tree = parse(source, { sourceType: "module", plugins, sourceFilename: path });
  const decisions = [];
  function add(kind, node, anchor, mode, edges) {
    const { start, end } = node;
    const { start: anchorStart, end: anchorEnd } = anchor;
    assert.ok(start <= anchorStart && anchorStart < anchorEnd && anchorEnd <= end);
    decisions.push({
      id: `${kind}:${start}:${end}`,
      kind,
      start,
      end,
      anchorStart,
      anchorEnd,
      mode,
      edges: [...edges],
    });
  }
  const visited = new WeakSet();
  function isNode(value) {
    return (
      value &&
      typeof value === "object" &&
      typeof value.type === "string" &&
      Number.isSafeInteger(value.start) &&
      Number.isSafeInteger(value.end)
    );
  }
  function visit(node) {
    if (visited.has(node)) return;
    visited.add(node);
    if (node.type === "IfStatement") add("if", node, node.test, "boolean", bool);
    else if (node.type === "ConditionalExpression")
      add("conditional", node, node.test, "boolean", bool);
    else if (node.type === "WhileStatement") add("while", node, node.test, "boolean", bool);
    else if (node.type === "DoWhileStatement") add("do", node, node.test, "boolean", bool);
    else if (node.type === "ForStatement" && node.test)
      add("for", node, node.test, "boolean", bool);
    else if (node.type === "ForOfStatement")
      add(node.await ? "for-await-of" : "for-of", node, node.right, null, iterator);
    else if (node.type === "ForInStatement") add("for-in", node, node.right, null, iterator);
    else if (node.type === "SwitchStatement") {
      const edges = node.cases.map((clause) =>
        clause.test ? `case@${clause.start}` : `default@${clause.start}`,
      );
      if (!node.cases.some((clause) => !clause.test)) edges.push("no-match");
      add("switch", node, node.discriminant, null, edges);
    } else if (node.type === "LogicalExpression" || node.type === "AssignmentExpression") {
      const info = logical.get(node.operator);
      if (info) add(info[0], node, node.left, info[1], info[2]);
    } else if (node.type === "OptionalMemberExpression" && node.optional) {
      // Wrapping a continued optional chain would turn an unreached later
      // decision into a nullish observation. Probe only its independent base.
      const continued = ["OptionalMemberExpression", "OptionalCallExpression"].includes(
        node.object.type,
      );
      add("optional", node, node.object, continued ? null : "nullish", nullish);
    } else if (node.type === "OptionalCallExpression" && node.optional) {
      // A member callee must keep its property reference and receiver.
      // An identifier in a strict module has no such receiver to preserve.
      add(
        "optional",
        node,
        node.callee,
        node.callee.type === "Identifier" ? "nullish" : null,
        nullish,
      );
    } else if (node.type === "AssignmentPattern") {
      add("default", node, node.right, null, defaults);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (isNode(child)) visit(child);
      } else if (isNode(value)) visit(value);
    }
  }
  visit(tree);
  decisions.sort((a, b) => a.start - b.start || a.end - b.end || a.kind.localeCompare(b.kind));
  assert.equal(new Set(decisions.map((row) => row.id)).size, decisions.length);
  return decisions;
}

// Only expression wrapping with unchanged return values is supported here.
// The helper is intended for separate unit tracing, never production.
export function instrument(source, path, decisions) {
  assert.ok(!source.includes("__ucapDecisionProbe"), "Instrumentation collision");
  const points = new Map();
  const at = (position) => {
    if (!points.has(position)) points.set(position, { open: [], close: [] });
    return points.get(position);
  };
  for (const row of decisions) {
    if (!row.mode) continue;
    assert.ok(["boolean", "nullish"].includes(row.mode));
    assert.ok(0 <= row.anchorStart && row.anchorStart < row.anchorEnd);
    assert.ok(row.anchorEnd <= source.length);
    at(row.anchorStart).open.push(row);
    at(row.anchorEnd).close.push(row);
  }
  // Equal starts open outer-first. Equal ends close inner-first; the closing
  // tokens are identical. No newlines are inserted and each expression is
  // evaluated once, as an argument whose original value the probe returns.
  let output = source;
  for (const [position, edits] of [...points].sort(([a], [b]) => b - a)) {
    const close = "))".repeat(edits.close.length);
    const open = edits.open
      .sort((a, b) => b.anchorEnd - a.anchorEnd || a.id.localeCompare(b.id))
      .map(
        (row) =>
          `globalThis.__ucapDecisionProbe(${JSON.stringify(path)},${JSON.stringify(row.id)},${JSON.stringify(row.mode)},(`,
      )
      .join("");
    output = output.slice(0, position) + close + open + output.slice(position);
  }
  return output;
}

export function inventory(unit) {
  assert.equal(unit.scope, "vitest-source-only");
  assert.equal(unit.qualifies, false);
  assert.equal(unit.sourceFiles, Object.keys(unit.files).length);
  const files = {};
  let decisionCount = 0;
  let edgeCount = 0;
  let instrumentableEdges = 0;
  for (const [path, record] of Object.entries(unit.files).sort(([a], [b]) => a.localeCompare(b))) {
    assert.match(
      path,
      /^(apps|packages|evaluator|sdk|scripts|deploy)\/[a-zA-Z0-9_./-]+\.(ts|tsx|mjs)$/,
    );
    assert.ok(!path.split("/").some((part) => !part || part === "." || part === ".."));
    const file = join(root, path);
    assert.ok(lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink());
    const bytes = readFileSync(file);
    assert.equal(hash(bytes), record.sha256);
    const source = bytes.toString("utf8");
    assert.deepEqual(Buffer.from(source, "utf8"), bytes);
    const decisions = inventorySource(path, source);
    files[path] = { sha256: record.sha256, length: source.length, decisions };
    decisionCount += decisions.length;
    edgeCount += decisions.reduce((total, row) => total + row.edges.length, 0);
    instrumentableEdges += decisions.reduce(
      (total, row) => total + (row.mode ? row.edges.length : 0),
      0,
    );
  }
  return {
    scope: "js-ts-syntactic-decision-inventory",
    qualifies: false,
    measurement: "not-yet-reconciled",
    sourceFiles: Object.keys(files).length,
    decisionCount,
    edgeCount,
    instrumentableEdges,
    files,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 3);
    const unit = JSON.parse(readFileSync(process.argv[2], "utf8"));
    console.log(JSON.stringify(inventory(unit)));
  } catch {
    console.error("Decision inventory refused");
    process.exitCode = 1;
  }
}
