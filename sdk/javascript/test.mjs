import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Ucap, UcapError } from "@ucap/client";

const baseUrl = "http://127.0.0.1:3710/v1";
test("loopback only, UUID paths, no token serialization", () => {
  assert.throws(() => new Ucap({ baseUrl: "https://example.org/v1", token: "private" }));
  const client = new Ucap({ baseUrl, token: "private" });
  assert.throws(() => client.asset("../admin"));
  assert.equal(JSON.stringify(client), "{}");
});
test("transient errors replay the exact mutation key and body once", async (t) => {
  const key = randomUUID();
  const input = { fixture: "good", name: "Orders", authorizeReadOnly: true };
  const id = randomUUID();
  const stub = t.mock.method(globalThis, "fetch", async (url, req) => {
    assert.equal(url, `${baseUrl}/assets`);
    assert.equal(req.headers["Idempotency-Key"], key);
    assert.deepEqual(JSON.parse(req.body), input);
    assert.equal(req.redirect, "error");
    if (!stub.mock.callCount()) throw new TypeError("network interrupted");
    return Response.json({ id });
  });
  const client = new Ucap({ baseUrl, token: "private" });
  assert.deepEqual(await client.register(input, { key }), { id });
  assert.equal(stub.mock.callCount(), 2);
});
test("authorization failures retain the reference and are never retried", async (t) => {
  const correlationId = randomUUID();
  const stub = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: "FORBIDDEN", correlationId }, { status: 403 }),
  );
  const client = new Ucap({ baseUrl, token: "private" });
  await assert.rejects(
    client.assets(),
    (e) => e instanceof UcapError && e.status === 403 && e.correlationId === correlationId,
  );
  await assert.rejects(client.assessment(randomUUID(), AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal(stub.mock.callCount(), 1);
});
test("non-JSON proxy errors preserve status, login never retries", async (t) => {
  const stub = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("gateway error", { status: 503 }),
  );
  await assert.rejects(
    Ucap.login({ baseUrl }, { username: "fixture", password: "fake" }),
    (e) => e.status === 503 && e.code === "INVALID_RESPONSE",
  );
  assert.equal(stub.mock.callCount(), 1);
  const client = new Ucap({ baseUrl, token: "private" });
  await assert.rejects(client.assets(), (e) => e.status === 503);
  assert.equal(stub.mock.callCount(), 3);
});
test("request timeout stops pending reads", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(Error("deadline ignored")), 1000);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      }),
  );
  await assert.rejects(new Ucap({ baseUrl, token: "private", timeoutMs: 20 }).assets(), {
    name: "TimeoutError",
  });
});

test("cancellation sends only the current version", async (t) => {
  const id = randomUUID();
  t.mock.method(globalThis, "fetch", async (url, req) => {
    assert.equal(url, `${baseUrl}/assessments/${id}/cancel`);
    assert.deepEqual(JSON.parse(req.body), { version: 3 });
    return Response.json({ status: "ok" });
  });
  const client = new Ucap({ baseUrl, token: "private" });
  assert.deepEqual(await client.cancel(id, 3), { status: "ok" });
});
