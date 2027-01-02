import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { profileFor, snapshot, sourceFor } from "@ucap/core";
import type { Authenticator } from "@ucap/identity";
import type { Pool, PoolClient } from "pg";
import { beforeEach, expect, it, vi } from "vitest";
import { Resources } from "../apps/api/src/resources.js";

const adapters = vi.hoisted(() => ({
  transaction: vi.fn(),
  enqueue: vi.fn(),
  cancel: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@ucap/core", async (original) => ({
  ...(await original<typeof import("@ucap/core")>()),
  transaction: adapters.transaction,
  enqueue: adapters.enqueue,
  cancel: adapters.cancel,
}));
vi.mock("@ucap/evidence", () => ({
  EvidenceStore: class {
    read = adapters.read;
  },
  MountedKeys: class {},
}));

const actor = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
  sessionId: "00000000-0000-4000-8000-000000000003",
};
const { organizationId, userId, sessionId } = actor;
const assetId = "00000000-0000-4000-8000-000000000004";
const assessmentId = "00000000-0000-4000-8000-000000000005";
const evidenceId = "00000000-0000-4000-8000-000000000006";
const correlation = "00000000-0000-4000-8000-000000000007";
const requester = "00000000-0000-4000-8000-000000000008";
const key = "00000000-0000-4000-8000-000000000009";
const params = { assetId, assessmentId, evidenceId, "Idempotency-Key": key, controlId: "LOCAL-02" };
const fixtureAsset = (fixture = "good") => ({
  assetId,
  fixture,
  name: "synthetic asset",
  snapshotDigest: snapshot(fixture),
});
const job = {
  requestedBy: requester,
  assessmentId,
  assetId,
  status: "completed",
  version: 3,
  errorCode: null,
  evidenceId,
  stale: false,
  fixture: "good",
  snapshotDigest: snapshot("good"),
};
const manifest = {
  assessmentId,
  assetId,
  fixture: "good",
  profile: profileFor("good"),
  snapshotDigest: snapshot("good"),
};
const result = {
  version: 1,
  observations: [
    { procedure: "container-user", outcome: "verified", detail: "synthetic identity" },
    { procedure: "lock-consistency", outcome: "verified", detail: "synthetic lock" },
  ],
};
const rules = [
  {
    procedure: "container-user",
    controlId: "LOCAL-01",
    weight: 1,
    mandatory: true,
    critical: true,
    requirement: "fixture",
    relatedTask: "fixture",
    limitation: "fixture",
  },
  {
    procedure: "lock-consistency",
    controlId: "LOCAL-02",
    weight: 1,
    mandatory: true,
    critical: false,
    requirement: "fixture",
    relatedTask: "fixture",
    limitation: "fixture",
  },
];
const approval = {
  assessmentId,
  evidenceId,
  reviewerId: userId,
  jobVersion: 3,
  ticket: "FIXTURE-123",
  approvedAt: new Date("2027-01-01T00:00:00Z"),
};
const proofScope = { organizationId, assetId, actorId: userId, correlationId: correlation };
const report = (m: unknown = manifest, r: unknown = result) =>
  Buffer.from(JSON.stringify({ manifest: m, result: r }));

beforeEach(() => {
  vi.resetAllMocks();
  adapters.enqueue.mockResolvedValue(undefined);
  adapters.cancel.mockResolvedValue(true);
  adapters.read.mockImplementation(async () => report());
});

function database() {
  const query = vi.fn();
  const require = vi.fn().mockResolvedValue(undefined);
  const transactionQuery = vi.fn();
  const pool = { query } as unknown as Pool;
  const client = { query: transactionQuery } as unknown as PoolClient;
  const identity = { require } as unknown as Authenticator;
  const resource = new Resources(pool, identity);
  adapters.transaction.mockImplementation(
    async (db: Pool, fn: (c: PoolClient) => Promise<unknown>) => {
      expect(db).toBe(pool);
      return fn(client);
    },
  );
  return {
    query,
    require,
    transactionQuery,
    client,
    handle(operation: string, input: unknown = {}, route: Record<string, string> = params) {
      return resource.handle(operation, actor, route, input, correlation);
    },
  };
}

