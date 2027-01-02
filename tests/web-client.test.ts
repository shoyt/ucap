import { afterEach, expect, it, vi } from "vitest";
import {
  ApiError,
  accessReceipt,
  api,
  approvalReceipt,
  assessmentReceipt,
  failure,
  versionReceipt,
} from "../apps/web/src/client.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const reference = "12345678-1234-1234-1234-123456789abc";
const generic = "The request could not be completed. Refresh and verify the current state.";
const interrupted = "Connection interrupted. Refresh to check whether your change was saved.";

function fetchResult(response: Response) {
  const fetch = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
async function success<T>(operation: Promise<T>) {
  const [result] = await Promise.allSettled([operation]);
  expect(result?.status).toBe("fulfilled");
  if (result?.status !== "fulfilled") throw Error("Expected successful synthetic API response");
  return result.value;
}
async function problem(response: Response, status: number, code: string, message: string) {
  fetchResult(response);
  const [result] = await Promise.allSettled([api("assets")]);
  expect(result).toMatchObject({ status: "rejected", reason: { status, code, message } });
  if (result?.status !== "rejected") throw Error("Expected API refusal");
  expect(result.reason).toBeInstanceOf(ApiError);
  expect(failure(result.reason)).toBe(message);
}

it("sends only bounded explicit request options and never ambient credentials", async () => {
  const fetch = fetchResult(json({ id: "synthetic" }));
  fetch.mockImplementation(async () => json({ id: "synthetic" }));
  const timeout = vi.spyOn(AbortSignal, "timeout");
  expect(
    await success(api("assets", "synthetic-token", "POST", { name: "Fixture" }, reference)),
  ).toEqual({ id: "synthetic" });
  expect(timeout).toHaveBeenCalledWith(15000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/v1/assets", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: expect.any(AbortSignal),
    headers: {
      Authorization: "Bearer synthetic-token",
      "Content-Type": "application/json",
      "Idempotency-Key": reference,
    },
    body: '{"name":"Fixture"}',
  });
  fetch.mockClear();
  expect(await success(api("assets"))).toEqual({ id: "synthetic" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/v1/assets", {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: expect.any(AbortSignal),
    headers: {},
  });
  for (const body of [false, 0, null, ""]) {
    fetch.mockClear();
    await success(api("assets", "", "POST", body, ""));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/v1/assets", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: expect.any(AbortSignal),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
});

it("preserves authorized problem statuses and only displays safe code and UUID text", async () => {
  const message = "Someone else saved a change. Close the editor and refresh before trying again.";
  await problem(
    json({ code: "VERSION_CONFLICT", correlationId: reference }, 409),
    409,
    "VERSION_CONFLICT",
    `${message} Reference ${reference}`,
  );
  for (const correlationId of [
    null,
    3,
    {},
    ["a"],
    "",
    "raw intermediary text",
    reference.toUpperCase(),
  ]) {
    await problem(
      json({ code: "VERSION_CONFLICT", correlationId }, 409),
      409,
      "VERSION_CONFLICT",
      message,
    );
  }
  for (const code of [
    "constructor",
    "__proto__",
    "toString",
    "other",
    "",
    null,
    {},
    5,
    undefined,
  ]) {
    await problem(
      json({ code, correlationId: "untrusted raw text" }, 403),
      403,
      "UNKNOWN",
      generic,
    );
  }
  const unknown = new ApiError(500, "constructor", reference);
  expect(unknown.message).toBe(`${generic} Reference ${reference}`);
  expect(new ApiError(500, "x", "raw text").message).toBe(generic);
});

it("preserves a real unauthorized status even when the intermediary body cannot be parsed", async () => {
  for (const value of [null, [], 7, "invalid", {}]) {
    await problem(json(value, 401), 401, "UNKNOWN", generic);
  }
  await problem(new Response("not JSON", { status: 401 }), 401, "UNKNOWN", generic);
  await problem(
    json({ code: "UNAUTHORIZED" }, 401),
    401,
    "UNAUTHORIZED",
    "Sign-in failed or the session expired. Check your credentials and try again.",
  );
  const fetch = vi.fn().mockRejectedValue(Error("raw connection detail"));
  vi.stubGlobal("fetch", fetch);
  const [result] = await Promise.allSettled([api("assets")]);
  expect(result?.status).toBe("rejected");
  if (result?.status !== "rejected") throw Error("Expected interrupted connection");
  expect(failure(result.reason)).toBe(interrupted);
  expect(failure(null)).toBe(interrupted);
  fetchResult(new Response("not JSON", { status: 200 }));
  const [invalid] = await Promise.allSettled([api("assets")]);
  expect(invalid?.status).toBe("rejected");
  if (invalid?.status !== "rejected") throw Error("Expected malformed success refusal");
  expect(failure(invalid.reason)).toBe(interrupted);
});

it("binds approval receipts to the actual assessment evidence and confirmed intent", () => {
  const evidenceId = "23456789-1234-1234-1234-123456789abc";
  const reviewerId = "3456789a-1234-1234-1234-123456789abc";
  const intent = { ticket: "QA-123", version: 3 };
  const receipt = {
    assessmentId: reference,
    evidenceId,
    reviewerId,
    approvedAt: "2026-12-31T00:00:00.000Z",
    jobVersion: 3,
    ticket: intent.ticket,
  };
  const display = {
    ticket: receipt.ticket,
    reviewerId,
    approvedAt: receipt.approvedAt,
    jobVersion: receipt.jobVersion,
  };
  expect(approvalReceipt(receipt, reference, evidenceId, intent)).toEqual(display);
  for (const jobVersion of [1, 2147483647]) {
    expect(approvalReceipt({ ...receipt, jobVersion }, reference, evidenceId)).toEqual({
      ...display,
      jobVersion,
    });
  }
  for (const value of [
    null,
    undefined,
    1,
    "invalid",
    [],
    Object.assign([], receipt),
    { ...receipt, unexpected: true },
    { ...receipt, assessmentId: reviewerId },
    { ...receipt, evidenceId: reviewerId },
    { ...receipt, ticket: [intent.ticket] },
    { ...receipt, ticket: "bad ticket" },
    { ...receipt, reviewerId: [reviewerId] },
    { ...receipt, reviewerId: "foreign" },
    { ...receipt, approvedAt: [receipt.approvedAt] },
    { ...receipt, approvedAt: "invalid" },
    { ...receipt, jobVersion: "3" },
    { ...receipt, jobVersion: 1.5 },
    { ...receipt, jobVersion: NaN },
    { ...receipt, jobVersion: 0 },
    { ...receipt, jobVersion: 2147483648 },
  ]) {
    expect(() => approvalReceipt(value, reference, evidenceId)).toThrow("Invalid approval receipt");
  }
  for (const field of Object.keys(receipt)) {
    const missing: Record<string, unknown> = { ...receipt };
    delete missing[field];
    expect(() => approvalReceipt(missing, reference, evidenceId)).toThrow(
      "Invalid approval receipt",
    );
  }
  expect(() =>
    approvalReceipt({ ...receipt, ticket: "QA-999" }, reference, evidenceId, intent),
  ).toThrow("Invalid approval receipt");
  expect(() =>
    approvalReceipt({ ...receipt, jobVersion: 4 }, reference, evidenceId, intent),
  ).toThrow("Invalid approval receipt");
});

it("requires an exact next-version mutation receipt and optional known resource identity", () => {
  for (const previous of [0, 1, 2147483646]) {
    for (const replayed of [true, false]) {
      const receipt = { id: reference, version: previous + 1, replayed };
      expect(() => versionReceipt(receipt, previous)).not.toThrow();
      expect(() => versionReceipt(receipt, previous, reference)).not.toThrow();
      expect(versionReceipt(receipt, previous)).toEqual(receipt);
      expect(versionReceipt(receipt, previous, reference)).toEqual(receipt);
    }
  }
  const receipt = { id: reference, version: 8, replayed: false };
  for (const value of [
    null,
    undefined,
    1,
    "invalid",
    [],
    Object.assign([], receipt),
    { ...receipt, unexpected: true },
    { ...receipt, id: [reference] },
    { ...receipt, id: "foreign" },
    { ...receipt, version: "8" },
    { ...receipt, version: 7 },
    { ...receipt, version: 9 },
    { ...receipt, replayed: 1 },
    { ...receipt, replayed: null },
  ]) {
    expect(() => versionReceipt(value, 7)).toThrow("Invalid mutation receipt");
  }
  for (const field of Object.keys(receipt)) {
    const missing: Record<string, unknown> = { ...receipt };
    delete missing[field];
    expect(() => versionReceipt(missing, 7)).toThrow("Invalid mutation receipt");
  }
  for (const previous of [-1, 1.5, 2147483647, NaN, Infinity]) {
    expect(() => versionReceipt({ ...receipt, version: previous + 1 }, previous)).toThrow(
      "Invalid mutation receipt",
    );
  }
  expect(() => versionReceipt(receipt, 7, "23456789-1234-1234-1234-123456789abc")).toThrow(
    "Invalid mutation receipt",
  );
});

it("requires an exact assessment receipt before confirming a queued request", () => {
  const receipt = { id: reference };
  expect(() => assessmentReceipt(receipt)).not.toThrow();
  expect(assessmentReceipt(receipt)).toBe(reference);
  for (const invalid of [
    null,
    undefined,
    1,
    "invalid",
    [],
    Object.assign([], receipt),
    {},
    { id: null },
    { id: 7 },
    { id: [reference] },
    { id: "short" },
    { id: `${reference}extra` },
    { id: reference.toUpperCase() },
    { ...receipt, version: 1 },
    { ...receipt, token: "unexpected" },
  ])
    expect(() => assessmentReceipt(invalid)).toThrow("Invalid assessment receipt");
});

it("confirms exact administrative receipts and exposes credentials only for fresh bound issuance", () => {
  const base = { id: reference, version: 8, replayed: false };
  const token = "A".repeat(43);
  const fresh = { ...base, token, expiresAt: "2027-01-02T12:34:56.123456+00:00" };
  const replay = { ...base, replayed: true };
  for (const receipt of [base, replay]) {
    expect(() => accessReceipt(receipt, 7, reference, false)).not.toThrow();
    expect(accessReceipt(receipt, 7, reference, false)).toEqual(receipt);
    const created = { ...receipt, version: 1 };
    expect(() => accessReceipt(created, 0, undefined, false)).not.toThrow();
    expect(accessReceipt(created, 0, undefined, false)).toEqual(created);
  }
  expect(() => accessReceipt(fresh, 7, reference, true)).not.toThrow();
  expect(accessReceipt(fresh, 7, reference, true)).toEqual(fresh);
  expect(() => accessReceipt(replay, 7, reference, true)).not.toThrow();
  expect(accessReceipt(replay, 7, reference, true)).toEqual(replay);
  for (const expiry of ["2027-01-02T12:34:56Z", "2027-01-02T12:34:56-06:00"]) {
    expect(() => accessReceipt({ ...fresh, expiresAt: expiry }, 7, reference, true)).not.toThrow();
  }
  for (const invalid of [
    null,
    undefined,
    1,
    "invalid",
    [],
    Object.assign([], fresh),
    base,
    { ...fresh, replayed: true },
    { ...fresh, replayed: null },
    { ...fresh, id: "23456789-1234-1234-1234-123456789abc" },
    { ...fresh, version: 7 },
    { ...fresh, extra: true },
    { ...fresh, token: 1 },
    { ...fresh, token: [token] },
    { ...fresh, token: "A".repeat(42) },
    { ...fresh, token: "A".repeat(44) },
    { ...fresh, token: `${"A".repeat(42)}+` },
    { ...fresh, expiresAt: 1 },
    { ...fresh, expiresAt: "2027-01-02" },
    { ...fresh, expiresAt: "2027-13-28T12:00:00Z" },
    { ...fresh, expiresAt: "2027-02-29T12:00:00Z" },
    { ...fresh, expiresAt: "2027-01-02T24:00:00Z" },
    { ...fresh, expiresAt: "2027-01-02T12:00:00" },
  ]) {
    expect(() => accessReceipt(invalid, 7, reference, true)).toThrow();
  }
  for (const field of Object.keys(fresh)) {
    const missing: Record<string, unknown> = { ...fresh };
    delete missing[field];
    expect(() => accessReceipt(missing, 7, reference, true)).toThrow();
  }
  for (const invalid of [fresh, { ...base, token }, { ...base, expiresAt: fresh.expiresAt }]) {
    expect(() => accessReceipt(invalid, 7, reference, false)).toThrow();
  }
  expect(() => accessReceipt({ ...fresh, version: 1 }, 0, reference, true)).toThrow();
  expect(() => accessReceipt(fresh, 7, undefined, true)).toThrow();
});
