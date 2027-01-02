import { readFileSync } from "node:fs";
import {
  calculate,
  type Decision,
  type Evaluation,
  evaluate,
  evaluateSnapshot,
  type Rule,
  snapshot,
  sourceFor,
  sourcePin,
  validateResult,
  validSourceBinding,
} from "@ucap/core";
import { expect, it } from "vitest";

const a: Rule = {
  procedure: "container-user",
  controlId: "A",
  weight: 3,
  critical: true,
  mandatory: true,
  requirement: "user",
  relatedTask: "PW.9.2",
  limitation: "static",
};
const b: Rule = { ...a, procedure: "lock-consistency", weight: 1, critical: false, controlId: "B" };
const rules = [a, b];
const pass: Decision = { controlId: "A", state: "verified" };
const fail: Decision = { controlId: "B", state: "failed" };
const evidence: Evaluation = {
  version: 1,
  observations: rules.map((r) => ({
    procedure: r.procedure,
    outcome: "verified",
    detail: "fixture",
  })),
};
it("counts only verified weight, with independent coverage and gate", () => {
  expect(calculate(rules, [pass, fail])).toMatchObject({
    score: 7.5,
    coverage: 1,
    gate: "blocked",
    blockers: ["B"],
  });
  expect(calculate(rules, [pass])).toMatchObject({ score: 7.5, coverage: 0.75, gate: "blocked" });
  expect(
    calculate(rules, [
      { ...pass, state: "failed" },
      { ...fail, state: "verified" },
    ]),
  ).toMatchObject({ score: 2.5, gate: "blocked" });
});
it.each([
  "unknown",
  "stale",
  "unassessed",
  "unsupported",
  "insufficient",
  "notApplicable",
] as const)("keeps %s in scope with no credit", (state) => {
  expect(calculate(rules, [pass, { ...fail, state }])).toMatchObject({
    score: 7.5,
    coverage: 0.75,
    gate: "blocked",
  });
});
it("excludes only pre-authorized justified controls, suppresses empty scores and rejects denominator manipulation", () => {
  const excluded: Decision = {
    ...fail,
    state: "notApplicable",
    approval: {
      by: "reviewer",
      assessmentId: "policy-test",
      reason: "Synthetic container-only product has no npm component in the approved scope.",
    },
  };
  const authority = {
    assessmentId: "policy-test",
    assessor: "assessor",
    approvers: new Set(["reviewer"]),
  };
  expect(calculate(rules, [pass, excluded])).toMatchObject({ score: 7.5, gate: "blocked" });
  expect(calculate(rules, [pass, excluded], { ...authority, assessor: "reviewer" }).gate).toBe(
    "blocked",
  );
  expect(calculate(rules, [pass, excluded], { ...authority, assessmentId: "other" }).gate).toBe(
    "blocked",
  );
  expect(calculate(rules, [pass, excluded], { ...authority, approvers: new Set() }).gate).toBe(
    "blocked",
  );
  expect(calculate([b], [excluded], authority)).toMatchObject({
    score: null,
    coverage: null,
    gate: "blocked",
  });
  expect(calculate([], []).score).toBeNull();
  expect(calculate(rules, [pass, excluded], authority).score).toBe(10);
  expect(() => calculate(rules, [pass, pass])).toThrow();
  expect(() => calculate([a, a], [])).toThrow();
  expect(() => calculate([{ ...a, weight: 0 }], [])).toThrow();
  expect(() => calculate([a], [fail])).toThrow();
});
it("blocks a critical failure even with high aggregate score and separate acceptance", () => {
  const accepted = { ...pass, state: "failed" as const, riskAccepted: true };
  expect(
    calculate(
      [
        { ...a, mandatory: false, weight: 1 },
        { ...b, weight: 99 },
      ],
      [accepted, { ...fail, state: "verified" }],
    ),
  ).toMatchObject({ score: 9.9, gate: "blocked" });
});
it("ages verified observations without changing the original result", () => {
  expect(evaluate(rules, evidence, false)).toMatchObject({ score: 10, gate: "pass" });
  expect(evaluate(rules, evidence, true)).toMatchObject({ score: 0, coverage: 0, gate: "blocked" });
  expect(evidence.observations[0]?.outcome).toBe("verified");
});
it("requires exactly one bounded observation per known procedure", () => {
  const [first, second] = evidence.observations;
  for (const observations of [
    [],
    [first],
    [first, first],
    [first, second, second],
    [first, { ...second, detail: "x".repeat(513) }],
    [first, { ...second, outcome: "approved" }],
  ]) {
    expect(() => validateResult({ version: 1, observations })).toThrow("INVALID_RESULT");
  }
  expect(() => validateResult({ ...evidence, score: 10 })).toThrow();
  expect(snapshot("__proto__")).toBeUndefined();
  expect(snapshot("../good")).toBeUndefined();
});

