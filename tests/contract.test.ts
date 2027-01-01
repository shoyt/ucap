import Parser from "@apidevtools/swagger-parser";
import { expect, it } from "vitest";

it("resolves every public OpenAPI operation and schema", async () => {
  const doc = await Parser.validate("contracts/openapi.json", { resolve: { external: false } });
  expect(doc.info.version).toBe("0.2.0");
  expect(Object.keys(doc.paths ?? {})).toContain("/v1/assets");
});

it("keeps evaluator v1 output aligned with the evidence contract and worker", async () => {
  const { readFileSync } = await import("node:fs");
  const { Ajv } = await import("ajv");
  const { validateResult } = await import("@ucap/core");
  const doc = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  const validate = new Ajv().compile(doc.components.schemas.Evidence.properties.result);
  const cases = JSON.parse(readFileSync("tests/evaluator-cases.json", "utf8"));
  for (const { name, result, valid } of cases) {
    expect(validate(result), name).toBe(valid);
    if (valid) validateResult(result);
    else expect(() => validateResult(result), name).toThrow("INVALID_RESULT");
  }
});

it("requires exactly the selected profile procedures", async () => {
  const { readFileSync } = await import("node:fs");
  const { Ajv } = await import("ajv");
  const { aiProfile, validateResult } = await import("@ucap/core");
  const doc = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  const check = new Ajv().compile(doc.components.schemas.Evidence.properties.result);
  const observations = ["agent-tools", "skill-permissions", "mcp-transport"].map((procedure) => ({
    procedure,
    outcome: "failed",
    detail: "Synthetic",
  }));
  const result = { version: 1, observations };
  expect(check(result)).toBe(true);
  validateResult(result, aiProfile);
  expect(() => validateResult(result)).toThrow("INVALID_RESULT");
  for (const rows of [
    observations.slice(1),
    [observations[0], ...observations.slice(0, 2)],
    [{ ...observations[0], procedure: "container-user" }, ...observations.slice(1)],
  ]) {
    const invalid = { version: 1, observations: rows };
    expect(check(invalid)).toBe(false);
    expect(() => validateResult(invalid, aiProfile)).toThrow("INVALID_RESULT");
  }
});

it("uses version exclusively for every mutable concurrency contract", async () => {
  const { readFileSync } = await import("node:fs");
  const { Ajv } = await import("ajv");
  const doc = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  const ajv = new Ajv({ validateFormats: false });
  const ticket = "QA-123";
  const justification = "Valid synthetic review.";
  const examples: [string, Record<string, unknown>][] = [
    ["SetRole", { name: "Reviewers", permissions: [], version: 1 }],
    ["SetAccount", { disabled: false, grants: [], version: 1 }],
    ["RotateCredential", { days: 1, version: 1 }],
    ["RevokeCredential", { version: 1 }],
    ["Cancel", { version: 1 }],
    ["SetTeam", { name: "Reviewers", memberIds: [], grants: [], version: 1 }],
    ["ApproveAssessment", { ticket, version: 1 }],
    ["GovernanceChange", { action: "open", ticket, justification, days: 1, version: 0 }],
    ["GovernanceChange", { action: "close", ticket, justification, version: 1 }],
    ["RotationCommand", { action: "start", target: 2, ticket, version: 0 }],
  ];
  for (const [name, input] of examples) {
    const validate = ajv.compile(doc.components.schemas[name]);
    const { version, ...rest } = input;
    expect(validate(input), name).toBe(true);
    expect(validate(rest), name).toBe(false);
    expect(validate({ ...rest, expectedVersion: version }), name).toBe(false);
    expect(validate({ ...input, expectedVersion: version }), name).toBe(false);
    expect(validate({ ...rest, version: String(version) }), name).toBe(false);
  }
});