async function successful<T>(pending: Promise<T>): Promise<T> {
  const [outcome] = await Promise.allSettled([pending]);
  expect(outcome.status).toBe("fulfilled");
  if (outcome.status !== "fulfilled") throw Error("Expected synthetic success");
  return outcome.value;
}

async function rejected(pending: Promise<unknown>): Promise<unknown> {
  const [outcome] = await Promise.allSettled([pending]);
  expect(outcome.status).toBe("rejected");
  if (outcome.status !== "rejected") throw Error("Expected synthetic denial");
  return outcome.reason;
}

async function problem(pending: Promise<unknown>, statusCode: number, code: string) {
  expect(await rejected(pending)).toMatchObject({ statusCode, code, message: code });
}

it("limits registry discovery and binds the live principal to review discovery", async () => {
  for (const count of [0, 100, 101]) {
    const db = database();
    const rows = Array.from({ length: count }, (_, i) => ({ assetId: i }));
    db.query.mockResolvedValueOnce({ rows });
    expect(await successful(db.handle("assetRegistry"))).toEqual({
      assets: rows.slice(0, 100),
      truncated: count > 100,
    });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("LIMIT 101"), [
      organizationId,
      userId,
      sessionId,
    ]);
  }
  const db = database();
  const row = { assessmentId, collectedAt: approval.approvedAt };
  db.query.mockResolvedValueOnce({ rows: [row] });
  expect(await successful(db.handle("reviewQueue"))).toEqual([
    { ...row, collectedAt: approval.approvedAt.toISOString() },
  ]);
  expect(db.query).toHaveBeenLastCalledWith(
    expect.stringContaining("sess.revoked_at IS NULL AND sess.expires_at>now()"),
    [organizationId, userId, sessionId],
  );
});

it("enforces asset permission before a scoped resource read", async () => {
  const db = database();
  const asset = fixtureAsset();
  db.query.mockResolvedValueOnce({ rows: [asset] });
  expect(await successful(db.handle("asset"))).toEqual(asset);
  expect(db.require).toHaveBeenCalledWith(actor, "asset.read", assetId);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("organization_id=$1 AND id=$2"), [
    organizationId,
    assetId,
  ]);
  const empty = database();
  empty.query.mockResolvedValueOnce({ rows: [] });
  await problem(empty.handle("asset"), 404, "NOT_FOUND");
  const denial = database();
  const refused = new Error("fixture authorization denial");
  denial.require.mockRejectedValueOnce(refused);
  expect(await rejected(denial.handle("asset"))).toBe(refused);
  expect(denial.query).not.toHaveBeenCalled();
  const unknown = database();
  await problem(unknown.handle("unknown"), 404, "NOT_FOUND");
  expect(unknown.query).not.toHaveBeenCalled();
  await problem(unknown.handle("asset", {}, {}), 404, "NOT_FOUND");
});

