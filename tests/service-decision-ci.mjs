// Source-bound diagnostic only. No external remotes, credentials, or CI jobs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
async function exercise() {
  assert.match(process.env.COMPOSE_PROJECT_NAME ?? "", /^ucap-decision-[a-f0-9-]{36}$/);
  const [base, asset, other] = process.argv.slice(2);
  assert.equal(process.argv.length, 5);
  assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/v1$/);
  assert.match(asset, uuid);
  assert.match(other, uuid);
  assert.notEqual(asset, other);
  const admin = readFileSync(0, "utf8").trim();
  assert.match(admin, /^[A-Za-z0-9_-]{43}$/);
  async function request(status, method, path, token, body, key, code) {
    const response = await fetch(`${base}/${path}`, {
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
    assert.equal(response.status, status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      assert.ok(size <= 131072);
      chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (code) assert.equal(value.code, code);
    return value;
  }
  const role = await request(
    200,
    "POST",
    "admin/roles",
    admin,
    {
      name: "Diagnostic CI lineage",
      permissions: ["asset.read", "assessment.start", "assessment.read", "evidence.read"],
    },
    randomUUID(),
  );
  const service = await request(
    200,
    "POST",
    "admin/service-accounts",
    admin,
    { username: "decision-ci-service", grants: [{ roleId: role.id, assetId: asset }] },
    randomUUID(),
  );
  const credentials = await request(
    200,
    "POST",
    `admin/service-accounts/${service.id}/credentials`,
    admin,
    { version: 1, days: 1 },
    randomUUID(),
  );
  const token = credentials.token;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const principal = await request(200, "GET", "session", token);
  assert.equal(principal.userId, service.id);
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey
    .export({ format: "der", type: "spki" })
    .subarray(-32)
    .toString("hex");
  const binding = { serviceId: service.id, publicKey, enabled: true, version: 0 };
  const bindingPath = `admin/assets/${asset}/ci`;
  const key = randomUUID();
  assert.equal((await request(200, "PUT", bindingPath, admin, binding, key)).version, 1);
  assert.equal((await request(200, "PUT", bindingPath, admin, binding, key)).replayed, true);
  await request(409, "PUT", bindingPath, admin, binding, randomUUID(), "VERSION_CONFLICT");
  assert.equal((await request(200, "GET", bindingPath, admin)).publicKey, publicKey);
  await request(403, "PUT", `admin/assets/${other}/ci`, admin, binding, randomUUID(), "FORBIDDEN");

  const sources = JSON.parse(readFileSync("contracts/repository-sources.json", "utf8"));
  const pins = JSON.parse(readFileSync("contracts/fixtures.json", "utf8"));
  const source = sources["git-good"];
  const now = Math.floor(Date.now() / 1000);
  function signed(overrides = {}, scopeAsset = asset, actor = service.id) {
    const event = {
      eventId: randomUUID(),
      version: 1,
      issuedAt: now,
      repositoryId: source.repositoryId,
      commit: source.commit,
      snapshotDigest: pins["git-good"],
      ...overrides,
    };
    const bytes = Buffer.from(
      JSON.stringify([
        "ucap.ci-event.v1",
        principal.organizationId,
        scopeAsset,
        actor,
        event.version,
        event.eventId,
        event.issuedAt,
        event.repositoryId,
        event.commit,
        event.snapshotDigest,
      ]),
    );
    return { ...event, signature: sign(null, bytes, pair.privateKey).toString("hex") };
  }
  const path = `assets/${asset}/ci-events`;
  const event = signed();
  const deliver = (status, value, code, id = value.eventId) =>
    request(status, "POST", path, token, value, id, code);
  await deliver(400, event, "EVENT_KEY_MISMATCH", randomUUID());
  await deliver(403, { ...event, signature: "0".repeat(128) }, "INVALID_CI_SIGNATURE");
  await deliver(403, signed({}, other), "INVALID_CI_SIGNATURE");
  await deliver(403, signed({}, asset, randomUUID()), "INVALID_CI_SIGNATURE");
  await deliver(409, signed({ issuedAt: now - 301 }), "STALE_EVENT");
  await deliver(409, signed({ issuedAt: now + 60 }), "STALE_EVENT");
  await deliver(409, signed({ commit: sources["git-bad"].commit }), "SOURCE_CHANGED");
  await deliver(409, signed({ snapshotDigest: pins["git-bad"] }), "SOURCE_CHANGED");
  await request(403, "POST", `assets/${other}/ci-events`, token, event, event.eventId, "FORBIDDEN");
  await request(404, "GET", `${path}/${event.eventId}`, token, undefined, undefined, "NOT_FOUND");
  const accepted = await deliver(200, event);
  const repeated = await deliver(200, event);
  assert.equal(accepted.id, repeated.id);
  await deliver(409, signed({ eventId: event.eventId, issuedAt: now - 1 }), "IDEMPOTENCY_CONFLICT");
  const launcher = spawnSync("bash", ["scripts/assess.sh"], {
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
    timeout: 160000,
    maxBuffer: 131072,
  });
  assert.ok(!launcher.error && launcher.status === 0 && !launcher.signal);
  assert.equal(launcher.stdout.trim(), "Assessment submitted");
  const receipt = await request(200, "GET", `${path}/${event.eventId}`, token);
  const report = await request(200, "GET", `assessments/${accepted.id}`, token);
  const evidence = await request(200, "GET", `evidence/${report.report.evidenceId}`, token);
  assert.equal(receipt.id, accepted.id);
  assert.equal(receipt.status, "completed");
  assert.equal(report.report.gate, "pass");
  assert.deepEqual(report.report.manifest, evidence.manifest);
  assert.equal(evidence.manifest.snapshotDigest, pins["git-good"]);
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
  await deliver(403, signed({ version: 2 }), "INVALID_CI_SIGNATURE");
  assert.deepEqual(await request(200, "GET", `${path}/${event.eventId}`, token), receipt);
  await request(
    200,
    "POST",
    `admin/service-accounts/${service.id}/revocations`,
    admin,
    { version: credentials.version },
    randomUUID(),
  );
  await request(
    401,
    "GET",
    `${path}/${event.eventId}`,
    token,
    undefined,
    undefined,
    "UNAUTHORIZED",
  );
  console.log(
    JSON.stringify({ signedCiLineage: true, signedCiReplay: true, signedCiRevocation: true }),
  );
}
try {
  await exercise();
} catch {
  // No request, signing, bearer, response or subprocess values escape.
  process.exitCode = 1;
  console.error("Disposable signed CI diagnostic refused");
}
