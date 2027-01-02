import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Ucap, UcapError } from "@ucap/client";

const baseUrl = "http://127.0.0.1:3710/v1";
const fixtureToken = "A".repeat(43);
test("loopback only, UUID paths, no token serialization", () => {
  assert.throws(() => new Ucap({ baseUrl: "https://example.org/v1", token: fixtureToken }));
  const client = new Ucap({ baseUrl, token: fixtureToken });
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
  const client = new Ucap({ baseUrl, token: fixtureToken });
  assert.deepEqual(await client.register(input, { key }), { id });
  assert.equal(stub.mock.callCount(), 2);
});
test("authorization failures retain the reference and are never retried", async (t) => {
  const correlationId = randomUUID();
  const stub = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: "FORBIDDEN", correlationId }, { status: 403 }),
  );
  const client = new Ucap({ baseUrl, token: fixtureToken });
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
  const client = new Ucap({ baseUrl, token: fixtureToken });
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
  await assert.rejects(new Ucap({ baseUrl, token: fixtureToken, timeoutMs: 20 }).assets(), {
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
  const client = new Ucap({ baseUrl, token: fixtureToken });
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
  const client = new Ucap({ baseUrl, token: fixtureToken });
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
  const client = new Ucap({ baseUrl, token: fixtureToken });
  assert.equal((await client.ciGate(assetId, event)).gate, "blocked");
  mode = "mismatch";
  await assert.rejects(client.ciGate(assetId, event), (e) => e.code === "CI_EVIDENCE_MISMATCH");
});

test("rejects every noncanonical transport URL and invalid deadline", () => {
  for (const invalid of [
    "https://127.0.0.1:3710/v1",
    "http://localhost:3710/v1",
    "http://127.0.0.1:3710/v1/",
    "http://user:password@127.0.0.1:3710/v1",
    "http://127.0.0.1:3710/v1?extra=1",
    "http://127.0.0.1:3710/v1#fragment",
  ])
    assert.throws(() => new Ucap({ baseUrl: invalid, token: fixtureToken }), TypeError);
  for (const timeoutMs of [0, 120001, 1.5, NaN])
    assert.throws(() => new Ucap({ baseUrl, token: fixtureToken, timeoutMs }), TypeError);
});

test("login establishes a bearer and unsuccessful logout still clears it", async (t) => {
  const stub = t.mock.method(globalThis, "fetch", async (url, req) => {
    if (req.method === "POST") {
      assert.equal(url, `${baseUrl}/session`);
      assert.equal(req.headers.Authorization, undefined);
      assert.deepEqual(JSON.parse(req.body), { username: "fixture", password: "not-real" });
      return Response.json({ token: fixtureToken });
    }
    assert.equal(req.headers.Authorization, `Bearer ${fixtureToken}`);
    if (req.method === "DELETE") {
      assert.equal(url, `${baseUrl}/session`);
      return Response.json({ code: "UNAVAILABLE" }, { status: 503 });
    }
    assert.equal(url, `${baseUrl}/assets`);
    return Response.json({ assets: [] });
  });
  const client = await Ucap.login({ baseUrl }, { username: "fixture", password: "not-real" });
  assert.deepEqual(await client.assets(), { assets: [] });
  await assert.rejects(client.logout(), { code: "UNAVAILABLE" });
  await assert.rejects(client.assets(), { code: "NO_SESSION" });
  assert.equal(stub.mock.callCount(), 3);
});

test("login rejects malformed session tokens without retry", async (t) => {
  let token;
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json({ token }));
  for (token of [undefined, "", 1, "A".repeat(42), "A".repeat(44), "!".repeat(43)])
    await assert.rejects(Ucap.login({ baseUrl }, { username: "fixture", password: "not-real" }), {
      code: "INVALID_SESSION",
    });
  assert.equal(stub.mock.callCount(), 6);
});

test("asset lookup and assessment submission use bounded UUID paths and mutation keys", async (t) => {
  const id = randomUUID();
  const stub = t.mock.method(globalThis, "fetch", async (url, req) => {
    if (req.method === "GET") assert.equal(url, `${baseUrl}/assets/${id}`);
    else {
      assert.equal(url, `${baseUrl}/assets/${id}/assessments`);
      assert.match(req.headers["Idempotency-Key"], /^[a-f0-9-]{36}$/i);
      assert.equal(req.body, undefined);
    }
    return Response.json({ id });
  });
  const client = new Ucap({ baseUrl, token: fixtureToken });
  assert.deepEqual(await client.asset(id), { id });
  assert.deepEqual(await client.start(id), { id });
  assert.throws(() => client.asset(null), TypeError);
  await assert.rejects(client.start(id, { key: "invalid" }), TypeError);
  assert.equal(stub.mock.callCount(), 2);
});

