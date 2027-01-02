import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { profileFor, snapshot, sourceFor } from "../packages/core/src/profile.js";

const adapters = vi.hoisted(() => ({
  readAttempt: vi.fn(),
  target: vi.fn(),
  completionTarget: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  rules: vi.fn(),
  transaction: vi.fn(),
  complete: vi.fn(),
  fail: vi.fn(),
  prepare: vi.fn(),
  commit: vi.fn(),
  store: vi.fn(),
  keys: vi.fn(),
}));
vi.mock("@ucap/core", async () => ({
  ...(await import("../packages/core/src/profile.js")),
  rules: adapters.rules,
  transaction: adapters.transaction,
  complete: adapters.complete,
  fail: adapters.fail,
}));
vi.mock("@ucap/evidence", () => ({
  EvidenceStore: class {
    prepare = adapters.prepare;
    commit = adapters.commit;
    constructor(...args: unknown[]) {
      adapters.store(...args);
    }
  },
  MountedKeys: class {
    constructor(...args: unknown[]) {
      adapters.keys(...args);
    }
  },
}));
vi.mock("../apps/worker/src/dispatch.js", () => ({
  pool: { end: adapters.end },
  readAttempt: adapters.readAttempt,
  target: adapters.target,
  completionTarget: adapters.completionTarget,
}));

const context = {
  organizationId: randomUUID(),
  actorId: randomUUID(),
  assetId: randomUUID(),
  correlationId: randomUUID(),
};
const jobId = randomUUID();
const fence = randomUUID();
const evidenceId = randomUUID();
const imageId = `sha256:${"a".repeat(64)}`;
const prepared = { evidenceId };
const client = { query: adapters.query };

function fixture(fixture = "good") {
  const scope = {
    ...context,
    fixture,
    profile: profileFor(fixture),
    snapshotDigest: snapshot(fixture),
  };
  const procedures =
    fixture === "ai-good"
      ? ["agent-tools", "skill-permissions", "mcp-transport"]
      : ["container-user", "lock-consistency"];
  const rules = procedures.map((procedure, index) => ({
    procedure,
    controlId: `CONTROL-${index + 1}`,
    weight: 1,
    mandatory: true,
    critical: true,
    requirement: "Synthetic requirement",
    relatedTask: "Synthetic mapping",
    limitation: "Synthetic scope",
  }));
  const result = {
    version: 1,
    observations: procedures.map((procedure) => ({
      procedure,
      outcome: "verified",
      detail: "Synthetic declaration",
    })),
  };
  return { scope, rules, result, job: { jobId, fence, imageId, result } };
}

function reset(fixtureName = "good") {
  for (const mock of Object.values(adapters)) mock.mockReset();
  const f = fixture(fixtureName);
  adapters.readAttempt.mockResolvedValue(f.job);
  adapters.target.mockResolvedValue(f.scope);
  adapters.completionTarget.mockResolvedValue(f.scope);
  adapters.rules.mockResolvedValue(f.rules);
  adapters.prepare.mockResolvedValue(prepared);
  adapters.commit.mockResolvedValue(evidenceId);
  adapters.transaction.mockImplementation(async (_pool, callback) => callback(client));
  adapters.query.mockResolvedValue({});
  adapters.complete.mockResolvedValue(undefined);
  adapters.fail.mockResolvedValue(undefined);
  adapters.end.mockResolvedValue(undefined);
  return f;
}

async function run() {
  const previous = process.exitCode;
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    process.exitCode = 0;
    vi.resetModules();
    await import("../apps/worker/src/finish.js");
    return { exitCode: process.exitCode, errors: error.mock.calls.slice() };
  } finally {
    process.exitCode = previous;
    error.mockRestore();
  }
}
afterEach(() => vi.restoreAllMocks());

function expectFailure(code: string, output: Awaited<ReturnType<typeof run>>) {
  expect(output).toEqual({ exitCode: 1, errors: [[JSON.stringify({ jobId, code })]] });
  expect(adapters.fail).toHaveBeenCalledWith({ end: adapters.end }, jobId, fence, code);
  expect(adapters.end).toHaveBeenCalledTimes(1);
  expect(adapters.complete).not.toHaveBeenCalled();
}

