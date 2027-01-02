// Disposable end-to-end signed event test. Private keys and bearer tokens
// remain in process memory, never in output or arguments.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ucap } from "../sdk/javascript/index.mjs";

assert.match(process.env.COMPOSE_PROJECT_NAME ?? "", /^ucap-ci-[a-f0-9-]{36}$/);
const [baseUrl, assetId, otherAsset, successorAsset, capacityJob] = process.argv.slice(2);
assert.match(capacityJob, /^[a-f0-9-]{36}$/);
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
const sources = JSON.parse(readFileSync("contracts/repository-sources.json", "utf8"));
const pins = JSON.parse(readFileSync("contracts/fixtures.json", "utf8"));
const source = sources["git-good"];
const pin = pins["git-good"];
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
function signed(
  changes = {},
  scopeAsset = assetId,
  scopeActor = serviceId,
  privateKey = pair.privateKey,
) {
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
  return { ...event, signature: sign(null, canonical, privateKey).toString("hex") };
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
// The disposable database is genuinely full, with synthetic future-dated
// jobs. A refused signed event must not leave a receipt or reserve its key.
const overflow = await request(429, "POST", path, token, event, event.eventId);
assert.equal(overflow.code, "QUEUE_FULL");
await request(404, "GET", `${path}/${event.eventId}`, token);
assert.deepEqual(
  await request(200, "POST", `assessments/${capacityJob}/cancel`, admin, { version: 1 }),
  { status: "ok" },
);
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
// Exercise the public adapter against the actual running API. Its only
// credential input is stdin, and the coverage variant retains ranges only.
const cliExits = {};
function cliGate(label, asset, bearer, signedEvent, exitCode) {
  const args = [baseUrl, asset, ...(label === "pass" ? [] : ["--reconcile"])];
  const coverage = process.env.UCAP_RUNTIME_COVERAGE === "1";
  const command = coverage ? "python3" : process.execPath;
  const argv = coverage
    ? [
        "-I",
        "-B",
        "tests/sdk-ci-coverage.py",
        join(process.env.UCAP_RESULTS, `sdk-ci-coverage-${label}.json`),
        label,
        ...args,
      ]
    : ["sdk/javascript/ci-gate.mjs", ...args];
  const result = spawnSync(command, argv, {
    input: JSON.stringify({ token: bearer, event: signedEvent }),
    encoding: "utf8",
    timeout: 150000,
  });
  assert.ok(!result.error && result.status === exitCode, "CI adapter exit mismatch");
  cliExits[label] = result.status;
  return JSON.parse(result.stdout);
}

const client = new Ucap({ baseUrl, token });
assert.equal((await client.ciEvent(assetId, event.eventId)).id, assessmentId);
const gate = cliGate("pass", assetId, token, event, 0);
assert.equal(gate.gate, "pass");
assert.equal(gate.assessmentId, assessmentId);
// Only public signing material and synthetic receipts/evidence are retained.
// Never serialize any bearer, credential envelope or private key.
async function proof(client, scopeAsset, scopeActor, key, signedEvent, outcome) {
  const receipt = await client.ciEvent(scopeAsset, signedEvent.eventId);
  const assessment = await client.assessment(outcome.assessmentId);
  const evidence = await client.evidence(outcome.evidenceId);
  assert.equal(receipt.status, "completed");
  assert.equal(assessment.report.evidenceId, evidence.evidenceId);
  assert.deepEqual(assessment.report.manifest, evidence.manifest);
  return {
    organizationId: principal.organizationId,
    actorId: scopeActor,
    publicKey: key,
    event: signedEvent,
    receipt,
    assessment,
    evidence,
  };
}
const priorProof = await proof(client, assetId, serviceId, publicKey, event, gate);

// A new commit of the same repository is not authorized by the earlier
// asset or binding. Do not infer authority from repository identity.
const changed = { commit: sources["git-bad"].commit, snapshotDigest: pins["git-bad"] };
const wrongRevision = signed(changed);
assert.equal(
  (await request(409, "POST", path, token, wrongRevision, wrongRevision.eventId)).code,
  "SOURCE_CHANGED",
);
const changedPath = `assets/${successorAsset}/ci-events`;
const outside = signed(changed, successorAsset);
await request(403, "POST", changedPath, token, outside, outside.eventId);
await request(403, "PUT", `admin/assets/${successorAsset}/ci`, admin, binding, randomUUID());
const successorId = (
  await request(
    200,
    "POST",
    "admin/service-accounts",
    admin,
    { username: "synthetic-successor-ci", grants: [{ roleId: role, assetId: successorAsset }] },
    randomUUID(),
  )
).id;
const successorCredential = await request(
  200,
  "POST",
  `admin/service-accounts/${successorId}/credentials`,
  admin,
  { days: 1, version: 1 },
  randomUUID(),
);
const successorPair = generateKeyPairSync("ed25519");
const successorKey = successorPair.publicKey
  .export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
const successorBinding = `admin/assets/${successorAsset}/ci`;
assert.equal(
  (
    await request(
      200,
      "PUT",
      successorBinding,
      admin,
      { serviceId: successorId, publicKey: successorKey, enabled: true, version: 0 },
      randomUUID(),
    )
  ).version,
  1,
);
const updatedEvent = signed(changed, successorAsset, successorId, successorPair.privateKey);
await request(403, "POST", path, successorCredential.token, updatedEvent, updatedEvent.eventId);
const successorAck = await request(
  200,
  "POST",
  changedPath,
  successorCredential.token,
  updatedEvent,
  updatedEvent.eventId,
);
const successorClient = new Ucap({ baseUrl, token: successorCredential.token });
const successorGate = cliGate(
  "blocked",
  successorAsset,
  successorCredential.token,
  updatedEvent,
  1,
);
assert.equal(successorGate.gate, "blocked");
assert.equal(successorGate.assessmentId, successorAck.id);
assert.notEqual(successorGate.evidenceId, gate.evidenceId);
const successorProof = await proof(
  successorClient,
  successorAsset,
  successorId,
  successorKey,
  updatedEvent,
  successorGate,
);
const unchanged = await client.ciGate(assetId, event);
assert.deepEqual(unchanged, gate);
assert.deepEqual(await client.evidence(gate.evidenceId), priorProof.evidence);
await request(
  200,
  "POST",
  `admin/service-accounts/${successorId}/revocations`,
  admin,
  { version: successorCredential.version },
  randomUUID(),
);
await request(401, "GET", `${changedPath}/${updatedEvent.eventId}`, successorCredential.token);
assert.deepEqual(
  cliGate("unavailable", successorAsset, successorCredential.token, updatedEvent, 2),
  { gate: "blocked", code: "UNAUTHORIZED" },
);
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
    proof: priorProof,
    identicalDeliveryCount: ids.length,
    queueCapacity: { limit: 32, overflowStatus: 429, receiptAbsent: true, retryAccepted: true },
    ciCliExits: cliExits,
    successor: {
      eventId: updatedEvent.eventId,
      assetId: successorAsset,
      assessmentId: successorGate.assessmentId,
      evidenceId: successorGate.evidenceId,
      gate: successorGate.gate,
      proof: successorProof,
      source: {
        repositoryId: updatedEvent.repositoryId,
        commit: updatedEvent.commit,
        snapshotDigest: updatedEvent.snapshotDigest,
      },
    },
    changedRevisionRejected: true,
    priorGatePreserved: true,
    successorScopeRequired: true,
    successorRevocationRejected: true,
    signatureTamperRejected: true,
    scopeRejected: true,
    staleRejected: true,
    conflictingReplayRejected: true,
    bindingRevocationRejected: true,
    credentialRevocationRejected: true,
  }),
);
