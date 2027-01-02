import { expect, it, vi } from "vitest";
import { advanceRotation } from "../apps/worker/src/rotation.js";

const adapters = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  query: vi.fn(),
  transaction: vi.fn(),
  keys: vi.fn(),
  store: vi.fn(),
  fingerprint: vi.fn(),
  activate: vi.fn(),
  rewrap: vi.fn(),
}));
vi.mock("@ucap/core", () => ({ transaction: adapters.transaction }));
vi.mock("@ucap/evidence", () => ({
  MountedKeys: class {
    fingerprint = adapters.fingerprint;
    constructor(...args: unknown[]) {
      adapters.keys(...args);
    }
  },
  EvidenceStore: class {
    activate = adapters.activate;
    rewrapBatch = adapters.rewrap;
    constructor(...args: unknown[]) {
      adapters.store(...args);
    }
  },
}));

const actor = {
  actorId: "12345678-4321-4321-9876-000000000001",
  correlationId: "12345678-4321-4321-9876-000000000002",
};
const base = {
  id: "12345678-4321-4321-9876-000000000003",
  target: 7,
  version: 3,
  state: "queued",
  fingerprint: "b".repeat(64),
  ...actor,
};
const pool = { query: adapters.poolQuery } as unknown as Parameters<typeof advanceRotation>[0];
const db = { query: adapters.query };
const select = `SELECT id,target,version,state,fingerprint,actor AS "actorId",correlation_id AS "correlationId"
    FROM rotations WHERE state IN ('queued','running') LIMIT 1`;
const transition = `UPDATE rotations SET state=$4,version=version+1,updated_at=clock_timestamp(),
      activated=activated OR $4='running'
      WHERE id=$1 AND version=$2 AND state=$3`;
const event =
  "INSERT INTO rotation_events(rotation_id,version,actor,correlation_id,state) VALUES($1,$2,$3,$4,$5)";
const fence = `SELECT 1 FROM rotations WHERE id=$1 AND version=$2 AND state='running'
        AND target=(SELECT version FROM evidence_key_versions WHERE active) FOR SHARE`;
const remaining =
  "SELECT 1 FROM evidence_objects WHERE state='verified' AND key_version<>$1 LIMIT 1";

function reset(state = "queued") {
  for (const mock of Object.values(adapters)) mock.mockReset();
  const job = { ...base, state };
  adapters.poolQuery.mockResolvedValue({ rows: [job] });
  adapters.query.mockResolvedValue({ rowCount: 1 });
  adapters.fingerprint.mockResolvedValue(job.fingerprint);
  adapters.transaction.mockImplementation(async (_pool, callback) => callback(db));
  adapters.activate.mockImplementation(async (_actor, _target, callback) => callback(db));
  adapters.rewrap.mockImplementation(async (_actor, _limit, callback) => {
    await callback(db);
    await callback(db);
  });
  return job;
}
async function run() {
  const [result] = await Promise.allSettled([advanceRotation(pool)]);
  expect(result).toEqual({ status: "fulfilled", value: undefined });
}
function transitionCalls(state: string, next: string) {
  return [
    [transition, [base.id, base.version, state, next]],
    [event, [base.id, base.version + 1, actor.actorId, actor.correlationId, next]],
  ];
}

it("keeps an idle rotation poll free of key access and state updates", async () => {
  reset();
  adapters.poolQuery.mockResolvedValueOnce({ rows: [] });
  await run();
  expect(adapters.poolQuery.mock.calls).toEqual([[select]]);
  for (const action of [
    adapters.keys,
    adapters.store,
    adapters.fingerprint,
    adapters.activate,
    adapters.rewrap,
    adapters.transaction,
    adapters.query,
  ])
    expect(action).not.toHaveBeenCalled();
});