it("binds registration intent and returns only the matching idempotent resource", async () => {
  const data = { fixture: "good", name: "synthetic asset" };
  const db = database();
  db.transactionQuery.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({});
  const route = { "Idempotency-Key": key };
  const resource = (await successful(db.handle("register", data, route))) as { id: string };
  expect(resource.id).toMatch(/^[a-f0-9-]{36}$/);
  const digest = createHash("sha256")
    .update(JSON.stringify(["register", undefined, data.fixture, data.name, snapshot("good")]))
    .digest("hex");
  expect(db.require).toHaveBeenCalledWith(actor, "asset.register", undefined);
  expect(db.transactionQuery).toHaveBeenNthCalledWith(
    1,
    "INSERT INTO request_keys VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [userId, key, digest, resource.id],
  );
  expect(db.transactionQuery).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining("INSERT INTO assets"),
    [resource.id, organizationId, data.name, data.fixture, snapshot("good"), userId],
  );
  const replay = database();
  replay.transactionQuery
    .mockResolvedValueOnce({ rowCount: 0 })
    .mockResolvedValueOnce({ rows: [{ resource_id: resource.id }] });
  expect(await successful(replay.handle("register", data, route))).toEqual(resource);
  expect(replay.transactionQuery).toHaveBeenLastCalledWith(
    "SELECT resource_id FROM request_keys WHERE actor=$1 AND key=$2 AND digest=$3",
    [userId, key, digest],
  );
  expect(replay.transactionQuery).toHaveBeenCalledTimes(2);
  const conflict = database();
  conflict.transactionQuery
    .mockResolvedValueOnce({ rowCount: 0 })
    .mockResolvedValueOnce({ rows: [] });
  await problem(conflict.handle("register", data, route), 409, "IDEMPOTENCY_CONFLICT");
  const invalid = database();
  await problem(invalid.handle("register", data, {}), 400, "KEY_REQUIRED");
  expect(invalid.require).not.toHaveBeenCalled();
  await problem(
    invalid.handle("register", { ...data, fixture: "unknown" }, route),
    422,
    "UNAPPROVED_SNAPSHOT",
  );
  expect(invalid.transactionQuery).not.toHaveBeenCalled();
});

it("starts only a pinned snapshot and refuses a changed or saturated queue", async () => {
  const asset = fixtureAsset();
  for (const mode of ["success", "changed", "quota", "foreign"]) {
    adapters.enqueue.mockReset().mockResolvedValue(undefined);
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [asset] });
    db.transactionQuery
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: mode === "changed" ? 0 : 1 });
    const foreign = new Error("fixture queue error");
    if (mode === "quota") adapters.enqueue.mockRejectedValueOnce(new Error("QUEUE_FULL"));
    if (mode === "foreign") adapters.enqueue.mockRejectedValueOnce(foreign);
    const outcome = db.handle("start");
    if (mode === "success") {
      const value = (await successful(outcome)) as { id: string };
      expect(db.transactionQuery).toHaveBeenLastCalledWith(
        expect.stringContaining("snapshot_digest=$7"),
        [
          value.id,
          organizationId,
          assetId,
          userId,
          profileFor("good"),
          correlation,
          snapshot("good"),
        ],
      );
      expect(adapters.enqueue).toHaveBeenCalledWith(db.client, value.id, organizationId);
    } else if (mode === "changed") {
      await problem(outcome, 409, "SNAPSHOT_CHANGED");
      expect(adapters.enqueue).not.toHaveBeenCalled();
    } else if (mode === "quota") await problem(outcome, 429, "QUEUE_FULL");
    else expect(await rejected(outcome)).toBe(foreign);
    expect(db.require).toHaveBeenCalledWith(actor, "assessment.start", assetId);
  }
});

it("uses the supplied version for cancellation and withholds unfinished evidence", async () => {
  for (const changed of [true, false]) {
    adapters.cancel.mockResolvedValueOnce(changed);
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [job] });
    const outcome = db.handle("cancel", { version: 9 });
    if (changed) expect(await successful(outcome)).toEqual({ status: "ok" });
    else await problem(outcome, 409, "VERSION_OR_STATE_CONFLICT");
    expect(db.require).toHaveBeenCalledWith(actor, "assessment.cancel", assetId);
    expect(adapters.cancel).toHaveBeenLastCalledWith(db.client, assessmentId, 9);
  }
  const pending = database();
  pending.query.mockResolvedValueOnce({ rows: [{ ...job, status: "queued" }] });
  expect(await successful(pending.handle("assessment"))).toMatchObject({
    status: "queued",
    report: null,
  });
  const protectedRead = database();
  protectedRead.query.mockResolvedValueOnce({ rows: [{ ...job, status: "queued" }] });
  await problem(protectedRead.handle("evidence"), 404, "NOT_FOUND");
  expect(protectedRead.query).toHaveBeenCalledWith(expect.stringContaining("r.evidence_id=$2"), [
    organizationId,
    evidenceId,
  ]);
  const absent = database();
  absent.query.mockResolvedValueOnce({ rows: [] });
  await problem(absent.handle("assessment"), 404, "NOT_FOUND");
  expect(adapters.read).not.toHaveBeenCalled();
});

