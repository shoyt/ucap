import { beforeEach, expect, it, vi } from "vitest";
import { command } from "./worker-command-probe.js";

const adapters = vi.hoisted(() => ({
  pool: vi.fn(),
  recover: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  log: vi.fn(),
  rotation: vi.fn(),
  wait: vi.fn(),
}));
vi.mock("@ucap/core", () => ({
  createPool: adapters.pool,
  recover: adapters.recover,
  log: adapters.log,
}));
vi.mock("node:timers/promises", () => ({ setTimeout: adapters.wait }));
vi.mock("../apps/worker/src/rotation.js", () => ({ advanceRotation: adapters.rotation }));

const pool = { query: adapters.query, end: adapters.end };
const upsert =
  "INSERT INTO worker_status VALUES($1,now()) ON CONFLICT(id) DO UPDATE SET seen_at=excluded.seen_at";
const expire = "DELETE FROM worker_status WHERE seen_at<now()-interval '1 hour'";
const remove = "DELETE FROM worker_status WHERE id=$1";

beforeEach(() => {
  vi.resetAllMocks();
  adapters.pool.mockReturnValue(pool);
  adapters.recover.mockResolvedValue(undefined);
  adapters.query.mockResolvedValue({});
  adapters.rotation.mockResolvedValue(undefined);
  adapters.end.mockResolvedValue(undefined);
});

async function run(cycles: number, signal: "SIGINT" | "SIGTERM") {
  const callbacks = new Map<string, () => void>();
  const realOnce = process.once.bind(process);
  const spy = vi.spyOn(process, "once").mockImplementation((event, callback) => {
    if (event === "SIGINT" || event === "SIGTERM") {
      callbacks.set(event, callback as () => void);
      return process;
    }
    return realOnce(event, callback);
  });
  let ticks = 0;
  adapters.wait.mockImplementation(async () => {
    ticks++;
    if (ticks === cycles) callbacks.get(signal)?.();
    if (ticks > cycles + 1) throw Error("Synthetic supervisor stop was not honored");
  });
  // Also bound a mutant that drops or bypasses the wait entirely.
  let recoveries = 0;
  adapters.recover.mockImplementation(async () => {
    if (++recoveries > cycles + 1) {
      callbacks.get(signal)?.();
      throw Error("Synthetic recovery cycle refused");
    }
  });
  try {
    const result = await command(() => import("../apps/worker/src/main.js"));
    expect(result).toEqual({ code: 0, logs: [], errors: [] });
    expect([...callbacks.keys()]).toEqual(["SIGTERM", "SIGINT"]);
    expect(adapters.wait.mock.calls).toEqual(Array.from({ length: cycles }, () => [2000]));
    expect(adapters.pool).toHaveBeenCalledTimes(1);
    expect(adapters.end).toHaveBeenCalledTimes(1);
    const id = adapters.log.mock.calls[0]?.[1]?.id;
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(adapters.log).toHaveBeenNthCalledWith(1, "worker.start", { id });
    return id as string;
  } finally {
    spy.mockRestore();
  }
}

it("recovers leases publishes a bounded heartbeat rotates evidence and honors trusted supervisor stop", async () => {
  const id = await run(2, "SIGTERM");
  expect(adapters.recover.mock.calls).toEqual([[pool], [pool]]);
  expect(adapters.query.mock.calls).toEqual([
    [upsert, [id]],
    [expire],
    [upsert, [id]],
    [expire],
    [remove, [id]],
  ]);
  expect(adapters.rotation.mock.calls).toEqual([[pool], [pool]]);
  expect(adapters.log.mock.calls).toEqual([["worker.start", { id }]]);
  for (let i = 0; i < 2; i++) {
    const order = [
      adapters.recover.mock.invocationCallOrder[i],
      adapters.query.mock.invocationCallOrder[i * 2],
      adapters.query.mock.invocationCallOrder[i * 2 + 1],
      adapters.rotation.mock.invocationCallOrder[i],
      adapters.wait.mock.invocationCallOrder[i],
    ];
    expect(order).toEqual([...order].sort((a, b) => (a ?? 0) - (b ?? 0)));
  }
  expect(adapters.query.mock.invocationCallOrder.at(-1)).toBeLessThan(
    adapters.end.mock.invocationCallOrder[0] ?? -1,
  );
});

it("continues bounded recovery after dependency failures without publishing misleading work or private details", async () => {
  adapters.recover.mockRejectedValueOnce(Error("private lease recovery detail"));
  adapters.query
    .mockRejectedValueOnce(Error("private status update detail"))
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(Error("private status expiry detail"));
  adapters.rotation.mockRejectedValueOnce(Error("private rotation detail"));
  const id = await run(5, "SIGINT");
  expect(adapters.recover.mock.calls).toEqual(Array.from({ length: 5 }, () => [pool]));
  expect(adapters.query.mock.calls).toEqual([
    [upsert, [id]],
    [upsert, [id]],
    [expire],
    [upsert, [id]],
    [expire],
    [upsert, [id]],
    [expire],
    [remove, [id]],
  ]);
  expect(adapters.rotation.mock.calls).toEqual([[pool], [pool]]);
  expect(adapters.log.mock.calls).toEqual([
    ["worker.start", { id }],
    ...Array.from({ length: 4 }, () => ["worker.unavailable", { id }]),
  ]);
});

it("closes the database pool even when removing the resident heartbeat fails during shutdown", async () => {
  adapters.query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(Error("private stop detail"));
  const id = await run(1, "SIGINT");
  expect(adapters.query.mock.calls).toEqual([[upsert, [id]], [expire], [remove, [id]]]);
  expect(adapters.end).toHaveBeenCalledTimes(1);
  expect(adapters.log.mock.calls).toEqual([["worker.start", { id }]]);
});
