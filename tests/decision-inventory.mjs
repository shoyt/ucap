// Independent syntactic decision inventory. Never run caller-supplied code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const bool = ["false", "true"];
const nullish = ["nullish", "present"];
const defaults = ["undefined", "provided"];
const iterator = ["next", "done"];
const logical = new Map([
  [ts.SyntaxKind.AmpersandAmpersandToken, ["and", "boolean", bool]],
  [ts.SyntaxKind.BarBarToken, ["or", "boolean", bool]],
  [ts.SyntaxKind.QuestionQuestionToken, ["nullish", "nullish", nullish]],
  [ts.SyntaxKind.AmpersandAmpersandEqualsToken, ["and-assignment", null, bool]],
  [ts.SyntaxKind.BarBarEqualsToken, ["or-assignment", null, bool]],
  [ts.SyntaxKind.QuestionQuestionEqualsToken, ["nullish-assignment", null, nullish]],
]);

export function inventorySource(path, source) {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  assert.equal(tree.parseDiagnostics.length, 0, "Source parse failed");
  const decisions = [];
  function add(kind, node, anchor, mode, edges) {
    const start = node.getStart(tree);
    const end = node.getEnd();
    const anchorStart = anchor.getStart(tree);
    const anchorEnd = anchor.getEnd();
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
  function visit(node) {
    if (ts.isIfStatement(node)) add("if", node, node.expression, "boolean", bool);
    else if (ts.isConditionalExpression(node))
      add("conditional", node, node.condition, "boolean", bool);
    else if (ts.isWhileStatement(node)) add("while", node, node.expression, "boolean", bool);
    else if (ts.isDoStatement(node)) add("do", node, node.expression, "boolean", bool);
    else if (ts.isForStatement(node) && node.condition)
      add("for", node, node.condition, "boolean", bool);
    else if (ts.isForOfStatement(node))
      add(node.awaitModifier ? "for-await-of" : "for-of", node, node.expression, null, iterator);
    else if (ts.isForInStatement(node)) add("for-in", node, node.expression, null, iterator);
    else if (ts.isSwitchStatement(node)) {
      const clauses = node.caseBlock.clauses;
      const edges = clauses.map((clause) =>
        ts.isCaseClause(clause)
          ? `case@${clause.getStart(tree)}`
          : `default@${clause.getStart(tree)}`,
      );
      if (!clauses.some(ts.isDefaultClause)) edges.push("no-match");
      add("switch", node, node.expression, null, edges);
    } else if (ts.isBinaryExpression(node)) {
      const info = logical.get(node.operatorToken.kind);
      if (info) add(info[0], node, node.left, info[1], info[2]);
    } else if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node) ||
        ts.isCallExpression(node)) &&
      node.questionDotToken
    ) {
      add("optional", node, node.expression, null, nullish);
    } else if ((ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer) {
      add("default", node, node.initializer, null, defaults);
    } else if (ts.isShorthandPropertyAssignment(node) && node.objectAssignmentInitializer) {
      add("default", node, node.objectAssignmentInitializer, null, defaults);
    }
    ts.forEachChild(node, visit);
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
