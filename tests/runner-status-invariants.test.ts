import { constants } from "node:fs";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";

const adapters = vi.hoisted(() => ({
  query: vi.fn(),
  end: vi.fn(),
  keys: vi.fn(),
  get: vi.fn(),
  realpath: vi.fn(),
  stat: vi.fn(),
  access: vi.fn(),
  statfs: vi.fn(),
}));
vi.mock("@ucap/core", () => ({
  createPool: () => ({ query: adapters.query, end: adapters.end }),
}));
vi.mock("@ucap/evidence", () => ({
  MountedKeys: class {
    get = adapters.get;
    constructor(...args: unknown[]) {
      adapters.keys(...args);
    }
  },
}));
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  realpath: adapters.realpath,
  stat: adapters.stat,
  access: adapters.access,
  statfs: adapters.statfs,
}));

const id = "fedcba98-7654-4321-9876-0123456789ab";
const select = "SELECT version FROM evidence_key_versions WHERE active AND uses<1048576";
const upsert =
  "INSERT INTO runner_status(id,state) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET state=excluded.state,seen_at=clock_timestamp()";
const expire = "DELETE FROM runner_status WHERE seen_at<now()-interval '1 hour'";
const remove = "DELETE FROM runner_status WHERE id=$1";
const uid = process.getuid?.();
const status = (state: string) => Buffer.from(JSON.stringify({ id, state }));

function reset() {
  for (const mock of Object.values(adapters)) mock.mockReset();
  const key = Buffer.alloc(32, 29);
  adapters.query.mockResolvedValue({ rows: [{ version: 19 }] });
  adapters.end.mockResolvedValue(undefined);
  adapters.get.mockResolvedValue(key);
  adapters.realpath.mockResolvedValue("/evidence");
  adapters.stat.mockResolvedValue({ uid, mode: 0o40700, isDirectory: () => true });
  adapters.access.mockResolvedValue(undefined);
  adapters.statfs.mockResolvedValue({ bavail: 4096, bsize: 4096 });
  return key;
}

async function run(...chunks: Buffer[]) {
  const previous = process.exitCode;
  const stdin = vi
    .spyOn(process, "stdin", "get")
    .mockReturnValue(Readable.from(chunks) as unknown as typeof process.stdin);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    process.exitCode = 0;
    vi.resetModules();
    await import("../apps/worker/src/runner-status.js");
    return {
      exitCode: process.exitCode,
      logs: log.mock.calls.slice(),
      errors: error.mock.calls.slice(),
    };
  } finally {
    process.exitCode = previous;
    stdin.mockRestore();
    log.mockRestore();
    error.mockRestore();
  }
}
afterEach(() => vi.restoreAllMocks());

function success(result: Awaited<ReturnType<typeof run>>) {
  expect(result).toEqual({ exitCode: 0, logs: [[JSON.stringify({ status: "ok" })]], errors: [] });
  expect(adapters.end).toHaveBeenCalledTimes(1);
}
function denied(result: Awaited<ReturnType<typeof run>>) {
  expect(result).toEqual({ exitCode: 1, logs: [], errors: [] });
  expect(adapters.end).toHaveBeenCalledTimes(1);
}

it("bounds and validates the entire runner status message", async () => {
  const ready = status("ready");
  const maximum = Buffer.concat([ready, Buffer.alloc(1024 - ready.length, 32)]);
  reset();
  success(await run(maximum.subarray(0, 29), maximum.subarray(29)));
  expect(adapters.query.mock.calls).toEqual([[select], [upsert, [id, "ready"]], [expire]]);
  for (const bytes of [
    Buffer.concat([maximum, Buffer.from(" ")]),
    Buffer.from(""),
    Buffer.from("{"),
    Buffer.from("null"),
    Buffer.from("false"),
    Buffer.from("[]"),
    Buffer.from(JSON.stringify({ id })),
    Buffer.from(JSON.stringify({ id, state: "ready", extra: true })),
    Buffer.from(JSON.stringify({ id: 1, state: "ready" })),
    Buffer.from(JSON.stringify({ id: [id], state: "ready" })),
    Buffer.from(JSON.stringify({ id: id.toUpperCase(), state: "ready" })),
    Buffer.from(JSON.stringify({ id: id.slice(1), state: "ready" })),
    Buffer.from(JSON.stringify({ id, state: "READY" })),
    Buffer.from(JSON.stringify({ id, state: null })),
    Buffer.concat([
      Buffer.from(`{"id":"${id}","state":"`),
      Buffer.from([0xff]),
      Buffer.from('","state":"ready"}'),
    ]),
  ]) {
    reset();
    denied(await run(bytes));
    expect(adapters.query).not.toHaveBeenCalled();
    expect(adapters.keys).not.toHaveBeenCalled();
  }
  reset();
  denied(await run(maximum, Buffer.from(" ")));
  expect(adapters.query).not.toHaveBeenCalled();
  reset();
  denied(await run());
  expect(adapters.query).not.toHaveBeenCalled();
});

