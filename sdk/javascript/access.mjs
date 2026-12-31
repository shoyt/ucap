// Disposable access suite passes synthetic session tokens through stdin only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Ucap, UcapError } from "@ucap/client";

const [, , baseUrl, assetId, foreign] = process.argv;
const [first, second] = (await new Response(process.stdin).text()).split("\n");
const reader = new Ucap({ baseUrl, token: first });
const admin = new Ucap({ baseUrl, token: second });
const denied = (e) => e instanceof UcapError && e.status === 403 && !!e.correlationId;
assert.deepEqual(
  (await reader.assets()).assets.map((a) => a.assetId),
  [assetId],
);
assert.equal((await reader.asset(assetId)).assetId, assetId);
await assert.rejects(reader.asset(foreign), denied);
await assert.rejects(reader.start(assetId), denied);
await assert.rejects(
  reader.register({ fixture: "good", name: "Denied", authorizeReadOnly: true }),
  denied,
);
const key = randomUUID();
const job = await admin.start(assetId, { key });
assert.deepEqual(await admin.start(assetId, { key }), job);
await assert.rejects(admin.start(foreign, { key }), (e) => e.status === 409);
const queued = await admin.assessment(job.id);
assert.equal(queued.status, "queued");
await admin.cancel(job.id, queued.version);
assert.equal((await admin.wait(job.id)).status, "canceled");
console.log(
  "PASS SDK scoped discovery, denied writes, replay, changed intent conflict and cancellation",
);
