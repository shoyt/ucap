// Disposable end-to-end signed event test. Private keys and bearer tokens
// remain in process memory, never in output or arguments.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ucap } from "../sdk/javascript/index.mjs";

assert.match(process.env.COMPOSE_PROJECT_NAME ?? "", /^ucap-ci-[a-f0-9-]{36}$/);
const [baseUrl, assetId, otherAsset] = process.argv.slice(2);
const admin = readFileSync(0, "utf8").trim();
new Ucap({ baseUrl, token: admin }); // enforce the local synthetic URL boundary
const uri = new URL(baseUrl);
assert.equal(uri.hostname, "127.0.0.1");
async function request(status, method, path, token, body, key) {
  const response = await fetch(`${baseUrl}/${path}`, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  assert.equal(response.status, status, `${method} ${path}: ${value.code ?? "unexpected status"}`);
  return value;
}
const role = (
  await request(
    200,
    "POST",
    "admin/roles",
    admin,
    {
      name: "Synthetic CI",
      permissions: ["asset.read", "assessment.start", "assessment.read", "evidence.read"],
    },
    randomUUID(),
  )
).id;
const serviceId = (
  await request(
    200,
    "POST",
    "admin/service-accounts",
    admin,
    { username: "synthetic-ci-service", grants: [{ roleId: role, assetId }] },
    randomUUID(),
  )
).id;
const credential = await request(
  200,
  "POST",
  `admin/service-accounts/${serviceId}/credentials`,
  admin,
  { days: 1, version: 1 },
  randomUUID(),
);
const token = credential.token;
assert.ok(typeof token === "string" && token.length === 43);
const principal = await request(200, "GET", "session", token);
assert.equal(principal.userId, serviceId);
const source = JSON.parse(readFileSync("contracts/repository-sources.json", "utf8"))["git-good"];
const pin = JSON.parse(readFileSync("contracts/fixtures.json", "utf8"))["git-good"];
const pair = generateKeyPairSync("ed25519");
const publicKey = pair.publicKey
  .export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
const binding = { serviceId, publicKey, enabled: true, version: 0 };
const bindingPath = `admin/assets/${assetId}/ci`;
const bindingKey = randomUUID();
assert.equal((await request(200, "PUT", bindingPath, admin, binding, bindingKey)).version, 1);
assert.equal((await request(200, "PUT", bindingPath, admin, binding, bindingKey)).replayed, true);
assert.equal(
  (await request(409, "PUT", bindingPath, admin, binding, randomUUID())).code,
  "VERSION_CONFLICT",
);
assert.equal((await request(200, "GET", bindingPath, admin)).publicKey, publicKey);
const now = Math.floor(Date.now() / 1000);
function signed(changes = {}, scopeAsset = assetId, scopeActor = serviceId) {
  const event = {
    eventId: randomUUID(),
    version: 1,
    issuedAt: now,
    repositoryId: source.repositoryId,
    commit: source.commit,
    snapshotDigest: pin,
    ...changes,
  };
  const canonical = Buffer.from(
    JSON.stringify([
      "ucap.ci-event.v1",
      principal.organizationId,
      scopeAsset,
      scopeActor,
      event.version,
      event.eventId,
      event.issuedAt,
      event.repositoryId,
      event.commit,
      event.snapshotDigest,
    ]),
  );
  return { ...event, signature: sign(null, canonical, pair.privateKey).toString("hex") };
}
const path = `assets/${assetId}/ci-events`;
const event = signed();
assert.equal(
  (await request(400, "POST", path, token, event, randomUUID())).code,
  "EVENT_KEY_MISMATCH",
);
assert.equal(
  (await request(403, "POST", path, token, { ...event, signature: "0".repeat(128) }, event.eventId))
    .code,
  "INVALID_CI_SIGNATURE",
);
assert.equal(
  (
    await request(
      403,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId }, otherAsset),
      event.eventId,
    )
  ).code,
  "INVALID_CI_SIGNATURE",
);
assert.equal(
  (
    await request(
      403,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId }, assetId, randomUUID()),
      event.eventId,
    )
  ).code,
  "INVALID_CI_SIGNATURE",
);
assert.equal(
  (
    await request(
      409,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId, issuedAt: now - 301 }),
      event.eventId,
    )
  ).code,
  "STALE_EVENT",
);
assert.equal(
  (
    await request(
      409,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId, issuedAt: now + 60 }),
      event.eventId,
    )
  ).code,
  "STALE_EVENT",
);
assert.equal(
  (
    await request(
      409,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId, commit: "0".repeat(40) }),
      event.eventId,
    )
  ).code,
  "SOURCE_CHANGED",
);
await request(403, "POST", `assets/${otherAsset}/ci-events`, token, event, event.eventId);
const ids = await Promise.all(
  Array.from({ length: 4 }, () => request(200, "POST", path, token, event, event.eventId)),
);
assert.ok(ids.every((value) => value.id === ids[0].id));
const assessmentId = ids[0].id;
assert.equal(
  (
    await request(
      409,
      "POST",
      path,
      token,
      signed({ eventId: event.eventId, issuedAt: now - 1 }),
      event.eventId,
    )
  ).code,
  "IDEMPOTENCY_CONFLICT",
);
const client = new Ucap({ baseUrl, token });
assert.equal((await client.ciEvent(assetId, event.eventId)).id, assessmentId);
const gate = await client.ciGate(assetId, event, { timeoutMs: 120000 });
assert.equal(gate.gate, "pass");
assert.equal(gate.assessmentId, assessmentId);
// Removing a binding rejects future submissions; past authorized lookup remains.
assert.equal(
  (
    await request(
      200,
      "PUT",
      bindingPath,
      admin,
      { ...binding, enabled: false, version: 1 },
      randomUUID(),
    )
  ).version,
  2,
);
const later = signed({ version: 2 });
await request(403, "POST", path, token, later, later.eventId);
assert.equal((await client.ciEvent(assetId, event.eventId)).id, assessmentId);
await request(
  200,
  "POST",
  `admin/service-accounts/${serviceId}/revocations`,
  admin,
  { version: credential.version },
  randomUUID(),
);
await request(401, "GET", `${path}/${event.eventId}`, token);
console.log(
  JSON.stringify({
    scope: "synthetic",
    eventId: event.eventId,
    assessmentId,
    gate: gate.gate,
    evidenceId: gate.evidenceId,
    assetId,
    source: {
      repositoryId: event.repositoryId,
      commit: event.commit,
      snapshotDigest: event.snapshotDigest,
    },
    identicalDeliveryCount: ids.length,
    signatureTamperRejected: true,
    scopeRejected: true,
    staleRejected: true,
    conflictingReplayRejected: true,
    bindingRevocationRejected: true,
    credentialRevocationRejected: true,
  }),
);
