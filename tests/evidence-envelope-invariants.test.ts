import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  type Binding,
  decrypt,
  type Envelope,
  encrypt,
  requireId,
  rewrap,
  validateContext,
} from "../packages/evidence/src/envelope.js";

const plaintext = Buffer.from("synthetic evidence invariant proof");
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const key = () => ({ key: randomBytes(32), nonce: randomBytes(12), version: 1 });
function binding(): Binding {
  return {
    organizationId: randomUUID(),
    assetId: randomUUID(),
    assessmentId: randomUUID(),
    evidenceId: randomUUID(),
    objectId: randomUUID(),
    snapshotDigest: sha(Buffer.from("synthetic-snapshot")),
    purpose: "proof",
    size: plaintext.length,
    contentDigest: sha(plaintext),
  };
}

// Independent format-1 implementation, not production serialization or digest.
function contentAAD(b: Binding, dekId: string) {
  return [
    "ucap.evidence",
    1,
    "aes-256-gcm",
    b.organizationId,
    b.assetId,
    b.assessmentId,
    b.snapshotDigest,
    b.purpose,
    b.evidenceId,
    b.objectId,
    dekId,
    b.size,
    b.contentDigest,
  ];
}
function wrapAAD(b: Binding, e: Envelope, digest: string) {
  return [
    "ucap.wrap",
    1,
    "aes-256-gcm",
    "local",
    e.kekVersion,
    contentAAD(b, e.dekId),
    digest,
    e.content.nonce,
    e.content.tag,
  ];
}
type Box = { nonce: string; tag: string };
function open(k: Buffer, box: Box, aad: unknown[], bytes: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", k, Buffer.from(box.nonce, "base64"), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(JSON.stringify(aad)));
  decipher.setAuthTag(Buffer.from(box.tag, "base64"));
  return Buffer.concat([decipher.update(bytes), decipher.final()]);
}
function seal(k: Buffer, nonce: Buffer, aad: unknown[], bytes: Buffer) {
  const cipher = createCipheriv("aes-256-gcm", k, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(JSON.stringify(aad)));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    data,
    box: { nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64") },
  };
}

function independentlySealed(
  options: {
    dekId?: string;
    ciphertextDigest?: string;
    contentDigest?: string;
    size?: number;
  } = {},
) {
  const b = binding();
  b.contentDigest = options.contentDigest ?? b.contentDigest;
  b.size = options.size ?? b.size;
  const kek = key();
  const dek = randomBytes(32);
  const dekId = options.dekId ?? randomUUID();
  try {
    const content = seal(dek, randomBytes(12), contentAAD(b, dekId), plaintext);
    const ciphertextDigest = options.ciphertextDigest ?? sha(content.data);
    const e: Envelope = {
      format: 1,
      algorithm: "aes-256-gcm",
      dekId,
      content: content.box,
      kekId: "local",
      kekVersion: kek.version,
      wrapAlgorithm: "aes-256-gcm",
      wrap: { nonce: "", tag: "", wrappedKey: "" },
    };
    const wrapped = seal(kek.key, kek.nonce, wrapAAD(b, e, ciphertextDigest), dek);
    e.wrap = { ...wrapped.box, wrappedKey: wrapped.data.toString("base64") };
    return {
      row: { ...b, ciphertextDigest, keyVersion: kek.version, envelope: e },
      data: content.data,
      kek,
    };
  } finally {
    dek.fill(0);
  }
}

