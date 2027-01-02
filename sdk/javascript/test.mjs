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

test("CI delivery uses the event ID as its mutation key and reconciles exact receipt", async (t) => {
  const assetId = randomUUID();
  const event = {
    eventId: randomUUID(),
    version: 1,
    issuedAt: 123,
    repositoryId: "ucap.synthetic.git.good.v1",
    commit: "a".repeat(40),
    snapshotDigest: "b".repeat(64),
    signature: "c".repeat(128),
  };
  const id = randomUUID();
  const evidenceId = randomUUID();
  const manifest = {
    assetId,
    assessmentId: id,
    snapshotDigest: event.snapshotDigest,
    source: { repositoryId: event.repositoryId, commit: event.commit },
  };
  const stub = t.mock.method(globalThis, "fetch", async (url, req) => {
    if (req.method === "POST") {
      assert.equal(url, `${baseUrl}/assets/${assetId}/ci-events`);
      assert.equal(req.headers["Idempotency-Key"], event.eventId);
      assert.deepEqual(JSON.parse(req.body), event);
      return Response.json({ id });
    }
    if (url.endsWith(`ci-events/${event.eventId}`))
      return Response.json({ ...event, id, status: "completed" });
    if (url.endsWith(`assessments/${id}`))
      return Response.json({
        assessmentId: id,
        assetId,
        status: "completed",
        report: { gate: "pass", manifest, evidenceId },
      });
    assert.equal(url, `${baseUrl}/evidence/${evidenceId}`);
    return Response.json({
      evidenceId,
      manifest: Object.fromEntries(Object.entries(manifest).reverse()),
    });
  });
  const client = new Ucap({ baseUrl, token: "private" });
  assert.deepEqual(await client.submitCiEvent(assetId, event), { id });
  assert.deepEqual(await client.ciGate(assetId, event), {
    eventId: event.eventId,
    assessmentId: id,
    status: "completed",
    gate: "pass",
    evidenceId,
  });
  await assert.rejects(
    client.ciGate(assetId, { ...event, issuedAt: 124 }),
    (e) => e.code === "CI_RECEIPT_MISMATCH",
  );
  assert.equal(stub.mock.callCount(), 5);
});

test("CI gate never passes failed jobs or mismatched evidence", async (t) => {
  const assetId = randomUUID(),
    id = randomUUID(),
    evidenceId = randomUUID();
  const event = {
    eventId: randomUUID(),
    version: 1,
    issuedAt: 123,
    repositoryId: "ucap.synthetic.git.good.v1",
    commit: "a".repeat(40),
    snapshotDigest: "b".repeat(64),
    signature: "c".repeat(128),
  };
  const manifest = {
    assetId,
    assessmentId: id,
    snapshotDigest: event.snapshotDigest,
    source: { repositoryId: event.repositoryId, commit: event.commit },
  };
  let mode = "failed";
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith(`ci-events/${event.eventId}`))
      return Response.json({ ...event, id, status: "completed" });
    if (url.endsWith(`assessments/${id}`))
      return Response.json({
        assessmentId: id,
        assetId,
        status: mode === "failed" ? "failed" : "completed",
        report: mode === "failed" ? null : { gate: "pass", manifest, evidenceId },
      });
    return Response.json({ evidenceId, manifest: { ...manifest, snapshotDigest: "wrong" } });
  });
  const client = new Ucap({ baseUrl, token: "private" });
  assert.equal((await client.ciGate(assetId, event)).gate, "blocked");
  mode = "mismatch";
  await assert.rejects(client.ciGate(assetId, event), (e) => e.code === "CI_EVIDENCE_MISMATCH");
});
