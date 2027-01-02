import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Ucap, UcapError } from "../sdk/javascript/index.mjs";

const timer = vi.hoisted(() => vi.fn());
vi.mock("node:timers/promises", () => ({ setTimeout: timer }));

const baseUrl = "http://127.0.0.1:3710/v1";
const token = "A".repeat(43);
const id = "00000000-0000-4000-8000-000000000001";
const assetId = "00000000-0000-4000-8000-000000000002";
const evidenceId = "00000000-0000-4000-8000-000000000003";
const key = "00000000-0000-4000-8000-000000000004";
const correlationId = "00000000-0000-4000-8000-000000000005";
const credentials = { username: "fixture", password: "synthetic credential" };
const fetchStub = vi.fn();
const client = (options = {}) => new Ucap({ baseUrl, token, timeoutMs: 1000, ...options });
const json = (value, status = 200) => Response.json(value, { status });

beforeEach(() => {
  fetchStub.mockReset().mockRejectedValue(Error("Unexpected synthetic request"));
  timer.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetchStub);
});
afterEach(() => vi.unstubAllGlobals());

async function successful(pending) {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}

async function rejected(pending) {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic denial");
  return result.reason;
}

async function problem(pending, status, code, reference) {
  const error = await rejected(pending);
  expect(error).toBeInstanceOf(UcapError);
  expect(error).toMatchObject({
    name: "UcapError",
    status,
    code,
    correlationId: reference,
    message: `UCAP ${code} (HTTP ${status})`,
  });
}

it("rejects nonloopback credential destinations and invalid bearer or timeout input", () => {
  for (const bad of [
    "https://127.0.0.1:3710/v1",
    "http://localhost:3710/v1",
    "http://192.0.2.1:3710/v1",
    "http://127.0.0.1:3710/v1/",
    "http://fixture@127.0.0.1:3710/v1",
    "http://:fixture@127.0.0.1:3710/v1",
    "http://127.0.0.1:3710/v1?fixture",
    "http://127.0.0.1:3710/v1#fixture",
  ])
    expect(() => client({ baseUrl: bad })).toThrow(TypeError);
  for (const timeoutMs of [0, 1.5, 120001, Number.NaN])
    expect(() => client({ timeoutMs })).toThrow(TypeError);
  for (const bad of [
    null,
    1,
    "",
    "A".repeat(42),
    "A".repeat(44),
    "!".repeat(43),
    `${token}\n`,
    { toString: () => token },
  ])
    expect(() => client({ token: bad })).toThrow(TypeError);
  expect(() => client({ timeoutMs: 1 })).not.toThrow();
  expect(() => client({ timeoutMs: 120000 })).not.toThrow();
  expect(fetchStub).not.toHaveBeenCalled();
});

it("validates issued session tokens and removes them on unsuccessful logout", async () => {
  for (const value of [null, [], {}, { token: null }, { token: 1 }, { token: "bad" }]) {
    fetchStub.mockResolvedValueOnce(json(value));
    await problem(Ucap.login({ baseUrl }, credentials), 200, "INVALID_SESSION");
  }
  fetchStub.mockResolvedValueOnce(json({ token }));
  const session = await successful(Ucap.login({ baseUrl, token }, credentials));
  expect(JSON.stringify(session)).toBe("{}");
  const request = fetchStub.mock.calls.at(-1);
  expect(request[0]).toBe(`${baseUrl}/session`);
  expect(request[1]).toMatchObject({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
  });
  expect(request[1].headers.Authorization).toBeUndefined();
  fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, 503));
  await problem(session.logout(), 503, "UNAVAILABLE");
  expect(fetchStub.mock.calls.at(-1)[1].headers.Authorization).toBe(`Bearer ${token}`);
  const count = fetchStub.mock.calls.length;
  await problem(session.assets(), 401, "NO_SESSION");
  await problem(new Ucap({ baseUrl }).register({}), 401, "NO_SESSION");
  expect(fetchStub).toHaveBeenCalledTimes(count);
  expect(timer).not.toHaveBeenCalled();
});

