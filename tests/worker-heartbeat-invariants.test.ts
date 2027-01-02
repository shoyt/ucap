import { beforeEach, expect, it, vi } from "vitest";
import { command } from "./worker-command-probe.js";

const adapters = vi.hoisted(() => ({
  read: vi.fn(),
  target: vi.fn(),
  renew: vi.fn(),
  end: vi.fn(),
}));
vi.mock("@ucap/core", () => ({ renew: adapters.renew }));
vi.mock("../apps/worker/src/dispatch.js", () => ({
  pool: { end: adapters.end },
  readAttempt: adapters.read,
  target: adapters.target,
}));
const pool = { end: adapters.end };
const attempt = {
  jobId: "11111111-1111-4111-8111-111111111111",
  fence: "22222222-2222-4222-8222-222222222222",
};
const run = () => command(() => import("../apps/worker/src/heartbeat.js"));
beforeEach(() => {
  vi.resetAllMocks();
  adapters.read.mockResolvedValue(attempt);
  adapters.target.mockResolvedValue({ fixture: "git-good", snapshotDigest: "a".repeat(64) });
  adapters.renew.mockResolvedValue(true);
  adapters.end.mockResolvedValue(undefined);
});

it("renews only the exact authorized attempt and returns the actual database result", async () => {
  for (const active of [true, false]) {
    adapters.renew.mockResolvedValueOnce(active);
    expect(await run()).toEqual({ code: 0, logs: [[JSON.stringify({ active })]], errors: [] });
    expect(adapters.read).toHaveBeenLastCalledWith();
    expect(adapters.target).toHaveBeenLastCalledWith(attempt);
    expect(adapters.renew).toHaveBeenLastCalledWith(pool, attempt.jobId, attempt.fence);
  }
  expect(adapters.end).toHaveBeenCalledTimes(2);
  const order = [adapters.read, adapters.target, adapters.renew, adapters.end].map(
    (m) => m.mock.invocationCallOrder[0],
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("withholds renewal after invalid input or revoked target and emits only inactive on exceptions", async () => {
  adapters.read.mockRejectedValueOnce(Error("private malformed input"));
  expect(await run()).toEqual({ code: 0, logs: [['{"active":false}']], errors: [] });
  expect(adapters.target).not.toHaveBeenCalled();
  expect(adapters.renew).not.toHaveBeenCalled();
  adapters.target.mockRejectedValueOnce(Error("SCOPE_REVOKED"));
  expect(await run()).toEqual({ code: 0, logs: [['{"active":false}']], errors: [] });
  expect(adapters.renew).not.toHaveBeenCalled();
  adapters.renew.mockRejectedValueOnce(Error("private database details"));
  expect(await run()).toEqual({ code: 0, logs: [['{"active":false}']], errors: [] });
  expect(adapters.renew.mock.calls).toEqual([[pool, attempt.jobId, attempt.fence]]);
  expect(adapters.end).toHaveBeenCalledTimes(3);
});