it("checks scoped evidence and manifest context before returning reports", async () => {
  const db = database();
  const owned = report();
  adapters.read.mockResolvedValueOnce(owned);
  db.query.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({ rows: rules });
  expect(await successful(db.handle("assessment"))).toMatchObject({
    assessmentId,
    assetId,
    version: 3,
    report: { evidenceId, manifest, gate: "pass", score: 10 },
  });
  expect(db.require.mock.calls).toEqual([
    [actor, "assessment.read", assetId],
    [actor, "evidence.read", assetId],
  ]);
  expect(adapters.read).toHaveBeenCalledWith(proofScope, evidenceId);
  expect(owned.every((byte) => byte === 0)).toBe(true);
  const raw = database();
  raw.query.mockResolvedValueOnce({ rows: [job] });
  expect(await successful(raw.handle("evidence"))).toEqual({ evidenceId, manifest, result });
  expect(raw.query).toHaveBeenCalledTimes(1);
  for (const patch of [
    { assessmentId: requester },
    { assetId: requester },
    { profile: "foreign" },
    { fixture: "bad" },
    { snapshotDigest: "a".repeat(64) },
    { source: {} },
  ]) {
    adapters.read.mockResolvedValueOnce(report({ ...manifest, ...patch }));
    const wrong = database();
    wrong.query.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({ rows: rules });
    await problem(wrong.handle("assessment"), 409, "EVIDENCE_UNAVAILABLE");
  }
  for (const bytes of [Buffer.from("{"), report(manifest, { ...result, version: 2 })]) {
    adapters.read.mockResolvedValueOnce(bytes);
    const invalid = database();
    invalid.query.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({ rows: rules });
    await problem(invalid.handle("assessment"), 409, "EVIDENCE_UNAVAILABLE");
    expect(bytes.every((byte) => byte === 0)).toBe(true);
  }
  const missing = database();
  adapters.read.mockClear();
  missing.query
    .mockResolvedValueOnce({ rows: [{ ...job, evidenceId: null }] })
    .mockResolvedValueOnce({ rows: rules });
  await problem(missing.handle("assessment"), 409, "EVIDENCE_UNAVAILABLE");
  expect(adapters.read).not.toHaveBeenCalled();
  const stale = database();
  stale.query
    .mockResolvedValueOnce({ rows: [{ ...job, stale: true }] })
    .mockResolvedValueOnce({ rows: rules });
  expect(await successful(stale.handle("assessment"))).toMatchObject({
    report: { gate: "blocked", score: 0 },
  });
});

it("permits only current passing independent approval and binds the receipt", async () => {
  const decision = { version: 3, ticket: approval.ticket };
  for (const [patch, input, code, status] of [
    [{ requestedBy: userId }, decision, "FORBIDDEN", 403],
    [{ status: "queued" }, decision, "VERSION_OR_STATE_CONFLICT", 409],
    [{}, { ...decision, version: 2 }, "VERSION_OR_STATE_CONFLICT", 409],
    [{ stale: true }, decision, "GATE_BLOCKED", 409],
  ] as const) {
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [{ ...job, ...patch }] }).mockResolvedValueOnce({
      rows: rules,
    });
    await problem(db.handle("approveAssessment", input), status, code);
    expect(db.query.mock.calls.some(([sql]) => sql.includes("approve_assessment($1"))).toBe(false);
  }
  const db = database();
  db.query
    .mockResolvedValueOnce({ rows: [job] })
    .mockResolvedValueOnce({ rows: rules })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [approval] });
  expect(await successful(db.handle("approveAssessment", decision))).toEqual({
    ...approval,
    approvedAt: approval.approvedAt.toISOString(),
  });
  expect(db.require.mock.calls).toEqual([
    [actor, "assessment.read", assetId],
    [actor, "assessment.approve", assetId],
    [actor, "evidence.read", assetId],
  ]);
  expect(db.query).toHaveBeenNthCalledWith(3, "SELECT approve_assessment($1,$2,$3,$4,$5,$6,$7)", [
    sessionId,
    assessmentId,
    evidenceId,
    job.version,
    approval.ticket,
    key,
    correlation,
  ]);
  expect(db.query).toHaveBeenLastCalledWith(
    expect.stringContaining("WHERE organization_id=$1 AND assessment_id=$2"),
    [organizationId, assessmentId],
  );
  const absent = database();
  absent.query.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({ rows: [] });
  await problem(absent.handle("getApproval"), 404, "NOT_FOUND");
});

