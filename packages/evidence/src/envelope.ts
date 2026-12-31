import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";

export interface EvidenceActor {
  actorId: string;
  correlationId: string;
}
export interface EvidenceScope extends EvidenceActor {
  organizationId: string;
  assetId: string;
}
export interface EvidenceContext extends EvidenceScope {
  assessmentId: string;
  snapshotDigest: string;
  purpose: string;
}
export interface Binding extends Omit<EvidenceContext, keyof EvidenceActor> {
  evidenceId: string;
  objectId: string;
  size: number;
  contentDigest: string;
}
export interface WrappingKey {
  key: Buffer;
  version: number;
  nonce: Buffer;
}
interface Box {
  nonce: string;
  tag: string;
}
export interface Envelope {
  format: 1;
  algorithm: "aes-256-gcm";
  dekId: string;
  content: Box;
  kekId: "local";
  kekVersion: number;
  wrapAlgorithm: "aes-256-gcm";
  wrap: Box & { wrappedKey: string };
}
export interface RecordData extends Binding {
  ciphertextDigest: string;
  keyVersion: number;
  envelope: Envelope;
}
export const MAX_BYTES = 16 * 1024 * 1024;
export function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
const algorithm = "aes-256-gcm";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function requireId(id: string) {
  if (typeof id !== "string" || !uuid.test(id)) throw Error("Invalid identifier");
}
export function validateContext(c: EvidenceContext) {
  for (const id of [c.organizationId, c.assetId, c.assessmentId, c.actorId, c.correlationId])
    requireId(id);
  if (!/^[a-f0-9]{64}$/.test(c.snapshotDigest) || !/^[A-Za-z0-9._:-]{1,80}$/.test(c.purpose))
    throw Error("Invalid evidence context");
}
function contentContext(b: Binding, dekId: string) {
  return [
    "ucap.evidence",
    1,
    algorithm,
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
function wrapContext(
  b: Binding,
  dekId: string,
  version: number,
  encryptedDigest: string,
  box: Box,
) {
  return [
    "ucap.wrap",
    1,
    algorithm,
    "local",
    version,
    contentContext(b, dekId),
    encryptedDigest,
    box.nonce,
    box.tag,
  ];
}
function decode(value: string, size: number) {
  if (typeof value !== "string" || value.length !== 4 * Math.ceil(size / 3))
    throw Error("Invalid envelope");
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== size || bytes.toString("base64") !== value) throw Error("Invalid envelope");
  return bytes;
}
function seal(key: Buffer, nonce: Buffer, aad: unknown[], bytes: Uint8Array) {
  if (nonce.length !== 12) throw Error("Invalid nonce");
  const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(JSON.stringify(aad)));
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return {
    data,
    box: { nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64") },
  };
}
function open(key: Buffer, box: Box, aad: unknown[], bytes: Buffer) {
  const cipher = createDecipheriv(algorithm, key, decode(box.nonce, 12), { authTagLength: 16 });
  cipher.setAAD(Buffer.from(JSON.stringify(aad)));
  cipher.setAuthTag(decode(box.tag, 16));
  // update() can yield unauthenticated plaintext. Release it only after final().
  const first = cipher.update(bytes);
  try {
    return Buffer.concat([first, cipher.final()]);
  } finally {
    first.fill(0);
  }
}
function wrap(
  dek: Buffer,
  kek: WrappingKey,
  b: Binding,
  dekId: string,
  encryptedDigest: string,
  content: Box,
): Envelope {
  const wrapped = seal(
    kek.key,
    kek.nonce,
    wrapContext(b, dekId, kek.version, encryptedDigest, content),
    dek,
  );
  return {
    format: 1,
    algorithm,
    dekId,
    content,
    kekId: "local",
    kekVersion: kek.version,
    wrapAlgorithm: algorithm,
    wrap: { ...wrapped.box, wrappedKey: wrapped.data.toString("base64") },
  };
}
function unwrap(key: Buffer, row: RecordData) {
  const e = row.envelope;
  if (
    e.format !== 1 ||
    e.algorithm !== algorithm ||
    e.wrapAlgorithm !== algorithm ||
    e.kekId !== "local" ||
    e.kekVersion !== row.keyVersion
  )
    throw Error("Invalid envelope");
  requireId(e.dekId);
  return open(
    key,
    e.wrap,
    wrapContext(row, e.dekId, row.keyVersion, row.ciphertextDigest, e.content),
    decode(e.wrap.wrappedKey, 32),
  );
}
export function encrypt(binding: Binding, bytes: Uint8Array, kek: WrappingKey) {
  const dek = randomBytes(32);
  try {
    const dekId = randomUUID();
    const { data, box } = seal(dek, randomBytes(12), contentContext(binding, dekId), bytes);
    const ciphertextDigest = digest(data);
    const row: RecordData = {
      ...binding,
      ciphertextDigest,
      keyVersion: kek.version,
      envelope: wrap(dek, kek, binding, dekId, ciphertextDigest, box),
    };
    return { row, data };
  } finally {
    dek.fill(0);
  }
}
export function decrypt(row: RecordData, data: Buffer, key: Buffer) {
  if (row.size !== data.length || digest(data) !== row.ciphertextDigest)
    throw Error("Invalid ciphertext");
  const dek = unwrap(key, row);
  try {
    const bytes = open(dek, row.envelope.content, contentContext(row, row.envelope.dekId), data);
    if (digest(bytes) !== row.contentDigest) {
      bytes.fill(0);
      throw Error("Invalid content");
    }
    return bytes;
  } finally {
    dek.fill(0);
  }
}
export function rewrap(row: RecordData, oldKey: Buffer, next: WrappingKey) {
  const dek = unwrap(oldKey, row);
  try {
    const envelope = wrap(
      dek,
      next,
      row,
      row.envelope.dekId,
      row.ciphertextDigest,
      row.envelope.content,
    );
    const check = unwrap(next.key, { ...row, envelope, keyVersion: next.version });
    try {
      if (!dek.equals(check)) throw Error("Rewrap failed");
    } finally {
      check.fill(0);
    }
    return envelope;
  } finally {
    dek.fill(0);
  }
}