it("uses bounded UUID paths exact intent keys and version-only request bodies", async () => {
  const sdk = client();
  const event = { eventId: key, version: 1 };
  const operations = [
    [() => sdk.assets(), "GET", "assets", undefined, undefined],
    [() => sdk.asset(assetId), "GET", `assets/${assetId}`, undefined, undefined],
    [() => sdk.assessment(id), "GET", `assessments/${id}`, undefined, undefined],
    [() => sdk.evidence(evidenceId), "GET", `evidence/${evidenceId}`, undefined, undefined],
    [() => sdk.register(null, { key }), "POST", "assets", "null", key],
    [() => sdk.start(assetId, { key }), "POST", `assets/${assetId}/assessments`, undefined, key],
    [
      () => sdk.submitCiEvent(assetId, event),
      "POST",
      `assets/${assetId}/ci-events`,
      JSON.stringify(event),
      key,
    ],
    [
      () => sdk.ciEvent(assetId, key),
      "GET",
      `assets/${assetId}/ci-events/${key}`,
      undefined,
      undefined,
    ],
    [() => sdk.cancel(id, 3), "POST", `assessments/${id}/cancel`, '{"version":3}', undefined],
  ];
  for (const [invoke, method, path, body, mutationKey] of operations) {
    fetchStub.mockResolvedValueOnce(json({ id }));
    expect(await successful(invoke())).toEqual({ id });
    expect(fetchStub).toHaveBeenLastCalledWith(
      `${baseUrl}/${path}`,
      expect.objectContaining({
        method,
        body,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(mutationKey ? { "Idempotency-Key": mutationKey } : {}),
        },
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        signal: expect.any(AbortSignal),
      }),
    );
  }
  const count = fetchStub.mock.calls.length;
  for (const invalid of [null, "", "../admin", 1, `${id}\n`, { toString: () => id }])
    expect(() => sdk.asset(invalid)).toThrow(TypeError);
  expect(await rejected(sdk.register({}, { key: "invalid" }))).toBeInstanceOf(TypeError);
  expect(fetchStub).toHaveBeenCalledTimes(count);
});

it("preserves remote status and limits error codes and correlation references", async () => {
  const sdk = client();
  for (const [body, expectedCode, reference] of [
    [null, "INVALID_RESPONSE", undefined],
    [[], "INVALID_RESPONSE", undefined],
    ["fixture private field", "INVALID_RESPONSE", undefined],
    [{ code: "PRIVATE_DETAIL", correlationId: "secret" }, "INVALID_RESPONSE", undefined],
    [{ code: { detail: "fixture" } }, "INVALID_RESPONSE", undefined],
    [{ code: "FORBIDDEN", correlationId: "not-a-uuid" }, "FORBIDDEN", undefined],
    [{ code: "UNAUTHORIZED", correlationId }, "UNAUTHORIZED", correlationId],
  ]) {
    fetchStub.mockResolvedValueOnce(json(body, 401));
    await problem(sdk.assets(), 401, expectedCode, reference);
  }
  fetchStub.mockResolvedValueOnce(new Response("{", { status: 401 }));
  await problem(sdk.assets(), 401, "INVALID_RESPONSE");
  fetchStub.mockResolvedValueOnce({
    ok: false,
    status: 403,
    json: async () => {
      throw new TypeError("synthetic body read failure");
    },
  });
  await problem(sdk.assets(), 403, "INVALID_RESPONSE");
  expect(fetchStub).toHaveBeenCalledTimes(9);
  expect(timer).not.toHaveBeenCalled();
});

it("retries only safe requests once and retains the identical request intent", async () => {
  const sdk = client();
  for (const status of [502, 503, 504]) {
    fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, status));
    fetchStub.mockResolvedValueOnce(json({ id }));
    expect(await successful(sdk.register({ fixture: "good" }, { key }))).toEqual({ id });
    const calls = fetchStub.mock.calls.slice(-2);
    expect(calls[0][0]).toBe(calls[1][0]);
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][1].headers["Idempotency-Key"]).toBe(key);
    expect(timer).toHaveBeenLastCalledWith(200, undefined, {
      signal: calls[0][1].signal,
    });
  }
  fetchStub.mockRejectedValueOnce(new TypeError("synthetic network error"));
  fetchStub.mockResolvedValueOnce(json({ assets: [] }));
  expect(await successful(sdk.assets())).toEqual({ assets: [] });
  for (const status of [400, 409, 500]) {
    fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, status));
    await problem(sdk.assets(), status, "UNAVAILABLE");
  }
  fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, 503));
  fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, 503));
  await problem(sdk.assets(), 503, "UNAVAILABLE");
  fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, 503));
  await problem(sdk.cancel(id, 3), 503, "UNAVAILABLE");
  fetchStub.mockResolvedValueOnce(json({ code: "UNAVAILABLE" }, 503));
  await problem(Ucap.login({ baseUrl }, credentials), 503, "UNAVAILABLE");
  expect(fetchStub).toHaveBeenCalledTimes(15);
  expect(timer).toHaveBeenCalledTimes(5);
});

