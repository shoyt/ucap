import type { Pool, PoolClient } from "pg";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPool, log, transaction } from "../packages/core/src/index.js";

const adapters = vi.hoisted(() => ({
  read: vi.fn(),
  construct: vi.fn(),
  on: vi.fn(),
}));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    readFileSync: (path: string, encoding: "utf8") => {
      if (path.startsWith("/run/")) return adapters.read(path, encoding);
      return fs.readFileSync(path, encoding);
    },
  };
});
vi.mock("pg", () => ({
  Pool: class {
    constructor(config: unknown) {
      adapters.construct(config);
    }
    on = adapters.on;
  },
}));

const password = "a7".repeat(32);
beforeEach(() => {
  vi.resetAllMocks();
  adapters.read.mockReturnValue(password);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("admits only the three service identities and exact per-role pool configuration", () => {
  for (const role of ["api", "worker", "bootstrap"]) {
    vi.stubEnv("UCAP_ROLE", role);
    expect(() => createPool()).not.toThrow();
    expect(adapters.read).toHaveBeenLastCalledWith(`/run/${role}/password`, "utf8");
    expect(adapters.construct).toHaveBeenLastCalledWith({
      host: "db",
      database: "ucap",
      user: `ucap_${role}`,
      password,
      max: role === "api" ? 8 : 3,
      connectionTimeoutMillis: 2500,
      statement_timeout: 5000,
      idle_in_transaction_session_timeout: 5000,
      application_name: `ucap-${role}`,
    });
    expect(adapters.on).toHaveBeenLastCalledWith("error", expect.any(Function));
  }
  expect(adapters.construct).toHaveBeenCalledTimes(3);
});

it("rejects missing and unrecognized roles before any secret read or connection", () => {
  for (const role of [undefined, "", "root", "API", "../api", "api/password"]) {
    vi.stubEnv("UCAP_ROLE", role);
    expect(() => createPool()).toThrow("Missing service identity");
    expect(adapters.read).not.toHaveBeenCalled();
    expect(adapters.construct).not.toHaveBeenCalled();
  }
});

it("rejects malformed credentials and preserves secret read failure without opening a pool", () => {
  vi.stubEnv("UCAP_ROLE", "api");
  for (const invalid of [
    "",
    "a".repeat(63),
    "a".repeat(65),
    "A".repeat(64),
    "g".repeat(64),
    `${password}\n`,
    ` ${password}`,
  ]) {
    adapters.read.mockReturnValue(invalid);
    expect(() => createPool()).toThrow("Invalid credentials");
    expect(adapters.construct).not.toHaveBeenCalled();
  }
  const missing = Error("synthetic read refusal");
  adapters.read.mockImplementation(() => {
    throw missing;
  });
  expect(() => createPool()).toThrow(missing);
  expect(adapters.construct).not.toHaveBeenCalled();
});

it("logs database errors without forwarding the underlying failure and emits structured fields", () => {
  const capture = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("UCAP_ROLE", "worker");
  expect(() => createPool()).not.toThrow();
  const listener = adapters.on.mock.calls[0]?.[1];
  expect(typeof listener).toBe("function");
  listener(Error("synthetic private connection detail"));
  log("synthetic.event", { count: 2, component: "test" });
  expect(capture).toHaveBeenCalledTimes(2);
  const [failure, event] = capture.mock.calls.map(([entry]) => JSON.parse(entry));
  expect(failure).toEqual({ event: "database.disconnected", time: expect.any(String) });
  expect(event).toEqual({
    event: "synthetic.event",
    time: expect.any(String),
    count: 2,
    component: "test",
  });
  for (const record of [failure, event]) {
    expect(new Date(record.time).toISOString()).toBe(record.time);
  }
});

function database() {
  const query = vi.fn().mockResolvedValue({});
  const release = vi.fn();
  const client = { query, release } as unknown as PoolClient;
  const connect = vi.fn().mockResolvedValue(client);
  return { query, release, client, connect, pool: { connect } as unknown as Pool };
}

it("commits only successful callback work on the acquired client then releases it exactly once", async () => {
  const { query, release, client, connect, pool } = database();
  const value = { result: "synthetic" };
  const work = vi.fn().mockResolvedValue(value);
  const [result] = await Promise.allSettled([transaction(pool, work)]);
  expect(result).toEqual({ status: "fulfilled", value });
  expect(connect).toHaveBeenCalledTimes(1);
  expect(work.mock.calls).toEqual([[client]]);
  expect(query.mock.calls).toEqual([["BEGIN"], ["COMMIT"]]);
  expect(release.mock.calls).toEqual([[false]]);
  const order = [
    connect.mock.invocationCallOrder[0],
    query.mock.invocationCallOrder[0],
    work.mock.invocationCallOrder[0],
    query.mock.invocationCallOrder[1],
    release.mock.invocationCallOrder[0],
  ];
  expect(order.every((v) => typeof v === "number")).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => (a ?? 0) - (b ?? 0)));
});

it("rolls back begin callback and commit failures and preserves the original rejection", async () => {
  for (const stage of ["BEGIN", "work", "COMMIT"]) {
    const { query, release, client, pool } = database();
    const failure = Error(`synthetic ${stage}`);
    query.mockImplementation(async (sql) => {
      if (sql === stage) throw failure;
      return {};
    });
    const work = vi.fn(async () => {
      if (stage === "work") throw failure;
      return "not a successful commit";
    });
    const [result] = await Promise.allSettled([transaction(pool, work)]);
    expect(result).toEqual({ status: "rejected", reason: failure });
    expect(work.mock.calls).toEqual(stage === "BEGIN" ? [] : [[client]]);
    expect(query.mock.calls).toEqual(
      stage === "COMMIT" ? [["BEGIN"], ["COMMIT"], ["ROLLBACK"]] : [["BEGIN"], ["ROLLBACK"]],
    );
    expect(release.mock.calls).toEqual([[false]]);
    expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(
      query.mock.invocationCallOrder.at(-1) ?? Infinity,
    );
  }
});

it("discards an uncertain connection after rollback failure without hiding the original error", async () => {
  const { query, release, pool } = database();
  const failure = Error("synthetic callback refusal");
  query.mockResolvedValueOnce({}).mockRejectedValueOnce(Error("synthetic rollback unavailable"));
  const [result] = await Promise.allSettled([
    transaction(pool, async () => {
      throw failure;
    }),
  ]);
  expect(result).toEqual({ status: "rejected", reason: failure });
  expect(query.mock.calls).toEqual([["BEGIN"], ["ROLLBACK"]]);
  expect(release.mock.calls).toEqual([[true]]);
  expect(release.mock.invocationCallOrder[0]).toBeGreaterThan(
    query.mock.invocationCallOrder.at(-1) ?? Infinity,
  );
});

it("does not run work or release an unacquired client after connect failure", async () => {
  const { query, release, connect, pool } = database();
  const failure = Error("synthetic connect unavailable");
  connect.mockRejectedValueOnce(failure);
  const work = vi.fn();
  const [result] = await Promise.allSettled([transaction(pool, work)]);
  expect(result).toEqual({ status: "rejected", reason: failure });
  expect(connect).toHaveBeenCalledTimes(1);
  expect(work).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
});
