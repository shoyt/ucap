import { afterEach, expect, it, vi } from "vitest";
import { ApiError, api, failure } from "../apps/web/src/client.js";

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