it("matches the independent authenticated format for content and wrapped keys", () => {
  const b = binding();
  const kek = key();
  const { row, data } = encrypt(b, plaintext, kek);
  const envelope = row.envelope;
  expect(row.ciphertextDigest).toBe(sha(data));
  expect(envelope).toMatchObject({
    format: 1,
    algorithm: "aes-256-gcm",
    wrapAlgorithm: "aes-256-gcm",
    kekId: "local",
    kekVersion: 1,
  });
  expect(() => {
    const dek = open(
      kek.key,
      envelope.wrap,
      wrapAAD(b, envelope, sha(data)),
      Buffer.from(envelope.wrap.wrappedKey, "base64"),
    );
    try {
      expect(dek).toHaveLength(32);
      expect(open(dek, envelope.content, contentAAD(b, envelope.dekId), data)).toEqual(plaintext);
    } finally {
      dek.fill(0);
    }
  }).not.toThrow();
  const independent = independentlySealed();
  expect(() =>
    expect(decrypt(independent.row, independent.data, independent.kek.key)).toEqual(plaintext),
  ).not.toThrow();
  const next = { ...key(), version: 2 };
  const changed = { ...row, envelope: rewrap(row, kek.key, next), keyVersion: 2 };
  expect(changed.envelope.content).toEqual(envelope.content);
  expect(changed.envelope.dekId).toEqual(envelope.dekId);
  expect(() => expect(decrypt(changed, data, next.key)).toEqual(plaintext)).not.toThrow();
});

it("refuses even authentically encrypted data with inconsistent identity or digests", () => {
  for (const options of [
    { ciphertextDigest: "a".repeat(64) },
    { contentDigest: "b".repeat(64) },
    { size: plaintext.length + 1 },
    { dekId: "not-an-identifier" },
  ]) {
    const { row, data, kek } = independentlySealed(options);
    expect(() => decrypt(row, data, kek.key)).toThrow();
  }
});

it("rejects unsupported metadata even when the original authentication tags are valid", () => {
  for (const patch of [
    { format: 2 },
    { algorithm: "aes-128-gcm" },
    { wrapAlgorithm: "aes-128-gcm" },
    { kekId: "remote" },
    { kekVersion: 2 },
  ]) {
    const { row, data, kek } = independentlySealed();
    Object.assign(row.envelope, patch);
    expect(() => decrypt(row, data, kek.key)).toThrow();
  }
});

it("does not accept altered wrapping tags or noncanonical base64 encodings", () => {
  const { row, data, kek } = independentlySealed();
  const changed = structuredClone(row);
  const tag = Buffer.from(changed.envelope.wrap.tag, "base64");
  tag[0] ^= 1;
  changed.envelope.wrap.tag = tag.toString("base64");
  expect(() => decrypt(changed, data, kek.key)).toThrow();
  // 16 bytes carry four unused bits in the last data character. Changing an
  // unused bit leaves decoded bytes identical but violates canonical encoding.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const original = row.envelope.wrap.tag;
  const offset = original.length - 3;
  const alias =
    original.slice(0, offset) +
    alphabet[alphabet.indexOf(original[offset]) ^ 1] +
    original.slice(offset + 1);
  expect(Buffer.from(alias, "base64")).toEqual(Buffer.from(original, "base64"));
  row.envelope.wrap.tag = alias;
  expect(() => decrypt(row, data, kek.key)).toThrow();
});

it("rejects unsupported nonce lengths at encryption time", () => {
  for (const length of [8, 11, 13, 16]) {
    const kek = { ...key(), nonce: randomBytes(length) };
    expect(() => encrypt(binding(), plaintext, kek)).toThrow("Invalid nonce");
  }
});

it("rejects malformed identifiers and unbounded or ambiguous evidence context", () => {
  const b = binding();
  const context = { ...b, actorId: randomUUID(), correlationId: randomUUID() };
  expect(() => validateContext(context)).not.toThrow();
  for (const name of [
    "organizationId",
    "assetId",
    "assessmentId",
    "actorId",
    "correlationId",
  ] as const)
    expect(() => validateContext({ ...context, [name]: "../foreign" })).toThrow();
  for (const id of ["", "not-a-uuid", "A".repeat(36)]) expect(() => requireId(id)).toThrow();
  for (const purpose of ["", "a".repeat(81), "not a scalar", "../path/name"])
    expect(() => validateContext({ ...context, purpose })).toThrow();
  for (const snapshotDigest of ["a".repeat(63), "G".repeat(64), "A".repeat(64)])
    expect(() => validateContext({ ...context, snapshotDigest })).toThrow();
});
