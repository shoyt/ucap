import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decrypt,
  digest,
  encrypt,
  type RecordData,
  rewrap,
  validateContext,
} from "../packages/evidence/src/envelope.js";

const bytes = Buffer.from("fabricated observation for a synthetic fixture");
function fixture() {
  const key = { nonce: randomBytes(12), key: randomBytes(32), version: 1 };
  const binding = {
    organizationId: randomUUID(),
    assetId: randomUUID(),
    assessmentId: randomUUID(),
    evidenceId: randomUUID(),
    objectId: randomUUID(),
    snapshotDigest: digest(Buffer.from("fixture")),
    purpose: "manifest",
    size: bytes.length,
    contentDigest: digest(bytes),
  };
  return { ...encrypt(binding, bytes, key), key, binding };
}
describe("evidence envelope v1", () => {
  it("uses fresh DEKs and nonces even for identical input", () => {
    const { row, data, key, binding } = fixture();
    expect(decrypt(row, data, key.key)).toEqual(bytes);
    const copy = encrypt(binding, bytes, { ...key, nonce: randomBytes(12) });
    expect(copy.data).not.toEqual(data);
    expect(copy.row.envelope.dekId).not.toBe(row.envelope.dekId);
    expect(copy.row.envelope.content.nonce).not.toBe(row.envelope.content.nonce);
    expect(data).not.toEqual(bytes);
  });
  it.each([
    "organizationId",
    "assetId",
    "assessmentId",
    "evidenceId",
    "objectId",
    "snapshotDigest",
    "purpose",
  ] as const)("rejects reassigned %s", (field) => {
    const { row, data, key } = fixture();
    expect(() => decrypt({ ...row, [field]: randomUUID() }, data, key.key)).toThrow();
  });
  it("rejects wrong keys and changed ciphertext, even with recomputed digest", () => {
    const { row, data, key } = fixture();
    expect(() => decrypt(row, data, randomBytes(32))).toThrow();
    data.writeUInt8(data.readUInt8(0) ^ 1, 0);
    expect(() => decrypt(row, data, key.key)).toThrow();
    expect(() => decrypt({ ...row, ciphertextDigest: digest(data) }, data, key.key)).toThrow();
  });
  it.each([
    (row: RecordData) => {
      row.envelope.wrap.tag = randomBytes(16).toString("base64");
    },
    (row: RecordData) => {
      row.envelope.content.tag = randomBytes(16).toString("base64");
    },
    (row: RecordData) => {
      row.envelope.wrap.wrappedKey = fixture().row.envelope.wrap.wrappedKey;
    },
    (row: RecordData) => {
      row.envelope.wrap.nonce = "bad";
    },
    (row: RecordData) => {
      row.envelope.kekVersion = 999;
    },
    (row: RecordData) => {
      Object.assign(row.envelope, { algorithm: "aes-128-gcm" });
    },
  ])("fails closed on altered or unsupported envelope case %#", (change) => {
    const { row, data, key } = fixture();
    change(row);
    expect(() => decrypt(row, data, key.key)).toThrow();
  });
  it("rewraps while preserving content identity, authenticated content and ciphertext", () => {
    const { row, data, key } = fixture();
    const target = { nonce: randomBytes(12), key: randomBytes(32), version: 2 };
    const changed = { ...row, envelope: rewrap(row, key.key, target), keyVersion: 2 };
    expect(changed.envelope.content).toEqual(row.envelope.content);
    expect(changed.envelope.wrap).not.toEqual(row.envelope.wrap);
    expect(decrypt(changed, data, target.key)).toEqual(bytes);
    expect(() => decrypt(changed, data, key.key)).toThrow();
    expect(decrypt(row, data, key.key)).toEqual(bytes);
  });
  it("rejects unbounded context strings", () => {
    const { binding } = fixture();
    expect(() =>
      validateContext({
        ...binding,
        correlationId: randomUUID(),
        actorId: randomUUID(),
        purpose: "x".repeat(81),
      }),
    ).toThrow();
  });
});
