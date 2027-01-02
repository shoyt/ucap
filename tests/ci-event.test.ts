import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  ciFingerprint,
  ciMessage,
  freshCiEvent,
  snapshot,
  sourceFor,
  verifyCiEvent,
} from "@ucap/core";
import { expect, it } from "vitest";

const source = sourceFor("git-good");
if (!source) throw Error("Missing synthetic source");
const scope = { organizationId: randomUUID(), assetId: randomUUID(), userId: randomUUID() };
const pair = generateKeyPairSync("ed25519");
const key = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const other = generateKeyPairSync("ed25519")
  .publicKey.export({ format: "der", type: "spki" })
  .subarray(-32)
  .toString("hex");
const event = {
  eventId: randomUUID(),
  version: 1,
  issuedAt: 12345,
  repositoryId: source.repositoryId,
  commit: source.commit,
  snapshotDigest: snapshot("git-good") ?? "",
  signature: "",
};
const message = Buffer.from(
  JSON.stringify([
    "ucap.ci-event.v1",
    scope.organizationId,
    scope.assetId,
    scope.userId,
    event.version,
    event.eventId,
    event.issuedAt,
    event.repositoryId,
    event.commit,
    event.snapshotDigest,
  ]),
);
const signed = { ...event, signature: sign(null, message, pair.privateKey).toString("hex") };

it("uses a reproducible explicit canonical signature and binds every signed field", () => {
  expect(ciMessage(scope, signed)).toEqual(message);
  expect(verifyCiEvent(scope, signed, key)).toBe(true);
  expect(verifyCiEvent(scope, signed, other)).toBe(false);
  for (const field of ["organizationId", "assetId", "userId"] as const)
    expect(verifyCiEvent({ ...scope, [field]: randomUUID() }, signed, key)).toBe(false);
  for (const changed of [
    { ...signed, eventId: randomUUID() },
    { ...signed, version: 2 },
    { ...signed, issuedAt: 12346 },
    { ...signed, repositoryId: "unauthorized" },
    { ...signed, commit: "1".repeat(40) },
    { ...signed, snapshotDigest: "2".repeat(64) },
    { ...signed, signature: "0".repeat(128) },
  ]) {
    expect(verifyCiEvent(scope, changed, key)).toBe(false);
  }
  expect(ciFingerprint(scope, signed)).toBe(
    ciFingerprint(scope, { ...signed, signature: "different" }),
  );
  expect(ciFingerprint(scope, signed)).not.toBe(
    ciFingerprint(scope, { ...signed, issuedAt: 12346 }),
  );
});
it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])("refuses invalid key version %s", (version) => {
  expect(() => ciMessage(scope, { ...signed, version })).toThrow("INVALID_CI_EVENT");
});
it.each([
  [-1, false],
  [9699, false],
  [9700, true],
  [10000, true],
  [10030, true],
  [10031, false],
  [10000.1, false],
])("uses bounded event freshness", (time, allowed) =>
  expect(freshCiEvent(time, 10000)).toBe(allowed),
);
it("rejects malformed signature, IDs, bytes and time", () => {
  expect(verifyCiEvent(scope, signed, "x")).toBe(false);
  expect(verifyCiEvent(scope, { ...signed, signature: "x" }, key)).toBe(false);
  expect(verifyCiEvent(scope, { ...signed, commit: "x" }, key)).toBe(false);
  expect(verifyCiEvent(scope, { ...signed, snapshotDigest: "x" }, key)).toBe(false);
  expect(verifyCiEvent(scope, { ...signed, issuedAt: -1 }, key)).toBe(false);
  expect(verifyCiEvent({ ...scope, assetId: "../admin" }, signed, key)).toBe(false);
  expect(freshCiEvent(10000, Number.NaN)).toBe(false);
});