it("bounds polling and preserves caller cancellation and unrelated timer errors", async () => {
  const sdk = client();
  for (const timeoutMs of [0, 1.5, 3600001])
    expect(await rejected(sdk.wait(id, { timeoutMs }))).toBeInstanceOf(TypeError);
  // Capture the exact native deadline request without allowing a 1 ms boundary
  // test to depend on the hosted scheduler. Other tests use native deadlines.
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => new AbortController().signal);
  try {
    for (const requested of [1, 3600000, undefined]) {
      timeout.mockClear();
      fetchStub.mockResolvedValueOnce(json({ status: "completed" }));
      expect(await successful(sdk.wait(id, { timeoutMs: requested }))).toEqual({
        status: "completed",
      });
      expect(timeout).toHaveBeenNthCalledWith(1, requested ?? 120000);
      expect(timeout).toHaveBeenNthCalledWith(2, 1000);
    }
    timeout.mockClear();
    fetchStub.mockResolvedValueOnce(json({ assets: [] }));
    expect(await successful(new Ucap({ baseUrl, token }).assets())).toEqual({ assets: [] });
    expect(timeout).toHaveBeenCalledWith(12000);
  } finally {
    timeout.mockRestore();
  }
  for (const status of ["completed", "failed", "canceled"]) {
    fetchStub.mockResolvedValueOnce(json({ status }));
    expect(await successful(sdk.wait(id))).toEqual({ status });
  }
  fetchStub.mockResolvedValueOnce(json({ status: "queued" }));
  fetchStub.mockResolvedValueOnce(json({ status: "completed" }));
  expect(await successful(sdk.wait(id))).toEqual({ status: "completed" });
  expect(timer).toHaveBeenLastCalledWith(2000, undefined, {
    signal: expect.any(AbortSignal),
  });
  const reason = Error("synthetic abort reason");
  const controller = new AbortController();
  fetchStub.mockResolvedValueOnce(json({ status: "queued" }));
  timer.mockImplementationOnce(async () => {
    controller.abort(reason);
    throw new Error("synthetic timer abort wrapper");
  });
  expect(await rejected(sdk.wait(id, { signal: controller.signal }))).toBe(reason);
  const before = fetchStub.mock.calls.length;
  expect(await rejected(sdk.assets(controller.signal))).toBe(reason);
  expect(fetchStub).toHaveBeenCalledTimes(before);
  const other = Error("synthetic timer failure");
  fetchStub.mockResolvedValueOnce(json({ status: "queued" }));
  timer.mockRejectedValueOnce(other);
  expect(await rejected(sdk.wait(id))).toBe(other);
});

const event = {
  eventId: key,
  version: 1,
  issuedAt: 100,
  repositoryId: "ucap.synthetic.git.good.v1",
  commit: "a".repeat(40),
  snapshotDigest: "b".repeat(64),
  signature: "c".repeat(128),
};
const manifest = {
  assessmentId: id,
  assetId,
  snapshotDigest: event.snapshotDigest,
  source: { repositoryId: event.repositoryId, commit: event.commit },
};
const assessment = {
  assessmentId: id,
  assetId,
  status: "completed",
  report: { gate: "pass", manifest, evidenceId },
};
function signedFixture(
  receipt = { ...event, id },
  job = assessment,
  returned = { evidenceId, manifest },
) {
  let requests = 0;
  fetchStub.mockImplementation(async (url) => {
    if (++requests > 4) throw Error("Synthetic lineage request limit");
    if (url.endsWith(`/ci-events/${key}`)) return json(receipt);
    if (url.endsWith(`/assessments/${id}`)) return json(job);
    if (url.endsWith(`/evidence/${evidenceId}`)) return json(returned);
    throw Error("Unexpected synthetic lineage lookup");
  });
}

it("rejects mismatched CI receipts and terminal lineage or authenticated evidence", async () => {
  const sdk = client();
  for (const field of Object.keys(event)) {
    signedFixture({ ...event, id, [field]: "foreign" });
    await problem(sdk.ciGate(assetId, event), 200, "CI_RECEIPT_MISMATCH");
  }
  for (const change of [
    { assessmentId: randomUUID() },
    { assetId: randomUUID() },
    { report: null },
    { report: { ...assessment.report, gate: "unknown" } },
    ...[
      { assessmentId: randomUUID() },
      { assetId: randomUUID() },
      { snapshotDigest: "a".repeat(64) },
      { source: null },
      { source: { ...manifest.source, repositoryId: "foreign" } },
      { source: { ...manifest.source, commit: "b".repeat(40) } },
    ].map((patch) => ({ report: { ...assessment.report, manifest: { ...manifest, ...patch } } })),
  ]) {
    signedFixture({ ...event, id }, { ...assessment, ...change });
    await problem(sdk.ciGate(assetId, event), 200, "CI_LINEAGE_MISMATCH");
  }
  for (const returned of [
    { evidenceId: randomUUID(), manifest },
    { evidenceId, manifest: { ...manifest, snapshotDigest: "a".repeat(64) } },
  ]) {
    signedFixture({ ...event, id }, assessment, returned);
    await problem(sdk.ciGate(assetId, event), 200, "CI_EVIDENCE_MISMATCH");
  }
  const wait = vi.spyOn(sdk, "wait");
  for (const gate of ["pass", "blocked"]) {
    signedFixture({ ...event, id }, { ...assessment, report: { ...assessment.report, gate } });
    expect(await successful(sdk.ciGate(assetId, event))).toEqual({
      eventId: key,
      assessmentId: id,
      status: "completed",
      gate,
      evidenceId,
    });
    expect(wait).toHaveBeenLastCalledWith(id, { timeoutMs: 120000, signal: undefined });
  }
  wait.mockRestore();
  signedFixture({ ...event, id }, { ...assessment, status: "canceled", report: null });
  expect(await successful(sdk.ciGate(assetId, event))).toEqual({
    eventId: key,
    assessmentId: id,
    status: "canceled",
    gate: "blocked",
    reason: "ASSESSMENT_NOT_COMPLETED",
  });
});
