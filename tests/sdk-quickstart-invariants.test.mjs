import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runQuickstart } from "../sdk/javascript/quickstart.mjs";

const base = "http://127.0.0.1:3710/v1";
const asset = "00000000-0000-4000-8000-000000000001";
const assessment = "00000000-0000-4000-8000-000000000002";
const evidence = "00000000-0000-4000-8000-000000000003";
const register = "00000000-0000-4000-8000-000000000004";
const start = "00000000-0000-4000-8000-000000000005";
const credential = { username: "fixture", password: "synthetic credential" };
const token = "A".repeat(43);
const submit = [base, "submit", "--authorize-read-only", `${register},${start}`];
const gate = [base, "gate", assessment];
const request = vi.fn();
const output = { log: vi.fn(), error: vi.fn() };
const json = (data, status = 200) => Response.json(data, { status });

function stdin(value = credential) {
  return Readable.from([Buffer.from(JSON.stringify(value))]);
}

function bytes(data) {
  return Readable.from([Buffer.from(data)]);
}

function responses(...values) {
  request.mockReset();
  for (const value of values) request.mockResolvedValueOnce(json(value));
  request.mockResolvedValue(json({ code: "DENIED" }, 403));
}

function session() {
  return { token, expiresAt: "2027-01-02T12:34:56Z" };
}

function paths() {
  return request.mock.calls.map(([url, options]) => [options.method, url]);
}