it("never rounds partial assurance to a perfect score", () => {
  expect(calculate([{ ...a, weight: 999 }, b], [pass, fail])).toMatchObject({
    score: 9.9,
    gate: "blocked",
  });
});

it("blocks historical UCAP snapshots on revision drift even before expiry", () => {
  const captured = JSON.parse(readFileSync("docs/assurance/1b/ldap-ucap.json", "utf8"));
  const { manifest, result } = captured.evidence;
  const original = structuredClone(captured);
  expect(captured.assessment.report.gate).toBe("pass");
  expect(manifest.snapshotDigest).not.toBe(snapshot("ucap"));
  for (const prior of [manifest, { fixture: "removed" }]) {
    const view = evaluateSnapshot([a, b], result, false, prior);
    expect(view.gate).toBe("blocked");
    expect(view.findings.map((row) => row.state)).toEqual(["stale", "stale"]);
  }
  expect(captured).toEqual(original);
});

it("binds the Git fixture to repository, exact commit, object and content identity", () => {
  const source = sourceFor("git-good");
  expect(source).toBeDefined();
  if (!source) throw Error("missing synthetic source");
  const pin = snapshot("git-good");
  expect(pin).toBe(sourcePin(source));
  expect(pin).not.toBe(snapshot("good"));
  expect(sourceFor("good")).toBeUndefined();
  expect(validSourceBinding("git-good", pin ?? "", source)).toBe(true);
  expect(validSourceBinding("good", snapshot("good") ?? "", undefined)).toBe(true);
  expect(validSourceBinding("good", snapshot("good") ?? "", source)).toBe(false);
  for (const alternative of [
    null,
    undefined,
    { ...source, repositoryId: "other" },
    { ...source, commit: "a".repeat(40) },
    { ...source, commit: "invalid" },
    { ...source, commitSha256: "a".repeat(64) },
    { ...source, tree: "a".repeat(40) },
    { ...source, contentDigest: "a".repeat(64) },
    { ...source, contentDigest: 1 },
    { ...source, extra: true },
  ])
    expect(validSourceBinding("git-good", pin ?? "", alternative)).toBe(false);
});

it("requires independent exact pins for two revisions of the same repository", () => {
  const original = sourceFor("git-good");
  const successor = sourceFor("git-bad");
  if (!original || !successor) throw Error("missing synthetic revisions");
  expect(original.repositoryId).toBe(successor.repositoryId);
  expect(original.commit).not.toBe(successor.commit);
  expect(original.contentDigest).not.toBe(successor.contentDigest);
  expect(snapshot("git-bad")).toBe(sourcePin(successor));
  expect(validSourceBinding("git-bad", sourcePin(successor), successor)).toBe(true);
  expect(validSourceBinding("git-bad", sourcePin(original), original)).toBe(false);
  expect(validSourceBinding("git-good", sourcePin(successor), successor)).toBe(false);
});