it("publishes approved profile and source lineage through the fenced transaction", async () => {
  for (const fixtureName of ["good", "git-good", "ucap", "ai-good"]) {
    const f = reset(fixtureName);
    let envelope: unknown;
    let owned: Buffer | undefined;
    adapters.prepare.mockImplementation(async (_scope, bytes: Buffer) => {
      owned = bytes;
      envelope = JSON.parse(bytes.toString("utf8"));
      return prepared;
    });
    expect(await run()).toEqual({ exitCode: 0, errors: [] });
    expect(adapters.keys).toHaveBeenCalledWith("/run/keys");
    expect(adapters.store).toHaveBeenCalledWith(
      { end: adapters.end },
      expect.objectContaining({ directory: "/evidence" }),
    );
    expect(adapters.target.mock.calls).toEqual([[f.job], [f.job]]);
    expect(adapters.rules).toHaveBeenCalledWith({ end: adapters.end }, f.scope.profile);
    const source = sourceFor(fixtureName);
    expect(envelope).toEqual({
      result: f.result,
      manifest: {
        imageId,
        profile: f.scope.profile,
        fixture: fixtureName,
        snapshotDigest: f.scope.snapshotDigest,
        ...(source ? { source } : {}),
        evaluator: "ucap-static@1.1.0",
        runtime: "node@26.15.1",
        method: "independent-static",
        classification: fixtureName === "ucap" ? "internal-configuration" : "synthetic",
        scope: "approved-fixtures",
        constraints: {
          network: "none",
          cpu: 0.5,
          memoryMiB: 256,
          processes: 64,
          deadlineSeconds: 120,
        },
        observedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        collectionAuthorization: context.actorId,
        assessmentId: jobId,
        assetId: context.assetId,
        retention: "synthetic-local",
        limitations: "Declarations only. No runtime or full-framework conclusion.",
      },
    });
    expect(owned?.every((byte) => byte === 0)).toBe(true);
    expect(adapters.prepare).toHaveBeenCalledWith(
      { ...f.scope, assessmentId: jobId, purpose: "static.v1" },
      expect.any(Buffer),
    );
    expect(adapters.completionTarget).toHaveBeenCalledWith(f.job, context.organizationId, client);
    expect(adapters.commit).toHaveBeenCalledWith(client, prepared);
    const [statement, values] = adapters.query.mock.calls[0];
    expect(statement).toBe(
      "INSERT INTO reports(assessment_id,evidence_id,manifest,outcomes) VALUES($1,$2,$3,$4)",
    );
    expect(values.slice(0, 2)).toEqual([jobId, evidenceId]);
    expect(values[2]).toEqual((envelope as { manifest: unknown }).manifest);
    expect(JSON.parse(values[3])).toEqual(f.rules.map((rule) => ({ ...rule, state: "verified" })));
    expect(adapters.complete).toHaveBeenCalledWith(client, jobId, fence);
    const order = [
      adapters.prepare,
      adapters.transaction,
      adapters.completionTarget,
      adapters.commit,
      adapters.query,
      adapters.complete,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(adapters.fail).not.toHaveBeenCalled();
    expect(adapters.end).toHaveBeenCalledTimes(1);
  }
});

it("rejects revoked sandbox and malformed admissions before preparing evidence", async () => {
  let f = reset();
  adapters.target.mockRejectedValueOnce(Error("SCOPE_REVOKED"));
  expectFailure("SCOPE_REVOKED", await run());
  expect(adapters.prepare).not.toHaveBeenCalled();
  for (const patch of [
    { error: "synthetic failure" },
    { imageId: ["fixture-image"] },
    { imageId: [imageId] },
    { imageId: "sha256:foreign" },
    { result: { version: 2, observations: [] } },
  ]) {
    f = reset();
    adapters.readAttempt.mockResolvedValueOnce({ ...f.job, ...patch });
    expectFailure("error" in patch ? "SANDBOX_FAILED" : "INVALID_RESULT", await run());
    expect(adapters.prepare).not.toHaveBeenCalled();
    expect(adapters.rules).not.toHaveBeenCalled();
    expect(adapters.transaction).not.toHaveBeenCalled();
  }
  reset();
  adapters.rules.mockResolvedValueOnce([]);
  expectFailure("STORAGE_ERROR", await run());
  expect(adapters.prepare).not.toHaveBeenCalled();
});

it("fails closed across preparation authorization commit report and lease failures", async () => {
  for (const stage of ["prepare", "target", "completionTarget", "commit", "query", "complete"]) {
    reset();
    const failure = Error(
      stage === "target" || stage === "completionTarget"
        ? "SCOPE_REVOKED"
        : "private synthetic exception",
    );
    if (stage === "target")
      adapters.target.mockResolvedValueOnce(fixture().scope).mockRejectedValueOnce(failure);
    else adapters[stage as keyof typeof adapters].mockRejectedValueOnce(failure);
    const output = await run();
    const code =
      stage === "target" || stage === "completionTarget" ? "SCOPE_REVOKED" : "STORAGE_ERROR";
    expect(output).toEqual({ exitCode: 1, errors: [[JSON.stringify({ jobId, code })]] });
    expect(adapters.fail).toHaveBeenCalledWith({ end: adapters.end }, jobId, fence, code);
    expect(adapters.end).toHaveBeenCalledTimes(1);
    const bytes = adapters.prepare.mock.calls[0]?.[1] as Buffer;
    expect(bytes.every((byte) => byte === 0)).toBe(true);
    if (stage === "prepare" || stage === "target")
      expect(adapters.transaction).not.toHaveBeenCalled();
    if (["prepare", "target", "completionTarget"].includes(stage))
      expect(adapters.commit).not.toHaveBeenCalled();
    if (["prepare", "target", "completionTarget", "commit"].includes(stage))
      expect(adapters.query).not.toHaveBeenCalled();
    if (stage !== "complete") expect(adapters.complete).not.toHaveBeenCalled();
  }
});

it("closes the pool without exposing input or unexpected failure contents", async () => {
  reset();
  adapters.readAttempt.mockRejectedValueOnce(Error("private synthetic input"));
  expect(await run()).toEqual({ exitCode: 1, errors: [] });
  expect(adapters.target).not.toHaveBeenCalled();
  expect(adapters.fail).not.toHaveBeenCalled();
  expect(adapters.end).toHaveBeenCalledTimes(1);
  reset();
  adapters.target.mockRejectedValueOnce(Error("private synthetic target failure"));
  adapters.fail.mockRejectedValueOnce(Error("private synthetic persistence failure"));
  expect(await run()).toEqual({ exitCode: 1, errors: [] });
  expect(adapters.fail).toHaveBeenCalledWith({ end: adapters.end }, jobId, fence, "STORAGE_ERROR");
  expect(adapters.end).toHaveBeenCalledTimes(1);
});
