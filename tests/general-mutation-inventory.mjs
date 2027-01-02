// Deterministic, test-only syntactic general mutant inventory. Never execute targets.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const root = fileURLToPath(new URL("../", import.meta.url));
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const alternatives = {
  "===": ["!=="],
  "!==": ["==="],
  "==": ["!="],
  "!=": ["=="],
  "<": ["<="],
  "<=": ["<"],
  ">": [">="],
  ">=": [">"],
  "&&": ["||"],
  "||": ["&&"],
  "??": ["||"],
  "&&=": ["||="],
  "||=": ["&&="],
  "??=": ["||="],
  "+": ["-"],
  "-": ["+"],
  "*": ["/"],
  "/": ["*"],
  "%": ["*"],
  "+=": ["-="],
  "-=": ["+="],
  "*=": ["/="],
  "/=": ["*="],
  "++": ["--"],
  "--": ["++"],
};
export function parseSource(path, source) {
  const plugins = ["decorators-legacy"];
  if (/\.tsx?$/.test(path)) plugins.push("typescript");
  if (path.endsWith(".tsx")) plugins.push("jsx");
  return parse(source, { sourceType: "module", plugins, tokens: true, sourceFilename: path });
}
export function replaceSite(source, site) {
  assert.ok(Number.isSafeInteger(site.start) && Number.isSafeInteger(site.end));
  assert.ok(0 <= site.start && site.start < site.end && site.end <= source.length);
  assert.equal(source.slice(site.start, site.end), site.original);
  assert.notEqual(site.original, site.replacement);
  return source.slice(0, site.start) + site.replacement + source.slice(site.end);
}
export function mutants(path, source) {
  const tree = parseSource(path, source);
  const sites = new Map();
  const add = (start, end, operator, original, replacement) => {
    const site = { start, end, operator, original, replacement };
    const key = `${start}:${end}:${replacement}`;
    assert.equal(source.slice(start, end), original);
    if (!sites.has(key)) sites.set(key, site);
  };
  const locate = (from, to, operator) => {
    const matches = tree.tokens.filter(
      (token) =>
        token.start >= from &&
        token.end <= to &&
        source.slice(token.start, token.end) === operator,
    );
    assert.equal(matches.length, 1, "Ambiguous operator token");
    return matches[0];
  };
  const seen = new WeakSet();
  function visit(node) {
    if (!node || typeof node !== "object") return;
    if (typeof node.type !== "string" || seen.has(node)) return;
    seen.add(node);
    // Type syntax is not runtime mutation space. Visit expression-bearing TS wrappers.
    if (node.type.startsWith("TS")) {
      if (
        [
          "TSAsExpression",
          "TSTypeAssertion",
          "TSNonNullExpression",
          "TSSatisfiesExpression",
          "TSInstantiationExpression",
          "TSExportAssignment",
        ].includes(node.type)
      ) {
        visit(node.expression);
      } else if (node.type === "TSParameterProperty") visit(node.parameter);
      else if (node.type === "TSEnumDeclaration" || node.type === "TSEnumBody") {
        for (const member of node.members ?? []) visit(member);
        visit(node.body);
      } else if (node.type === "TSEnumMember") visit(node.initializer);
      else if (node.type === "TSModuleDeclaration") visit(node.body);
      else if (node.type === "TSModuleBlock") {
        for (const statement of node.body) visit(statement);
      }
      return;
    }
    if (
      ["BinaryExpression", "LogicalExpression", "AssignmentExpression"].includes(node.type) &&
      Object.hasOwn(alternatives, node.operator)
    ) {
      const token = locate(node.left.end, node.right.start, node.operator);
      for (const replacement of alternatives[node.operator]) {
        add(token.start, token.end, "operator", node.operator, replacement);
      }
    } else if (node.type === "UpdateExpression") {
      const token = locate(
        node.prefix ? node.start : node.argument.end,
        node.prefix ? node.argument.start : node.end,
        node.operator,
      );
      for (const replacement of alternatives[node.operator]) {
        add(token.start, token.end, "update", node.operator, replacement);
      }
    } else if (node.type === "UnaryExpression" && node.operator === "!") {
      const token = locate(node.start, node.argument.start, "!");
      add(token.start, token.end, "negation", "!", "!!");
    } else if (node.type === "BooleanLiteral") {
      add(node.start, node.end, "boolean", String(node.value), String(!node.value));
    } else if (node.type === "NumericLiteral" && Number.isSafeInteger(node.value)) {
      const original = source.slice(node.start, node.end);
      if (/^(0|[1-9][0-9]*)$/.test(original)) {
        for (const value of [node.value - 1, node.value + 1]) {
          if (Number.isSafeInteger(value)) {
            add(node.start, node.end, "integer", original, String(value));
          }
        }
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) visit(child);
      } else if (value && typeof value === "object") visit(value);
    }
  }
  visit(tree.program);
  // Multiple syntactic sites can produce exactly the same changed bytes.
  // Preserve every site as an alias, but execute each distinct changed source once.
  const distinct = new Map();
  for (const site of [...sites.values()].sort(
    (a, b) => a.start - b.start || a.end - b.end || a.replacement.localeCompare(b.replacement),
  )) {
    const changed = replaceSite(source, site);
    const sha256 = digest(changed);
    if (!distinct.has(sha256)) {
      distinct.set(sha256, { id: sha256, mutatedSha256: sha256, sites: [] });
    }
    distinct.get(sha256).sites.push(site);
  }
  return [...distinct.values()];
}
export function inventory(unit) {
  assert.equal(unit.scope, "vitest-source-only");
  assert.equal(unit.qualifies, false);
  assert.equal(Object.keys(unit.files).length, unit.sourceFiles);
  const files = {};
  let total = 0;
  let sites = 0;
  for (const [path, record] of Object.entries(unit.files).sort(([a], [b]) => a.localeCompare(b))) {
    assert.match(
      path,
      /^(apps|packages|evaluator|sdk|scripts|deploy)\/[a-zA-Z0-9_./-]+\.(ts|tsx|mjs)$/,
    );
    assert.ok(!path.split("/").some((part) => !part || part === "." || part === ".."));
    const file = join(root, path);
    assert.ok(lstatSync(file).isFile() && !lstatSync(file).isSymbolicLink());
    const bytes = readFileSync(file);
    assert.equal(digest(bytes), record.sha256);
    const source = bytes.toString("utf8");
    assert.deepEqual(Buffer.from(source, "utf8"), bytes);
    const rows = mutants(path, source);
    files[path] = { sha256: record.sha256, mutants: rows };
    total += rows.length;
    sites += rows.reduce((sum, row) => sum + row.sites.length, 0);
    assert.ok(total <= 20_000 && sites <= 25_000);
  }
  return {
    scope: "partial-js-ts-general-mutation-operator-inventory",
    qualifies: false,
    sourceFiles: Object.keys(files).length,
    total,
    sites,
    files,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.argv.length, 3);
    console.log(JSON.stringify(inventory(JSON.parse(readFileSync(process.argv[2], "utf8")))));
  } catch {
    console.error("General mutation inventory refused");
    process.exitCode = 1;
  }
}
