import { beforeEach, expect, it, vi } from "vitest";
import { command } from "./worker-command-probe.js";

const adapters = vi.hoisted(() => ({ query: vi.fn(), end: vi.fn(), pool: vi.fn() }));
vi.mock("@ucap/core", () => ({ createPool: adapters.pool }));
const pool = { query: adapters.query, end: adapters.end };
const query = "SELECT 1 FROM worker_status WHERE seen_at>now()-interval '12 seconds' LIMIT 1";
const run = () => command(() => import("../apps/worker/src/health.js"));

beforeEach(() => {
  vi.resetAllMocks();
  adapters.pool.mockReturnValue(pool);
  adapters.query.mockResolvedValue({ rowCount: 1 });
  adapters.end.mockResolvedValue(undefined);
});

it("requires actual recent worker presence and always closes the probe connection", async () => {
  for (const count of [1, 0, null]) {
    adapters.query.mockResolvedValueOnce({ rowCount: count });
    expect(await run()).toEqual({ code: count ? 0 : 1, logs: [], errors: [] });
    expect(adapters.query).toHaveBeenLastCalledWith(query);
  }
  expect(adapters.pool).toHaveBeenCalledTimes(3);
  expect(adapters.end).toHaveBeenCalledTimes(3);
});

it("reports dependency failure only via a nonzero exit without leaking details", async () => {
  adapters.query.mockRejectedValueOnce(Error("private database detail"));
  expect(await run()).toEqual({ code: 1, logs: [], errors: [] });
  expect(adapters.query.mock.calls).toEqual([[query]]);
  expect(adapters.end).toHaveBeenCalledTimes(1);
});