async function success(args, stream = stdin()) {
  const [result] = await Promise.allSettled([runQuickstart(args, stream, output)]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic completion");
  return result.value;
}

beforeEach(() => {
  vi.resetAllMocks();
  request.mockResolvedValue(json({ code: "DENIED" }, 403));
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("refuses invalid destinations arguments and keys before reading input", async () => {
  for (const args of [
    [],
    ["http://localhost:3710/v1", "gate", assessment],
    ["http://127.0.0.1:65536/v1", "gate", assessment],
    ["http://127.0.0.1:0/v1", "gate", assessment],
    [base, "unexpected", assessment],
    [base, "submit", "missing-authorization"],
    [base, "gate", "not-a-uuid"],
    [base, "gate", assessment, register],
    [...submit, "extra"],
    [base, "submit", "--authorize-read-only", register],
    [base, "submit", "--authorize-read-only", `${register},${register}`],
    [base, "submit", "--authorize-read-only", `${register},${start},${asset}`],
    [base, "submit", "--authorize-read-only", `invalid,${start}`],
  ]) {
    const iterator = vi.fn();
    const stream = { [Symbol.asyncIterator]: iterator };
    await expect(runQuickstart(args, stream, output)).rejects.toThrow();
    expect(iterator).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(output.log).not.toHaveBeenCalled();
    expect(output.error).not.toHaveBeenCalled();
  }
});

it("bounds input and rejects malformed or nonlocal credentials", async () => {
  const tty = stdin();
  tty.isTTY = true;
  const oversized = JSON.stringify(credential).padEnd(8193, " ");
  const badEncoding = Buffer.concat([
    Buffer.from('{"username":"fixture","password":"'),
    Buffer.from([0xff]),
    Buffer.from('"}'),
  ]);
  for (const stream of [
    tty,
    bytes(oversized),
    bytes(badEncoding),
    bytes("{"),
    stdin(null),
    stdin([]),
    stdin({}),
    stdin({ ...credential, provider: "ldap" }),
    stdin({ ...credential, private: "unexpected" }),
    stdin({ ...credential, username: ["fixture"] }),
    stdin({ ...credential, username: "../../fixture" }),
    stdin({ ...credential, password: ["synthetic"] }),
    stdin({ ...credential, password: "" }),
    stdin({ ...credential, password: "A".repeat(129) }),
  ]) {
    await expect(runQuickstart(submit, stream, output)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    expect(output.log).not.toHaveBeenCalled();
    expect(output.error).not.toHaveBeenCalled();
  }
});

it("submits the pinned read-only fixture using two distinct request keys", async () => {
  for (const explicit of [true, false]) {
    responses(session(), { id: asset }, { id: assessment }, { status: "ok" });
    output.log.mockClear();
    output.error.mockClear();
    const args = explicit ? submit : submit.slice(0, 3);
    const local = { ...credential, provider: "local" };
    const stream = bytes(JSON.stringify(local).padEnd(8192, " "));
    expect(await success(args, stream)).toBe(0);
    expect(paths()).toEqual([
      ["POST", `${base}/session`],
      ["POST", `${base}/assets`],
      ["POST", `${base}/assets/${asset}/assessments`],
      ["DELETE", `${base}/session`],
    ]);
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(local);
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      name: "SDK smoke",
      fixture: "good",
      authorizeReadOnly: true,
    });
    expect(request.mock.calls[2][1].body).toBeUndefined();
    const keys = request.mock.calls
      .slice(1, 3)
      .map(([, options]) => options.headers["Idempotency-Key"]);
    if (explicit) expect(keys).toEqual([register, start]);
    else {
      for (const key of keys) expect(key).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
      expect(new Set(keys).size).toBe(2);
    }
    expect(output.error.mock.calls).toEqual([
      [`Registration and start request IDs ${keys.join(",")}`],
    ]);
    expect(output.log.mock.calls).toEqual([
      [JSON.stringify({ assetId: asset, assessmentId: assessment })],
    ]);
    expect(request.mock.invocationCallOrder.at(-1)).toBeLessThan(
      output.log.mock.invocationCallOrder[0],
    );
  }
});

it("refuses ambiguous resource receipts and logs out without success", async () => {
  for (const invalid of [
    null,
    1,
    [],
    {},
    { id: 1 },
    { id: [asset] },
    { id: "foreign" },
    { id: asset, extra: true },
  ]) {
    responses(session(), invalid, { status: "ok" });
    await expect(runQuickstart(submit, stdin(), output)).rejects.toThrow();
    expect(paths()).toEqual([
      ["POST", `${base}/session`],
      ["POST", `${base}/assets`],
      ["DELETE", `${base}/session`],
    ]);
    expect(output.log).not.toHaveBeenCalled();
  }
  for (const invalid of [
    { id: assessment, extra: true },
    { id: [assessment] },
    { id: "foreign" },
  ]) {
    responses(session(), { id: asset }, invalid, { status: "ok" });
    await expect(runQuickstart(submit, stdin(), output)).rejects.toThrow();
    expect(paths().at(-1)).toEqual(["DELETE", `${base}/session`]);
    expect(output.log).not.toHaveBeenCalled();
  }
});

const manifest = {
  assessmentId: assessment,
  assetId: asset,
  snapshotDigest: "a".repeat(64),
  collectionAuthorization: register,
};
const report = { gate: "pass", evidenceId: evidence, manifest, findings: [{}, {}] };
const job = { assessmentId: assessment, assetId: asset, status: "completed", report };
const proof = { evidenceId: evidence, manifest };

it("binds the requested assessment asset and full evidence manifest", async () => {
  const scenarios = [
    [job, proof, 0],
    [{ ...job, report: { ...report, gate: "blocked" } }, proof, 1],
    [{ ...job, assessmentId: register }, proof, 1],
    [{ ...job, assetId: register }, proof, 1],
    [
      {
        ...job,
        assetId: "foreign",
        report: { ...report, manifest: { ...manifest, assetId: "foreign" } },
      },
      { ...proof, manifest: { ...manifest, assetId: "foreign" } },
      1,
    ],
    [
      { ...job, report: { ...report, manifest: { ...manifest, assessmentId: register } } },
      { ...proof, manifest: { ...manifest, assessmentId: register } },
      1,
    ],
    [
      { ...job, report: { ...report, manifest: { ...manifest, assetId: register } } },
      { ...proof, manifest: { ...manifest, assetId: register } },
      1,
    ],
    [job, { ...proof, evidenceId: register }, 1],
    [job, { ...proof, manifest: { ...manifest, snapshotDigest: "b".repeat(64) } }, 1],
    [job, { ...proof, manifest: { ...manifest, collectionAuthorization: start } }, 1],
    [job, { ...proof, manifest: { ...manifest, extra: true } }, 1],
  ];
  for (const [assessmentResult, evidenceResult, exit] of scenarios) {
    responses(session(), assessmentResult, evidenceResult, { status: "ok" });
    output.log.mockClear();
    expect(await success(gate)).toBe(exit);
    expect(paths()).toEqual([
      ["POST", `${base}/session`],
      ["GET", `${base}/assessments/${assessment}`],
      ["GET", `${base}/evidence/${evidence}`],
      ["DELETE", `${base}/session`],
    ]);
    expect(output.log.mock.calls).toEqual([
      [JSON.stringify({ assessmentId: assessment, passed: exit === 0, findings: 2 })],
    ]);
    expect(output.error).not.toHaveBeenCalled();
  }
});

it("rejects failed jobs missing reports and invalid findings", async () => {
  for (const result of [{ ...job, status: "failed" }, { ...job, report: null }]) {
    responses(session(), result, { status: "ok" });
    await expect(runQuickstart(gate, stdin(), output)).rejects.toThrow();
    expect(paths()).toEqual([
      ["POST", `${base}/session`],
      ["GET", `${base}/assessments/${assessment}`],
      ["DELETE", `${base}/session`],
    ]);
    expect(output.log).not.toHaveBeenCalled();
  }
  responses(session(), { ...job, report: { ...report, findings: {} } }, proof, { status: "ok" });
  await expect(runQuickstart(gate, stdin(), output)).rejects.toThrow();
  expect(paths().at(-1)).toEqual(["DELETE", `${base}/session`]);
  expect(output.log).not.toHaveBeenCalled();
});

it("withholds successful output until logout and never retries login", async () => {
  responses(session(), job, proof);
  await expect(runQuickstart(gate, stdin(), output)).rejects.toMatchObject({ status: 403 });
  expect(paths().at(-1)).toEqual(["DELETE", `${base}/session`]);
  expect(output.log).not.toHaveBeenCalled();
  request.mockReset().mockResolvedValue(json({ code: "UNAUTHORIZED" }, 401));
  await expect(runQuickstart(gate, stdin(), output)).rejects.toMatchObject({ status: 401 });
  expect(paths()).toEqual([["POST", `${base}/session`]]);
  expect(output.log).not.toHaveBeenCalled();
});

it("uses the actual native command exit boundary and redacts invalid input", () => {
  const script = fileURLToPath(new URL("../sdk/javascript/quickstart.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "http://127.0.0.1:1/v1", "invalid"], {
    input: JSON.stringify(credential),
    encoding: "utf8",
    env: { PATH: process.env.PATH, LANG: "C.UTF-8", TZ: "UTC" },
    timeout: 5000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("UCAP check incomplete\n");
});