test("wait validates its deadline and stops while an assessment remains queued", async (t) => {
  const id = randomUUID();
  const stub = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "queued" }));
  const client = new Ucap({ baseUrl, token: fixtureToken });
  for (const timeoutMs of [0, 3600001, 1.5])
    await assert.rejects(client.wait(id, { timeoutMs }), TypeError);
  assert.equal(stub.mock.callCount(), 0);
  await assert.rejects(client.wait(id, { timeoutMs: 100 }), { name: "TimeoutError" });
  assert.equal(stub.mock.callCount(), 1);
});

test("CI gate rejects mismatched assessment identity, source, result, and evidence identity", async (t) => {
  const assetId = randomUUID();
  const id = randomUUID();
  const evidenceId = randomUUID();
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
  const initial = {
    assessmentId: id,
    assetId,
    status: "completed",
    report: { gate: "pass", manifest, evidenceId },
  };
  let assessment = initial;
  let evidence = { evidenceId, manifest };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith(`ci-events/${event.eventId}`)) return Response.json({ ...event, id });
    if (url.endsWith(`assessments/${id}`)) return Response.json(assessment);
    return Response.json(evidence);
  });
  const client = new Ucap({ baseUrl, token: fixtureToken });
  for (const changed of [
    { ...initial, assessmentId: randomUUID() },
    { ...initial, assetId: randomUUID() },
    { ...initial, report: null },
    { ...initial, report: { ...initial.report, gate: "unknown" } },
    ...[
      { assessmentId: randomUUID() },
      { assetId: randomUUID() },
      { snapshotDigest: "0".repeat(64) },
      { source: null },
      { source: { ...manifest.source, repositoryId: "wrong" } },
      { source: { ...manifest.source, commit: "0".repeat(40) } },
    ].map((change) => ({
      ...initial,
      report: { ...initial.report, manifest: { ...manifest, ...change } },
    })),
  ]) {
    assessment = changed;
    await assert.rejects(client.ciGate(assetId, event), { code: "CI_LINEAGE_MISMATCH" });
  }
  assessment = initial;
  evidence = { evidenceId: randomUUID(), manifest };
  await assert.rejects(client.ciGate(assetId, event), { code: "CI_EVIDENCE_MISMATCH" });
  assessment = { ...initial, status: "canceled", report: null };
  assert.deepEqual(await client.ciGate(assetId, event), {
    eventId: event.eventId,
    assessmentId: id,
    status: "canceled",
    gate: "blocked",
    reason: "ASSESSMENT_NOT_COMPLETED",
  });
});

test("polling and retry backoff preserve caller cancellation reasons", async (t) => {
  const id = randomUUID();
  let readStatus = 200;
  const stub = t.mock.method(globalThis, "fetch", async () =>
    readStatus === 200
      ? Response.json({ status: "queued" })
      : Response.json({ code: "UNAVAILABLE" }, { status: 503 }),
  );
  const client = new Ucap({ baseUrl, token: fixtureToken });
  for (const operation of ["wait", "retry"]) {
    readStatus = operation === "wait" ? 200 : 503;
    const controller = new AbortController();
    const reason = Error("fixture cancellation");
    const timer = setTimeout(() => controller.abort(reason), 50);
    try {
      const pending =
        operation === "wait"
          ? client.wait(id, { signal: controller.signal })
          : client.assets(controller.signal);
      await assert.rejects(pending, (error) => error === reason);
    } finally {
      clearTimeout(timer);
    }
  }
  assert.equal(stub.mock.callCount(), 2);
});


test("preserves HTTP status for malformed errors without reflecting untrusted fields", async (t) => {
  let body;
  const stub = t.mock.method(globalThis, "fetch", async (_url, req) => {
    assert.equal(req.redirect, "error");
    assert.equal(req.credentials, "omit");
    assert.equal(req.cache, "no-store");
    return Response.json(body, { status: 401 });
  });
  const client = new Ucap({ baseUrl, token: fixtureToken });
  for (body of [
    null,
    [],
    "fixture private error",
    { code: "PRIVATE_DETAIL", correlationId: "fixture value" },
    { code: { detail: "fixture value" } },
  ]) {
    await assert.rejects(client.assets(), {
      status: 401,
      code: "INVALID_RESPONSE",
      correlationId: undefined,
    });
  }
  body = { code: "UNAUTHORIZED", correlationId: "fixture private reference" };
  await assert.rejects(client.assets(), {
    status: 401,
    code: "UNAUTHORIZED",
    correlationId: undefined,
  });
  assert.equal(stub.mock.callCount(), 6);
});

test("rejects invalid explicit bearer formats before any fetch", () => {
  for (const token of [null, "", 1, "A".repeat(42), "A".repeat(44), "!".repeat(43)])
    assert.throws(() => new Ucap({ baseUrl, token }), TypeError);
});
