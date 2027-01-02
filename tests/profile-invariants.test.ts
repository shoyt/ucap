import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  aiProfile,
  calculate,
  type Decision,
  type Evaluation,
  evaluate,
  evaluateSnapshot,
  profile,
  profileFor,
  type Rule,
  snapshot,
  sourceFor,
  sourcePin,
  validateResult,
  validSourceBinding,
} from "../packages/core/src/profile.js";

const a: Rule = {
  procedure: "container-user",
  controlId: "A",
  weight: 3,
  mandatory: true,
  critical: true,
  requirement: "fixture requirement",
  relatedTask: "fixture task",
  limitation: "static",
};
const b: Rule = {
  ...a,
  procedure: "lock-consistency",
  controlId: "B",
  weight: 1,
  critical: false,
};
const scope = [a, b];
const yes: Decision = { controlId: "A", state: "verified" };
const no: Decision = { controlId: "B", state: "failed" };
const first = { procedure: "container-user", outcome: "verified", detail: "fixture" } as const;
const second = { procedure: "lock-consistency", outcome: "verified", detail: "fixture" } as const;
const evidence: Evaluation = { version: 1, observations: [first, second] };

it("rejects ambiguous procedures, schemas, versions, detail and profile scope", () => {
  for (const input of [
    null,
    true,
    [],
    {},
    { ...evidence, version: 0 },
    { ...evidence, version: "1" },
    { ...evidence, version: 2 },
    { ...evidence, observations: null },
    { ...evidence, observations: { 0: first, 1: second } },
    { ...evidence, observations: [first, null] },
    { ...evidence, observations: [first, []] },
    { ...evidence, observations: [first, { ...second, procedure: 1 }] },
    { ...evidence, observations: [first, { ...second, outcome: 1 }] },
    { ...evidence, observations: [first, { ...second, detail: "é" }] },
    { ...evidence, approval: true },
    { ...evidence, observations: [first] },
    { ...evidence, observations: [first, first] },
    { ...evidence, observations: [first, { ...second, procedure: "unknown" }] },
    { ...evidence, observations: [first, { ...second, outcome: "approved" }] },
    { ...evidence, observations: [first, { ...second, detail: "" }] },
    { ...evidence, observations: [first, { ...second, detail: " " }] },
    { ...evidence, observations: [first, { ...second, detail: "x".repeat(513) }] },
    { ...evidence, observations: [first, { ...second, detail: "x\n" }] },
    { ...evidence, observations: [first, { ...second, detail: 1 }] },
    { ...evidence, observations: [first, { ...second, command: "run" }] },
  ]) {
    expect(() => validateResult(input)).toThrow("INVALID_RESULT");
  }
  expect(() => validateResult(evidence, "unknown")).toThrow("INVALID_PROFILE");
  expect(profileFor("ai-good")).toBe(aiProfile);
  expect(profileFor("ai-bad")).toBe(aiProfile);
  for (const fixture of ["good", "bad", "git-good", "git-bad", "unknown"]) {
    expect(profileFor(fixture)).toBe(profile);
  }
  const ai: Evaluation = {
    version: 1,
    observations: [
      { procedure: "agent-tools", outcome: "verified", detail: "a" },
      { procedure: "skill-permissions", outcome: "unsupported", detail: "b" },
      { procedure: "mcp-transport", outcome: "insufficient", detail: "c" },
    ],
  };
  expect(() => validateResult(ai, aiProfile)).not.toThrow();
  expect(() => validateResult(ai, profile)).toThrow("INVALID_RESULT");
  expect(() => validateResult(evidence, aiProfile)).toThrow("INVALID_RESULT");
  const aiScope = ai.observations.map((item, id) => ({
    ...a,
    procedure: item.procedure,
    controlId: `AI-${id}`,
    weight: 1,
  }));
  expect(evaluate(aiScope, ai, false, aiProfile)).toMatchObject({
    score: 3.3,
    coverage: 1 / 3,
    gate: "blocked",
    blockers: ["AI-1", "AI-2"],
    findings: [
      { state: "verified" },
      { state: "unsupported" },
      { state: "insufficient" },
    ],
  });
  expect(() => evaluate(aiScope.slice(0, 2), ai, false, aiProfile)).toThrow("INVALID_PROFILE");
  expect(() => evaluate([...scope, { ...a, controlId: "C" }], evidence, false)).toThrow(
    "INVALID_PROFILE",
  );
  expect(() => evaluate([a, { ...a, controlId: "C" }], evidence, false)).toThrow("INVALID_PROFILE");
  expect(() =>
    validateResult({ ...evidence, observations: [first, { ...second, detail: "x".repeat(512) }] }),
  ).not.toThrow();
});