it("separates governance reads from independent noncritical current risk acceptance", async () => {
  for (const [operation, input] of [
    ["getGovernance", {}],
    ["governFinding", { action: "remediate" }],
  ] as const) {
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({
      rows: [{ value: { version: 1 } }],
    });
    expect(await successful(db.handle(operation, input))).toEqual({ version: 1 });
    const args = [sessionId, assessmentId, params.controlId];
    if (operation === "getGovernance")
      expect(db.query).toHaveBeenLastCalledWith(
        "SELECT finding_governance($1,$2,$3) AS value",
        args,
      );
    else
      expect(db.query).toHaveBeenLastCalledWith(
        "SELECT govern_finding($1,$2,$3,$4,$5,$6) AS value",
        [...args, key, correlation, input],
      );
  }
  const bad = {
    ...result,
    observations: result.observations.map((observation) => ({ ...observation, outcome: "failed" })),
  };
  const input = { action: "accept", version: 1 };
  for (const [patch, controlId, bytes, status, code] of [
    [{ status: "queued" }, "LOCAL-02", report(), 409, "VERSION_OR_STATE_CONFLICT"],
    [{}, "LOCAL-02", report(), 409, "FINDING_NOT_CURRENT"],
    [{}, "unknown", report(manifest, bad), 409, "FINDING_NOT_CURRENT"],
    [{}, "LOCAL-01", report(manifest, bad), 403, "FORBIDDEN"],
    [{ requestedBy: userId }, "LOCAL-02", report(manifest, bad), 403, "FORBIDDEN"],
  ] as const) {
    adapters.read.mockResolvedValueOnce(bytes);
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [{ ...job, ...patch }] }).mockResolvedValueOnce({
      rows: rules,
    });
    await problem(db.handle("governFinding", input, { ...params, controlId }), status, code);
    expect(db.query.mock.calls.some(([sql]) => sql.includes("govern_finding($1"))).toBe(false);
    // An unfinished assessment never consumed its queued mock evidence read.
    adapters.read.mockReset().mockImplementation(async () => report());
  }
  const db = database();
  adapters.read.mockResolvedValueOnce(report(manifest, bad));
  db.query
    .mockResolvedValueOnce({ rows: [job] })
    .mockResolvedValueOnce({ rows: rules })
    .mockResolvedValueOnce({ rows: [{ value: { version: 2 } }] });
  expect(await successful(db.handle("governFinding", input))).toEqual({ version: 2 });
  expect(db.require).toHaveBeenCalledWith(actor, "risk.accept", assetId);
  expect(db.query).toHaveBeenLastCalledWith("SELECT govern_finding($1,$2,$3,$4,$5,$6) AS value", [
    sessionId,
    assessmentId,
    params.controlId,
    key,
    correlation,
    input,
  ]);
});

const pair = generateKeyPairSync("ed25519");
const publicKey = pair.publicKey
  .export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
const source = sourceFor("git-good");
if (!source) throw Error("Missing pinned synthetic source");

