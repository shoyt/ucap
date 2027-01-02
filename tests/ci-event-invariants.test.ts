import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ciFingerprint,
  ciMessage,
  freshCiEvent,
  verifyCiEvent,
} from "../packages/core/src/ci-event.js";

const scope = {
  organizationId: "00000000-0000-4000-8000-000000000001",
  assetId: "00000000-0000-4000-8000-000000000002",
  userId: "00000000-0000-4000-8000-000000000003",
};
const event = {
  eventId: "00000000-0000-4000-8000-000000000004",
  version: 1,
  issuedAt: 10_000,
  repositoryId: "ucap.synthetic.git.good.v1",
  commit: "a".repeat(40),
  snapshotDigest: "b".repeat(64),
  signature: "",
};
const pair = generateKeyPairSync("ed25519");
const key = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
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
const invalid = (value: Parameters<typeof ciMessage>[1], changed = scope) =>
  expect(() => ciMessage(changed, value)).toThrow("INVALID_CI_EVENT");

describe("signed synthetic CI event", () => {
  it("binds every field using the independent canonical encoding", () => {
    expect(ciMessage(scope, signed)).toEqual(message);
    expect(verifyCiEvent(scope, signed, key)).toBe(true);
    for (const field of ["organizationId", "assetId", "userId"] as const) {
      expect(verifyCiEvent({ ...scope, [field]: event.eventId }, signed, key)).toBe(false);
    }
    for (const change of [
      { version: 2 },
      { eventId: scope.organizationId },
      { issuedAt: 10_001 },
      { repositoryId: "foreign" },
      { commit: "c".repeat(40) },
      { snapshotDigest: "d".repeat(64) },
    ]) {
      expect(verifyCiEvent(scope, { ...signed, ...change }, key)).toBe(false);
    }
    expect(ciFingerprint(scope, signed)).not.toEqual(
      ciFingerprint(scope, { ...signed, issuedAt: 10_001 }),
    );
    expect(ciFingerprint(scope, signed)).toEqual(
      ciFingerprint(scope, { ...signed, signature: "not signed" }),
    );
  });
  it("rejects malformed scope and event identifiers", () => {
    invalid(signed, { ...scope, organizationId: "foreign" });
    invalid(signed, { ...scope, assetId: "" });
    invalid(signed, { ...scope, userId: "../owner" });
    invalid({ ...signed, eventId: "not-uuid" });
  });
  it("requires a positive safe integer key version", () => {
    for (const version of [0, -1, 1.25, Infinity, Number.MAX_SAFE_INTEGER + 1])
      invalid({ ...signed, version });
  });
  it("requires a nonnegative safe integer issued time", () => {
    for (const issuedAt of [-1, 0.25, Infinity, Number.MAX_SAFE_INTEGER + 1])
      invalid({ ...signed, issuedAt });
    expect(() => ciMessage(scope, { ...signed, issuedAt: 0 })).not.toThrow();
  });
  it("rejects a source outside the approved repository", () => {
    invalid({ ...signed, repositoryId: "ucap.synthetic.git.bad.v1" });
  });
  it("requires the exact lowercase commit and snapshot digest shapes", () => {
    for (const commit of ["a".repeat(39), "A".repeat(40), "a".repeat(41), "g".repeat(40)])
      invalid({ ...signed, commit });
    for (const snapshotDigest of ["b".repeat(63), "B".repeat(64), "b".repeat(65), "g".repeat(64)])
      invalid({ ...signed, snapshotDigest });
  });
  it("bounds freshness on both sides including invalid clocks", () => {
    expect(freshCiEvent(9700, 10000)).toBe(true);
    expect(freshCiEvent(10030, 10000)).toBe(true);
    for (const issuedAt of [9699, 10031, 10000.5, -1, Infinity])
      expect(freshCiEvent(issuedAt, 10000)).toBe(false);
    expect(freshCiEvent(-1, 0)).toBe(false);
    expect(freshCiEvent(10000, 10000.5)).toBe(false);
    expect(freshCiEvent(10000, NaN)).toBe(false);
    expect(freshCiEvent(0, 0)).toBe(true);
  });
  it("rejects wrong keys signatures and noncanonical hexadecimal", () => {
    const other = generateKeyPairSync("ed25519")
      .publicKey.export({ format: "der", type: "spki" })
      .subarray(-32)
      .toString("hex");
    expect(verifyCiEvent(scope, signed, other)).toBe(false);
    expect(verifyCiEvent(scope, signed, key.toUpperCase())).toBe(false);
    expect(verifyCiEvent(scope, signed, key + "ff")).toBe(false);
    expect(
      verifyCiEvent(scope, { ...signed, signature: signed.signature.toUpperCase() }, key),
    ).toBe(false);
    expect(verifyCiEvent(scope, { ...signed, signature: signed.signature + "ff" }, key)).toBe(
      false,
    );
    expect(verifyCiEvent(scope, { ...signed, signature: "0".repeat(128) }, key)).toBe(false);
    expect(verifyCiEvent(scope, { ...signed, commit: "wrong" }, key)).toBe(false);
  });
});