it("rejects duplicate controls, invalid weights and unregistered decisions", () => {
  expect(() => calculate(scope, [yes, yes])).toThrow("DUPLICATE_CONTROL");
  expect(() => calculate([a, a], [yes])).toThrow("DUPLICATE_CONTROL");
  for (const weight of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => calculate([{ ...a, weight }], [yes])).toThrow("INVALID_WEIGHT");
  }
  expect(() => calculate([{ ...a, weight: Number.MAX_SAFE_INTEGER }, b], [yes, no])).toThrow(
    "INVALID_WEIGHT",
  );
  expect(() =>
    calculate(
      [
        { ...a, weight: Number.MAX_SAFE_INTEGER - 2 },
        { ...b, weight: 1.5 },
      ],
      [yes, no],
    ),
  ).toThrow("INVALID_WEIGHT");
  expect(() => calculate([a], [yes, no])).toThrow("UNKNOWN_CONTROL");
});

it("keeps scoring, evidence coverage and mandatory or critical blockers distinct", () => {
  expect(calculate(scope, [yes, no])).toMatchObject({
    score: 7.5,
    coverage: 1,
    weights: { verified: 3, conclusive: 4, total: 4 },
    gate: "blocked",
    blockers: ["B"],
  });
  expect(calculate(scope, [yes])).toMatchObject({
    score: 7.5,
    coverage: 0.75,
    gate: "blocked",
    blockers: ["B"],
  });
  expect(calculate(scope, [yes, { ...no, state: "stale" }])).toMatchObject({
    score: 7.5,
    coverage: 0.75,
    gate: "blocked",
  });
  for (const state of ["unsupported", "insufficient", "unknown", "unassessed"] as const) {
    expect(calculate(scope, [yes, { ...no, state }]).gate).toBe("blocked");
  }
  expect(
    calculate(
      [
        { ...a, mandatory: false, weight: 1 },
        { ...b, weight: 999 },
      ],
      [
        { ...yes, state: "failed" },
        { ...no, state: "verified" },
      ],
    ),
  ).toMatchObject({ score: 9.9, coverage: 1, gate: "blocked", blockers: ["A"] });
  expect(calculate(scope, [yes, { ...no, state: "verified" }])).toMatchObject({
    score: 10,
    coverage: 1,
    gate: "pass",
  });
  expect(calculate([], [])).toMatchObject({ score: null, coverage: null, gate: "blocked" });
  expect(calculate([b], [], undefined)).toMatchObject({
    score: 0,
    coverage: 0,
    gate: "blocked",
    blockers: ["B"],
    weights: { verified: 0, conclusive: 0, total: 1 },
  });
  // Optional, noncritical failure is conclusive evidence, but not a gate blocker.
  expect(calculate([{ ...b, mandatory: false }], [no])).toMatchObject({
    score: 0,
    coverage: 1,
    gate: "pass",
    blockers: [],
  });
  // Unknown optional evidence remains nonconclusive.
  expect(calculate([{ ...b, mandatory: false }], [])).toMatchObject({
    score: 0,
    coverage: 0,
    gate: "pass",
    blockers: [],
  });
  const maximum = { ...a, weight: Number.MAX_SAFE_INTEGER };
  expect(calculate([maximum], [yes])).toMatchObject({
    score: 10,
    coverage: 1,
    weights: {
      verified: Number.MAX_SAFE_INTEGER,
      conclusive: Number.MAX_SAFE_INTEGER,
      total: Number.MAX_SAFE_INTEGER,
    },
    gate: "pass",
  });
});