function signedEvent(issuedAt = Math.floor(Date.now() / 1000)) {
  const event = {
    eventId: key,
    version: 1,
    issuedAt,
    repositoryId: source?.repositoryId,
    commit: source?.commit,
    snapshotDigest: snapshot("git-good"),
  };
  const message = Buffer.from(
    JSON.stringify([
      "ucap.ci-event.v1",
      organizationId,
      assetId,
      userId,
      event.version,
      event.eventId,
      event.issuedAt,
      event.repositoryId,
      event.commit,
      event.snapshotDigest,
    ]),
  );
  return {
    event: { ...event, signature: sign(null, message, pair.privateKey).toString("hex") },
    fingerprint: createHash("sha256").update(message).digest("hex"),
  };
}

it("checks signed CI events against pinned source and current scoped binding", async () => {
  const { event, fingerprint } = signedEvent();
  const asset = fixtureAsset("git-good");
  const binding = { publicKey, version: 1 };
  const accepted = database();
  accepted.query
    .mockResolvedValueOnce({ rows: [asset] })
    .mockResolvedValueOnce({ rows: [binding] })
    .mockResolvedValueOnce({ rows: [{ id: assessmentId }] });
  expect(await successful(accepted.handle("submitCiEvent", event))).toEqual({ id: assessmentId });
  expect(accepted.require.mock.calls).toEqual([
    [actor, "asset.read", assetId],
    [actor, "assessment.start", assetId],
  ]);
  expect(accepted.query).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining("organization_id=$1 AND asset_id=$2 AND actor_id=$3 AND enabled"),
    [organizationId, assetId, userId],
  );
  expect(accepted.query).toHaveBeenLastCalledWith(
    "SELECT accept_ci_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS id",
    [
      sessionId,
      assetId,
      event.eventId,
      event.version,
      event.repositoryId,
      event.commit,
      event.snapshotDigest,
      event.issuedAt,
      fingerprint,
      publicKey,
      event.signature,
      correlation,
    ],
  );
  const wrongKey = database();
  wrongKey.query.mockResolvedValueOnce({ rows: [asset] });
  await problem(
    wrongKey.handle("submitCiEvent", event, { ...params, "Idempotency-Key": requester }),
    400,
    "EVENT_KEY_MISMATCH",
  );
  for (const [wrongAsset, patch] of [
    [fixtureAsset("good"), {}],
    [{ ...asset, snapshotDigest: "a".repeat(64) }, {}],
    [{ ...asset, snapshotDigest: "a".repeat(64) }, { snapshotDigest: "a".repeat(64) }],
    [asset, { repositoryId: "foreign" }],
    [asset, { commit: "a".repeat(40) }],
    [asset, { snapshotDigest: "a".repeat(64) }],
  ] as const) {
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [wrongAsset] });
    await problem(db.handle("submitCiEvent", { ...event, ...patch }), 409, "SOURCE_CHANGED");
    expect(db.query).toHaveBeenCalledTimes(1);
  }
  for (const [bindings, patch] of [
    [[], {}],
    [[{ ...binding, version: 2 }], {}],
    [[binding], { signature: "a".repeat(128) }],
  ] as const) {
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [asset] }).mockResolvedValueOnce({ rows: bindings });
    await problem(db.handle("submitCiEvent", { ...event, ...patch }), 403, "INVALID_CI_SIGNATURE");
    expect(db.query).toHaveBeenCalledTimes(2);
  }
  for (const time of [-3600, 3600]) {
    const stale = signedEvent(Math.floor(Date.now() / 1000) + time);
    const db = database();
    db.query.mockResolvedValueOnce({ rows: [asset] }).mockResolvedValueOnce({ rows: [binding] });
    await problem(db.handle("submitCiEvent", stale.event), 409, "STALE_EVENT");
  }
  const receipt = database();
  const stored = { id: assessmentId, ...event };
  receipt.query.mockResolvedValueOnce({ rows: [stored] });
  const route = { ...params, eventId: event.eventId };
  expect(await successful(receipt.handle("getCiEvent", {}, route))).toEqual(stored);
  expect(receipt.query).toHaveBeenCalledWith(
    expect.stringContaining(
      "e.organization_id=$1 AND e.asset_id=$2 AND e.actor_id=$3 AND e.event_id=$4",
    ),
    [organizationId, assetId, userId, event.eventId],
  );
  const missing = database();
  missing.query.mockResolvedValueOnce({ rows: [] });
  await problem(missing.handle("getCiEvent", {}, route), 404, "NOT_FOUND");
});

