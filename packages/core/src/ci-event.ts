import { createHash, createPublicKey, verify } from "node:crypto";

export type CiEvent = {
  eventId: string;
  version: number;
  issuedAt: number;
  repositoryId: string;
  commit: string;
  snapshotDigest: string;
  signature: string;
};
export type CiScope = { organizationId: string; assetId: string; userId: string };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hex64 = /^[a-f0-9]{64}$/;
const hex128 = /^[a-f0-9]{128}$/;

// All fields are constrained by the contract and this independent check.
// Array encoding avoids ambiguous property order and binds the signature
// to the actor, organization, asset, key version and immutable source.
export function ciMessage(scope: CiScope, event: CiEvent): Buffer {
  if (
    ![scope.organizationId, scope.assetId, scope.userId, event.eventId].every(
      (v) => typeof v === "string" && uuid.test(v),
    ) ||
    !Number.isSafeInteger(event.version) ||
    event.version < 1 ||
    !Number.isSafeInteger(event.issuedAt) ||
    event.issuedAt < 0 ||
    event.repositoryId !== "ucap.synthetic.git.good.v1" ||
    typeof event.commit !== "string" ||
    !/^[a-f0-9]{40}$/.test(event.commit) ||
    typeof event.snapshotDigest !== "string" ||
    !hex64.test(event.snapshotDigest)
  )
    throw Error("INVALID_CI_EVENT");
  return Buffer.from(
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
    "utf8",
  );
}
export function ciFingerprint(scope: CiScope, event: CiEvent) {
  return createHash("sha256").update(ciMessage(scope, event)).digest("hex");
}
export function freshCiEvent(issuedAt: number, now: number) {
  return (
    Number.isSafeInteger(issuedAt) &&
    issuedAt >= 0 &&
    Number.isSafeInteger(now) &&
    issuedAt >= now - 300 &&
    issuedAt <= now + 30
  );
}
export function verifyCiEvent(scope: CiScope, event: CiEvent, publicKey: string) {
  if (
    typeof publicKey !== "string" ||
    !hex64.test(publicKey) ||
    typeof event.signature !== "string" ||
    !hex128.test(event.signature)
  )
    return false;
  try {
    // RFC 8410 Ed25519 SubjectPublicKeyInfo (fixed algorithm, raw 32-byte key).
    const key = createPublicKey({
      key: Buffer.concat([
        Buffer.from("302a300506032b6570032100", "hex"),
        Buffer.from(publicKey, "hex"),
      ]),
      format: "der",
      type: "spki",
    });
    return verify(null, ciMessage(scope, event), key, Buffer.from(event.signature, "hex"));
  } catch {
    return false;
  }
}