it("probes active key and exact private storage before publishing ready or busy", async () => {
  for (const state of ["ready", "busy"]) {
    const key = reset();
    success(await run(status(state)));
    expect(adapters.query.mock.calls).toEqual([[select], [upsert, [id, state]], [expire]]);
    expect(adapters.keys.mock.calls).toEqual([["/run/keys"]]);
    expect(adapters.get.mock.calls).toEqual([[19]]);
    expect(key.every((byte) => byte === 0)).toBe(true);
    expect(adapters.realpath.mock.calls).toEqual([["/evidence"]]);
    expect(adapters.stat.mock.calls).toEqual([["/evidence"]]);
    expect(adapters.access.mock.calls).toEqual([["/evidence", constants.W_OK | constants.X_OK]]);
    expect(adapters.statfs.mock.calls).toEqual([["/evidence"]]);
    const order = [
      adapters.query,
      adapters.keys,
      adapters.get,
      adapters.realpath,
      adapters.stat,
      adapters.access,
      adapters.statfs,
    ].map((mock) => mock.mock.invocationCallOrder[0]);
    order.push(
      adapters.query.mock.invocationCallOrder[1],
      adapters.query.mock.invocationCallOrder[2],
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  }
});

it("records unavailable or stopped without probing dependencies", async () => {
  for (const state of ["unavailable", "stopped"]) {
    const key = reset();
    adapters.get.mockRejectedValueOnce(Error("private test exception"));
    success(await run(status(state)));
    expect(adapters.query.mock.calls).toEqual(
      state === "stopped" ? [[remove, [id]]] : [[upsert, [id, state]], [expire]],
    );
    for (const probe of [
      adapters.keys,
      adapters.get,
      adapters.realpath,
      adapters.stat,
      adapters.access,
      adapters.statfs,
    ])
      expect(probe).not.toHaveBeenCalled();
    expect(key.every((byte) => byte === 29)).toBe(true);
  }
});

it("withholds readiness for absent ambiguous or inaccessible keys", async () => {
  for (const rows of [[], [{ version: 19 }, { version: 20 }], [null]]) {
    reset();
    adapters.query.mockResolvedValueOnce({ rows });
    denied(await run(status("ready")));
    expect(adapters.query.mock.calls).toEqual([[select]]);
    expect(adapters.keys).not.toHaveBeenCalled();
    expect(adapters.realpath).not.toHaveBeenCalled();
  }
  reset();
  adapters.get.mockRejectedValueOnce(Error("synthetic inaccessible key"));
  denied(await run(status("busy")));
  expect(adapters.query.mock.calls).toEqual([[select]]);
  expect(adapters.realpath).not.toHaveBeenCalled();
});

it("withholds readiness on unsafe storage identity permissions or capacity", async () => {
  const overrides = [
    () => adapters.realpath.mockResolvedValueOnce("/other"),
    () => adapters.stat.mockResolvedValueOnce({ uid, mode: 0o40700, isDirectory: () => false }),
    () =>
      adapters.stat.mockResolvedValueOnce({
        uid: (uid ?? 0) + 1,
        mode: 0o40700,
        isDirectory: () => true,
      }),
    () => adapters.stat.mockResolvedValueOnce({ uid, mode: 0o40701, isDirectory: () => true }),
    () => adapters.access.mockRejectedValueOnce(Error("private access error")),
    () => adapters.statfs.mockResolvedValueOnce({ bavail: 4095, bsize: 4096 }),
    () => adapters.statfs.mockResolvedValueOnce({ bavail: 16777215, bsize: 1 }),
  ];
  for (const override of overrides) {
    const key = reset();
    override();
    denied(await run(status("ready")));
    expect(adapters.query.mock.calls).toEqual([[select]]);
    expect(key.every((byte) => byte === 0)).toBe(true);
  }
});

it("fails silently and closes the pool on dependency or database errors", async () => {
  for (const probe of [adapters.query, adapters.realpath, adapters.stat, adapters.statfs]) {
    reset();
    probe.mockRejectedValueOnce(Error("private synthetic details"));
    denied(await run(status("busy")));
    expect(adapters.query.mock.calls).toEqual([[select]]);
  }
  reset();
  adapters.query.mockRejectedValueOnce(Error("private synthetic details"));
  denied(await run(status("stopped")));
  expect(adapters.query.mock.calls).toEqual([[remove, [id]]]);
  reset();
  adapters.query.mockRejectedValueOnce(Error("private synthetic details"));
  denied(await run(status("unavailable")));
  expect(adapters.query.mock.calls).toEqual([[upsert, [id, "unavailable"]]]);
  reset();
  adapters.query
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(Error("private details"));
  denied(await run(status("unavailable")));
  expect(adapters.query.mock.calls).toEqual([[upsert, [id, "unavailable"]], [expire]]);
});