it("binds queued activation to the exact job key fence and audit transaction", async () => {
  reset();
  await run();
  expect(adapters.poolQuery.mock.calls).toEqual([[select]]);
  expect(adapters.keys.mock.calls).toEqual([["/run/keys"]]);
  expect(adapters.store).toHaveBeenCalledTimes(1);
  const [database, options] = adapters.store.mock.calls[0];
  expect(database).toBe(pool);
  expect(options.directory).toBe("/evidence");
  expect(options.keys.fingerprint).toBe(adapters.fingerprint);
  expect(adapters.fingerprint.mock.calls).toEqual([[base.target]]);
  expect(adapters.activate).toHaveBeenCalledTimes(1);
  expect(adapters.activate).toHaveBeenCalledWith(actor, base.target, expect.any(Function));
  expect(adapters.query.mock.calls).toEqual(transitionCalls("queued", "running"));
  expect(adapters.rewrap).not.toHaveBeenCalled();
  expect(adapters.transaction).not.toHaveBeenCalled();
  const order = [adapters.fingerprint, adapters.activate, adapters.query].map(
    (mock) => mock.mock.invocationCallOrder[0],
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("fences every running envelope write and completes only after no verified old-key objects remain", async () => {
  for (const outstanding of [true, false]) {
    reset("running");
    adapters.query
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: outstanding ? 1 : 0 });
    await run();
    expect(adapters.fingerprint.mock.calls).toEqual([[base.target]]);
    expect(adapters.activate).not.toHaveBeenCalled();
    expect(adapters.rewrap).toHaveBeenCalledTimes(1);
    expect(adapters.rewrap).toHaveBeenCalledWith(actor, 8, expect.any(Function));
    expect(adapters.transaction).toHaveBeenCalledTimes(1);
    expect(adapters.transaction).toHaveBeenCalledWith(pool, expect.any(Function));
    expect(adapters.query.mock.calls).toEqual([
      [fence, [base.id, base.version]],
      [fence, [base.id, base.version]],
      [remaining, [base.target]],
      ...(!outstanding ? transitionCalls("running", "completed") : []),
    ]);
    expect(adapters.rewrap.mock.invocationCallOrder[0]).toBeLessThan(
      adapters.transaction.mock.invocationCallOrder[0],
    );
  }
});

it("refuses superseded activation envelope writes and completion without publishing an audit event", async () => {
  reset();
  adapters.query.mockResolvedValueOnce({ rowCount: 0 });
  await run();
  expect(adapters.query.mock.calls).toEqual([transitionCalls("queued", "running")[0]]);
  expect(adapters.transaction).not.toHaveBeenCalled();
  reset("running");
  adapters.query.mockResolvedValueOnce({ rowCount: 0 });
  await run();
  expect(adapters.query.mock.calls).toEqual([[fence, [base.id, base.version]]]);
  expect(adapters.transaction).not.toHaveBeenCalled();
  reset("running");
  adapters.query
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 0 })
    .mockResolvedValueOnce({ rowCount: 0 });
  await run();
  expect(adapters.query.mock.calls).toEqual([
    [fence, [base.id, base.version]],
    [fence, [base.id, base.version]],
    [remaining, [base.target]],
    transitionCalls("running", "completed")[0],
  ]);
  expect(adapters.transaction).toHaveBeenCalledTimes(1);
});

it("records a bounded failed transition on key or storage failure and honors a concurrent cancellation", async () => {
  for (const cause of ["fingerprint", "key", "activate", "rewrap"]) {
    const state = cause === "rewrap" ? "running" : "queued";
    reset(state);
    if (cause === "fingerprint") adapters.fingerprint.mockResolvedValueOnce("foreign");
    if (cause === "key") adapters.fingerprint.mockRejectedValueOnce(Error("synthetic key failure"));
    if (cause === "activate")
      adapters.activate.mockRejectedValueOnce(Error("synthetic storage failure"));
    if (cause === "rewrap")
      adapters.rewrap.mockRejectedValueOnce(Error("synthetic storage failure"));
    await run();
    expect(adapters.transaction).toHaveBeenCalledTimes(1);
    expect(adapters.query.mock.calls).toEqual(transitionCalls(state, "failed"));
    if (cause === "key" || cause === "fingerprint") {
      expect(adapters.activate).not.toHaveBeenCalled();
      expect(adapters.rewrap).not.toHaveBeenCalled();
    }
  }
  reset("running");
  adapters.query
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockRejectedValueOnce(Error("synthetic remaining read failure"));
  await run();
  expect(adapters.transaction).toHaveBeenCalledTimes(2);
  expect(adapters.query.mock.calls).toEqual([
    [fence, [base.id, base.version]],
    [fence, [base.id, base.version]],
    [remaining, [base.target]],
    ...transitionCalls("running", "failed"),
  ]);
  reset();
  adapters.fingerprint.mockResolvedValueOnce("foreign");
  adapters.query.mockResolvedValueOnce({ rowCount: 0 });
  await run();
  expect(adapters.query.mock.calls).toEqual([transitionCalls("queued", "failed")[0]]);
  expect(adapters.transaction).toHaveBeenCalledTimes(1);
});

it("propagates actual database failure to the resident worker instead of reporting completion", async () => {
  reset();
  adapters.poolQuery.mockRejectedValueOnce(Error("synthetic database failure"));
  expect(await Promise.allSettled([advanceRotation(pool)])).toMatchObject([
    { status: "rejected", reason: { message: "synthetic database failure" } },
  ]);
  expect(adapters.keys).not.toHaveBeenCalled();
  reset();
  adapters.fingerprint.mockResolvedValueOnce("foreign");
  adapters.transaction.mockRejectedValueOnce(Error("synthetic transaction failure"));
  expect(await Promise.allSettled([advanceRotation(pool)])).toMatchObject([
    { status: "rejected", reason: { message: "synthetic transaction failure" } },
  ]);
  expect(adapters.query).not.toHaveBeenCalled();
});
