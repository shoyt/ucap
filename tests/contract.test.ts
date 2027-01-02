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

it("compiles the complete runtime schema set and requires source lineage only for Git evidence", async () => {
  const { readFileSync } = await import("node:fs");
  const { Ajv } = await import("ajv");
  const { default: formats } = await import("ajv-formats");
  const { sourceFor, snapshot } = await import("@ucap/core");
  const doc = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  const ajv = new Ajv({ allErrors: false });
  formats.default(ajv);
  for (const [key, schema] of Object.entries(doc.components.schemas))
    ajv.addSchema(schema as object, `#/components/schemas/${key}`);
  for (const routes of Object.values(doc.paths) as Record<
    string,
    {
      responses: Record<string, { content: Record<string, { schema: object }> }>;
      requestBody?: { content: Record<string, { schema: object }> };
    }
  >[])
    for (const op of Object.values(routes)) {
      const response = op.responses["200"]?.content["application/json"];
      if (!response) throw Error("Missing response");
      ajv.compile(response.schema);
      if (op.requestBody) {
        const input = op.requestBody.content["application/json"];
        if (!input) throw Error("Missing request");
        ajv.compile(input.schema);
      }
    }
  const check = ajv.compile(doc.components.schemas.Evidence.properties.manifest);
  // Current-shape synthetic manifest tests conditional lineage.
  const id = "e0b04101-cffd-49e3-af35-84278a5ad64f";
  const manifest = {
    fixture: "git-good",
    snapshotDigest: snapshot("git-good"),
    source: sourceFor("git-good"),
    profile: "fixture@1.0.0",
    imageId: `sha256:${"1".repeat(64)}`,
    evaluator: "ucap-static@1.1.0",
    runtime: "node@26.15.1",
    method: "independent-static",
    classification: "synthetic",
    scope: "approved-fixtures",
    constraints: { network: "none", cpu: 0.5, memoryMiB: 256, processes: 64, deadlineSeconds: 120 },
    observedAt: "2027-01-01T00:00:00Z",
    collectionAuthorization: id,
    assessmentId: id,
    assetId: id,
    retention: "synthetic-local",
    limitations: "Declarations only. No runtime or full-framework conclusion.",
  };
  expect(check(manifest), JSON.stringify(check.errors)).toBe(true);
  const { source, ...noSource } = manifest;
  expect(check(noSource)).toBe(false);
  expect(
    check({
      ...manifest,
      fixture: "git-bad",
      snapshotDigest: snapshot("git-bad"),
      source: sourceFor("git-bad"),
    }),
  ).toBe(true);
  expect(check({ ...noSource, fixture: "git-bad" })).toBe(false);
  expect(check({ ...manifest, fixture: "good" })).toBe(false);
  expect(check({ ...noSource, fixture: "good", snapshotDigest: snapshot("good") })).toBe(true);
  expect(check({ ...manifest, source: { ...source, commit: "invalid" } })).toBe(false);
});

it("requires exact access receipts and limits one-time secrets to fresh credential issuance", async () => {
  const { readFileSync } = await import("node:fs");
  const { Ajv } = await import("ajv");
  const { default: formats } = await import("ajv-formats");
  const doc = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  const ajv = new Ajv();
  formats.default(ajv);
  for (const [key, schema] of Object.entries(doc.components.schemas))
    ajv.addSchema(schema as object, `#/components/schemas/${key}`);
  const ordinary = ajv.getSchema("#/components/schemas/AccessResult");
  const credential = ajv.getSchema("#/components/schemas/CredentialResult");
  expect(ordinary).toBeDefined();
  expect(credential).toBeDefined();
  if (!ordinary || !credential) throw Error("Missing receipt contract");
  const base = { id: "12345678-1234-1234-1234-123456789abc", version: 2, replayed: false };
  const replay = { ...base, replayed: true };
  const issued = { ...base, token: "A".repeat(43), expiresAt: "2027-01-02T12:34:56.123456+00:00" };
  expect(ordinary(base)).toBe(true);
  expect(ordinary(replay)).toBe(true);
  expect(ordinary(issued)).toBe(false);
  expect(credential(issued)).toBe(true);
  expect(credential(replay)).toBe(true);
  for (const invalid of [
    base,
    { ...issued, replayed: true },
    { ...issued, token: "invalid" },
    { ...issued, expiresAt: "2027-02-29T12:00:00Z" },
    { ...issued, version: 0 },
    { ...issued, extra: true },
  ])
    expect(credential(invalid)).toBe(false);
  for (const key of Object.keys(issued)) {
    const missing: Record<string, unknown> = { ...issued };
    delete missing[key];
    expect(credential(missing)).toBe(false);
  }
  const routes = Object.values(doc.paths).flatMap((verbs) =>
    Object.values(
      verbs as Record<
        string,
        {
          operationId: string;
          responses: Record<string, { content: Record<string, { schema: { $ref?: string } }> }>;
        }
      >,
    ),
  );
  expect(
    routes
      .filter(
        (op) =>
          op.responses["200"].content["application/json"].schema.$ref ===
          "#/components/schemas/CredentialResult",
      )
      .map((op) => op.operationId),
  ).toEqual(["adminRotate"]);
});