it("allows exclusions only with independent scoped and justified applicability approval", () => {
  const approval = { by: "reviewer", reason: "outside approved scope", assessmentId: "current" };
  const exclude: Decision = { ...no, state: "notApplicable", approval };
  const authority = {
    assessmentId: "current",
    assessor: "assessor",
    approvers: new Set(["reviewer"]),
  };
  expect(calculate(scope, [yes, exclude], authority)).toMatchObject({
    score: 10,
    coverage: 1,
    weights: { verified: 3, conclusive: 3, total: 3 },
    gate: "pass",
  });
  for (const denied of [
    { ...exclude, state: "failed" as const },
    { ...no, state: "notApplicable" as const },
    { ...exclude, approval: { ...approval, by: " " } },
    { ...exclude, approval: { ...approval, reason: " " } },
    { ...exclude, approval: { ...approval, assessmentId: "previous" } },
  ]) {
    expect(calculate(scope, [yes, denied], authority)).toMatchObject({
      score: 7.5,
      gate: "blocked",
    });
  }
  for (const denied of [
    undefined,
    { ...authority, assessor: "reviewer" },
    { ...authority, approvers: new Set(["different"]) },
    { ...authority, approvers: new Set([" "]) },
  ]) {
    expect(calculate(scope, [yes, exclude], denied).gate).toBe("blocked");
  }
  const blank = { ...exclude, approval: { ...approval, by: " " } };
  expect(calculate(scope, [yes, blank], { ...authority, approvers: new Set([" "]) }).gate).toBe(
    "blocked",
  );
  expect(calculate([b], [exclude], authority)).toMatchObject({
    score: null,
    coverage: null,
    gate: "blocked",
  });
});

it("makes expired or drifted evidence stale without rewriting observations", () => {
  const digest = snapshot("bad");
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  if (!digest) throw Error("missing fixture pin");
  const captured = structuredClone(evidence);
  const manifest = { fixture: "bad", snapshotDigest: digest };
  expect(evaluateSnapshot(scope, evidence, false, manifest).gate).toBe("pass");
  for (const [expired, value] of [
    [true, manifest],
    [false, { ...manifest, snapshotDigest: "0".repeat(64) }],
    [false, { ...manifest, fixture: "unknown" }],
  ] as const) {
    expect(evaluateSnapshot(scope, evidence, expired, value)).toMatchObject({
      score: 0,
      coverage: 0,
      gate: "blocked",
      findings: [{ state: "stale" }, { state: "stale" }],
    });
  }
  expect(evidence).toEqual(captured);
});

it("binds both approved Git revisions to independent exact catalog digests", () => {
  const pins = JSON.parse(readFileSync("contracts/fixtures.json", "utf8"));
  for (const fixture of ["constructor", "__proto__", "unknown", "good", "ai-good"]) {
    expect(sourceFor(fixture)).toBeUndefined();
    const expected = Object.hasOwn(pins, fixture) ? pins[fixture] : undefined;
    expect(snapshot(fixture)).toBe(expected);
  }
  const good = sourceFor("git-good");
  const bad = sourceFor("git-bad");
  expect(good).toBeDefined();
  expect(bad).toBeDefined();
  if (!good || !bad) throw Error("missing source");
  for (const [fixture, source] of [
    ["git-good", good],
    ["git-bad", bad],
  ] as const) {
    expect(sourcePin(source)).toBe(pins[fixture]);
    expect(snapshot(fixture)).toBe(pins[fixture]);
    expect(validSourceBinding(fixture, pins[fixture], source)).toBe(true);
    for (const malformed of [
      null,
      [],
      {},
      { ...source, extra: true },
      { ...source, commit: 1 },
      { ...source, tree: 1 },
      { ...source, commitSha256: 1 },
      { ...source, contentDigest: 1 },
      { ...source, commit: "x".repeat(40) },
      { ...source, tree: "x".repeat(40) },
      { ...source, commitSha256: "x".repeat(64) },
      { ...source, contentDigest: "x".repeat(64) },
    ]) {
      expect(validSourceBinding(fixture, pins[fixture], malformed)).toBe(false);
    }
    for (const alternative of [
      { ...source, repositoryId: "foreign" },
      { ...source, commit: "a".repeat(40) },
      { ...source, commitSha256: "a".repeat(64) },
      { ...source, tree: "a".repeat(40) },
      { ...source, contentDigest: "a".repeat(64) },
    ]) {
      expect(validSourceBinding(fixture, pins[fixture], alternative)).toBe(false);
      expect(validSourceBinding(fixture, sourcePin(alternative), alternative)).toBe(false);
    }
  }
  expect(validSourceBinding("git-good", pins["git-bad"], bad)).toBe(false);
  expect(validSourceBinding("git-good", pins["git-good"], undefined)).toBe(false);
  expect(validSourceBinding("good", pins.good, good)).toBe(false);
  expect(validSourceBinding("good", pins.good, undefined)).toBe(true);
});
