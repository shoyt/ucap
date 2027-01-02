import { beforeEach, expect, it, vi } from "vitest";
import { command } from "./worker-command-probe.js";

const adapters = vi.hoisted(() => ({
  claim: vi.fn(),
  fail: vi.fn(),
  target: vi.fn(),
  end: vi.fn(),
}));
vi.mock("@ucap/core", () => ({ claim: adapters.claim, fail: adapters.fail }));
vi.mock("../apps/worker/src/dispatch.js", () => ({
  pool: { end: adapters.end },
  target: adapters.target,
}));

const job = {
  jobId: "11111111-1111-4111-8111-111111111111",
  fence: "22222222-2222-4222-8222-222222222222",
};
const target = { fixture: "git-good", snapshotDigest: "a".repeat(64) };
const pool = { end: adapters.end };
const run = () => command(() => import("../apps/worker/src/claim.js"));

beforeEach(() => {
  vi.resetAllMocks();
  adapters.claim.mockResolvedValue(job);
  adapters.target.mockResolvedValue(target);
  adapters.fail.mockResolvedValue(undefined);
  adapters.end.mockResolvedValue(undefined);
});

it("emits only the exact claimed job fence fixture and snapshot after authorization", async () => {
  expect(await run()).toEqual({
    code: 0,
    logs: [[JSON.stringify({ ...job, ...target })]],
    errors: [],
  });
  expect(adapters.claim.mock.calls).toEqual([[pool]]);
  expect(adapters.target.mock.calls).toEqual([[job]]);
  expect(adapters.fail).not.toHaveBeenCalled();
  expect(adapters.end).toHaveBeenCalledTimes(1);
  const order = [adapters.claim, adapters.target, adapters.end].map(
    (m) => m.mock.invocationCallOrder[0],
  );
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("returns an explicit null only for an idle queue and closes the pool", async () => {
  adapters.claim.mockResolvedValueOnce(null);
  expect(await run()).toEqual({ code: 0, logs: [["null"]], errors: [] });
  expect(adapters.claim.mock.calls).toEqual([[pool]]);
  expect(adapters.target).not.toHaveBeenCalled();
  expect(adapters.fail).not.toHaveBeenCalled();
  expect(adapters.end).toHaveBeenCalledTimes(1);
});

it("fails the exact fence with sanitized scope or interrupted reason and never publishes an invalid claim", async () => {
  for (const [error, reason] of [
    [Error("SCOPE_REVOKED"), "SCOPE_REVOKED"],
    [Error("private synthetic details"), "INTERRUPTED"],
    ["SCOPE_REVOKED", "INTERRUPTED"],
  ]) {
    adapters.target.mockRejectedValueOnce(error);
    expect(await run()).toEqual({ code: 1, logs: [], errors: [] });
    expect(adapters.fail).toHaveBeenLastCalledWith(pool, job.jobId, job.fence, reason);
  }
  expect(adapters.target).toHaveBeenCalledTimes(3);
  expect(adapters.fail).toHaveBeenCalledTimes(3);
  expect(adapters.end).toHaveBeenCalledTimes(3);
});

it("does not invent a claim or expose database failure and still closes after failed finalization", async () => {
  adapters.claim.mockRejectedValueOnce(Error("private connection detail"));
  expect(await run()).toEqual({ code: 1, logs: [], errors: [] });
  expect(adapters.target).not.toHaveBeenCalled();
  expect(adapters.fail).not.toHaveBeenCalled();
  adapters.target.mockRejectedValueOnce(Error("private target detail"));
  adapters.fail.mockRejectedValueOnce(Error("private failure finalization detail"));
  expect(await run()).toEqual({ code: 1, logs: [], errors: [] });
  expect(adapters.fail.mock.calls).toEqual([[pool, job.jobId, job.fence, "INTERRUPTED"]]);
  expect(adapters.end).toHaveBeenCalledTimes(2);
});