it("maps bounded SQL errors and preserves unexpected failures", async () => {
  for (const [operation, sqlCode, message, status, code] of [
    ["submitCiEvent", "42501", "fixture", 403, "FORBIDDEN"],
    ["submitCiEvent", "UQ001", "fixture", 429, "QUEUE_FULL"],
    ["submitCiEvent", "P0001", "STALE_EVENT", 409, "STALE_EVENT"],
    ["submitCiEvent", "P0001", "IDEMPOTENCY_CONFLICT", 409, "IDEMPOTENCY_CONFLICT"],
    ["approveAssessment", "42501", "fixture", 403, "FORBIDDEN"],
    ["approveAssessment", "23505", "fixture", 409, "ALREADY_APPROVED"],
    ["approveAssessment", "P0001", "VERSION_OR_STATE_CONFLICT", 409, "VERSION_OR_STATE_CONFLICT"],
    ["approveAssessment", "P0001", "IDEMPOTENCY_CONFLICT", 409, "IDEMPOTENCY_CONFLICT"],
    ["getGovernance", "42501", "fixture", 403, "FORBIDDEN"],
    ["getGovernance", "P0002", "fixture", 404, "NOT_FOUND"],
    ["getGovernance", "P0001", "VERSION_OR_STATE_CONFLICT", 409, "VERSION_OR_STATE_CONFLICT"],
    ["getGovernance", "P0001", "IDEMPOTENCY_CONFLICT", 409, "IDEMPOTENCY_CONFLICT"],
  ] as const) {
    const db = database();
    const { event } = signedEvent();
    const data = operation === "submitCiEvent" ? event : { version: 3, ticket: approval.ticket };
    if (operation === "submitCiEvent")
      db.query
        .mockResolvedValueOnce({ rows: [fixtureAsset("git-good")] })
        .mockResolvedValueOnce({ rows: [{ publicKey, version: 1 }] });
    else {
      db.query.mockResolvedValueOnce({ rows: [job] });
      if (operation === "approveAssessment") db.query.mockResolvedValueOnce({ rows: rules });
    }
    db.query.mockRejectedValueOnce(Object.assign(new Error(message), { code: sqlCode }));
    await problem(db.handle(operation, data), status, code);
  }
  for (const operation of ["submitCiEvent", "approveAssessment", "getGovernance"]) {
    for (const error of [
      Object.assign(new Error("fixture foreign"), { code: "P0001" }),
      Object.assign(new Error("IDEMPOTENCY_CONFLICT"), { code: "unknown" }),
      new Error("fixture failure"),
      { code: "42501" },
    ]) {
      const db = database();
      const data =
        operation === "submitCiEvent"
          ? signedEvent().event
          : { version: 3, ticket: approval.ticket };
      if (operation === "submitCiEvent")
        db.query
          .mockResolvedValueOnce({ rows: [fixtureAsset("git-good")] })
          .mockResolvedValueOnce({ rows: [{ publicKey, version: 1 }] });
      else {
        db.query.mockResolvedValueOnce({ rows: [job] });
        if (operation === "approveAssessment") db.query.mockResolvedValueOnce({ rows: rules });
      }
      db.query.mockRejectedValueOnce(error);
      expect(await rejected(db.handle(operation, data))).toBe(error);
    }
  }
  const absent = database();
  absent.query
    .mockResolvedValueOnce({ rows: [fixtureAsset("git-good")] })
    .mockResolvedValueOnce({ rows: [{ publicKey, version: 1 }] })
    .mockResolvedValueOnce({ rows: [] });
  await problem(absent.handle("submitCiEvent", signedEvent().event), 503, "UNAVAILABLE");
});
