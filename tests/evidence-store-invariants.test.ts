import { randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterEach, expect, it, vi } from "vitest";
import * as envelopeCrypto from "../packages/evidence/src/envelope.js";
import {
  EvidenceStore,
  EvidenceUnavailable,
  type PreparedEvidence,
} from "../packages/evidence/src/index.js";

const { digest, encrypt } = envelopeCrypto;
const transaction = vi.hoisted(() => vi.fn());
vi.mock("@ucap/core", () => ({ transaction }));
afterEach(() => vi.restoreAllMocks());

const context = {
  organizationId: randomUUID(),
  assetId: randomUUID(),
  assessmentId: randomUUID(),
  actorId: randomUUID(),
  correlationId: randomUUID(),
  snapshotDigest: "a".repeat(64),
  purpose: "synthetic",
};
const { organizationId, assetId, actorId, correlationId, assessmentId } = context;
const plain = Buffer.from("synthetic evidence payload");
const oldKey = Buffer.alloc(32, 1);
const nextKey = Buffer.alloc(32, 2);
const fixtureId = randomUUID();
const missingId = randomUUID();

async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}

async function rejected(pending: Promise<unknown>): Promise<unknown> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic denial");
  return result.reason;
}

async function unavailable(pending: Promise<unknown>) {
  expect(await rejected(pending)).toBeInstanceOf(EvidenceUnavailable);
}

function fixture(bytes = plain, state = "verified") {
  const binding = {
    organizationId,
    assetId,
    assessmentId,
    snapshotDigest: context.snapshotDigest,
    purpose: context.purpose,
    evidenceId: randomUUID(),
    objectId: randomUUID(),
    size: bytes.length,
    contentDigest: digest(bytes),
  };
  const { row, data } = encrypt(binding, bytes, {
    key: oldKey,
    version: 1,
    nonce: randomBytes(12),
  });
  return { row: { ...row, revision: 2, state }, data };
}

function database(maxBytes = 1024) {
  const query = vi.fn();
  const txQuery = vi.fn();
  const pool = { query } as unknown as Pool;
  const client = { query: txQuery } as unknown as PoolClient;
  const issued: Buffer[] = [];
  const get = vi.fn(async (version: number) => {
    if (version !== 1 && version !== 2) throw Error("Synthetic key absent");
    const bytes = Buffer.from(version === 1 ? oldKey : nextKey);
    issued.push(bytes);
    return bytes;
  });
  const objects = new Map<string, Buffer>();
  const storage = {
    publish: vi.fn(async (id: string, data: Buffer) => {
      objects.set(id, Buffer.from(data));
    }),
    read: vi.fn(async (id: string, _size: number) => {
      const data = objects.get(id);
      if (!data) throw Error("Synthetic object missing");
      return Buffer.from(data);
    }),
    remove: vi.fn(async (id: string) => {
      objects.delete(id);
    }),
    inventory: vi.fn(async function* () {
      yield* objects.keys();
    }),
  };
  transaction
    .mockReset()
    .mockImplementation(async (db: Pool, callback: (c: PoolClient) => Promise<unknown>) => {
      expect(db).toBe(pool);
      return callback(client);
    });
  const options = { directory: "/fixture-unused", keys: { get }, maxBytes, storage };
  const store = new EvidenceStore(pool, options);
  function reserve(version = 1) {
    txQuery.mockResolvedValueOnce({ rows: [{ version }] }).mockResolvedValueOnce({});
  }
  function keep(item: ReturnType<typeof fixture>) {
    objects.set(item.row.objectId, Buffer.from(item.data));
    return item.row;
  }
  function cleared() {
    expect(issued.length).toBeGreaterThan(0);
    expect(issued.every((buffer) => buffer.every((value) => value === 0))).toBe(true);
  }
  return { query, txQuery, pool, client, storage, objects, get, store, reserve, keep, cleared };
}

it("requires bounded evidence capacity and charges a nonce before using an owned key", async () => {
  expect(() => database()).not.toThrow();
  const db = database();
  const options = { directory: "/fixture", storage: db.storage, keys: { get: db.get } };
  for (const maxBytes of [0, 1.5, 16777217])
    expect(() => new EvidenceStore(db.pool, { ...options, maxBytes })).toThrow();
  expect(() => new EvidenceStore(db.pool, { ...options, maxBytes: 1 })).not.toThrow();
  expect(() => new EvidenceStore(db.pool, { ...options, maxBytes: 16777216 })).not.toThrow();
  expect(() => new EvidenceStore(db.pool, options)).not.toThrow();
  expect(await rejected(db.store.prepare(context, Buffer.alloc(1025)))).toMatchObject({
    message: "Evidence exceeds size limit",
  });
  expect(
    await rejected(db.store.prepare({ ...context, assetId: "foreign" }, plain)),
  ).toBeInstanceOf(Error);
  expect(db.query).not.toHaveBeenCalled();
  expect(db.txQuery).not.toHaveBeenCalled();
  db.txQuery.mockResolvedValueOnce({ rows: [] });
  expect(await rejected(db.store.prepare(context, plain))).toMatchObject({
    message: "No active key capacity",
  });
  expect(db.get).not.toHaveBeenCalled();
  expect(db.storage.publish).not.toHaveBeenCalled();
  db.reserve();
  db.query.mockResolvedValueOnce({});
  const supplied = Buffer.from(plain);
  const copySpy = vi.spyOn(Buffer, "from");
  const verified = vi.spyOn(envelopeCrypto, "decrypt");
  let handle: PreparedEvidence;
  try {
    handle = await successful(db.store.prepare(context, supplied));
    const index = copySpy.mock.calls.findIndex(([value]) => value === supplied);
    expect(index).toBeGreaterThanOrEqual(0);
    const copied = copySpy.mock.results[index]?.value;
    expect(Buffer.isBuffer(copied)).toBe(true);
    expect(copied.every((byte: number) => byte === 0)).toBe(true);
    expect(verified.mock.results[0]?.value.every((byte: number) => byte === 0)).toBe(true);
  } finally {
    verified.mockRestore();
    copySpy.mockRestore();
  }
  expect(supplied).toEqual(plain);
  expect(Object.isFrozen(handle)).toBe(true);
  expect(db.txQuery).toHaveBeenLastCalledWith(
    "INSERT INTO evidence_wrap_nonces(version,nonce) VALUES ($1,$2)",
    [1, expect.any(Buffer)],
  );
  const nonce = db.txQuery.mock.calls.at(-1)?.[1][1];
  expect(nonce).toHaveLength(12);
  const values = db.query.mock.calls[0][1];
  const [
    evidenceId,
    objectId,
    org,
    asset,
    assessment,
    snapshot,
    purpose,
    size,
    content,
    ciphertext,
    version,
    envelope,
  ] = values;
  expect([evidenceId, org, asset, assessment, snapshot, purpose, size, content, version]).toEqual([
    handle.evidenceId,
    organizationId,
    assetId,
    assessmentId,
    context.snapshotDigest,
    context.purpose,
    plain.length,
    digest(plain),
    1,
  ]);
  expect(db.storage.publish).toHaveBeenCalledWith(objectId, expect.any(Buffer));
  expect(db.storage.read).toHaveBeenCalledWith(objectId, size);
  const encrypted = db.objects.get(objectId);
  expect(encrypted).not.toEqual(plain);
  expect(encrypted && digest(encrypted)).toBe(ciphertext);
  expect(envelope.kekVersion).toBe(1);
  db.cleared();
  const boundary = database();
  boundary.reserve();
  boundary.query.mockResolvedValueOnce({});
  expect(await successful(boundary.store.prepare(context, Buffer.alloc(1024)))).toHaveProperty(
    "evidenceId",
  );
});

it("commits only the original prepared handle and exact active pending record", async () => {
  const db = database();
  db.reserve();
  db.query.mockResolvedValueOnce({});
  const handle = await successful(db.store.prepare(context, plain));
  db.txQuery.mockClear();
  const forged: PreparedEvidence = { evidenceId: handle.evidenceId };
  await unavailable(db.store.commit(db.client, forged));
  expect(db.txQuery).not.toHaveBeenCalled();
  for (const rowCount of [0, 2]) {
    db.txQuery
      .mockResolvedValueOnce({ rows: [{ state: "pending" }] })
      .mockResolvedValueOnce({ rowCount });
    await unavailable(db.store.commit(db.client, handle));
  }
  for (const rowCount of [0, 2]) {
    db.txQuery
      .mockResolvedValueOnce({ rows: [{ state: "pending" }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount });
    await unavailable(db.store.commit(db.client, handle));
  }
  db.txQuery.mockClear();
  db.txQuery
    .mockResolvedValueOnce({ rows: [{ state: "pending" }] })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({});
  expect(await successful(db.store.commit(db.client, handle))).toBe(handle.evidenceId);
  expect(db.txQuery).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining("id=$1 AND organization_id=$2 AND asset_id=$3 FOR UPDATE"),
    [handle.evidenceId, organizationId, assetId],
  );
  const values = db.query.mock.calls[0][1];
  expect(db.txQuery).toHaveBeenNthCalledWith(
    3,
    expect.stringContaining("state='pending' AND revision=1 AND key_version=$4 AND envelope=$5"),
    [
      handle.evidenceId,
      organizationId,
      assetId,
      1,
      values[11],
      values[1],
      values[9],
      assessmentId,
      context.snapshotDigest,
      context.purpose,
      values[8],
      plain.length,
    ],
  );
  expect(db.txQuery).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT INTO evidence_audit"),
    [actorId, correlationId, organizationId, assetId, handle.evidenceId, "committed", 1],
  );
  db.txQuery.mockClear().mockResolvedValueOnce({ rows: [{ state: "verified" }] });
  expect(await successful(db.store.commit(db.client, handle))).toBe(handle.evidenceId);
  expect(db.txQuery).toHaveBeenCalledTimes(1);
});

it("returns evidence only after exact scoped verified revision and audit admission", async () => {
  const db = database();
  const row = db.keep(fixture());
  expect(await rejected(db.store.read(context, "../foreign"))).toBeInstanceOf(Error);
  expect(db.query).not.toHaveBeenCalled();
  db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({});
  await unavailable(db.store.read(context, missingId));
  expect(db.query).toHaveBeenNthCalledWith(1, expect.stringContaining("state='verified'"), [
    missingId,
    organizationId,
    assetId,
  ]);
  expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining("INSERT INTO evidence_audit"), [
    actorId,
    correlationId,
    organizationId,
    assetId,
    missingId,
    "read.denied",
    undefined,
  ]);
  expect(db.get).not.toHaveBeenCalled();
  const verified = vi.spyOn(envelopeCrypto, "decrypt");
  for (const rowCount of [0, 2, 1]) {
    verified.mockClear();
    db.query.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rowCount });
    const pending = db.store.read(context, row.evidenceId);
    if (rowCount === 1) expect(await successful(pending)).toEqual(plain);
    else {
      await unavailable(pending);
      expect(verified.mock.results[0]?.value.every((byte: number) => byte === 0)).toBe(true);
    }
    expect(db.query).toHaveBeenLastCalledWith(
      expect.stringContaining("state='verified' AND revision=$4"),
      [row.evidenceId, organizationId, assetId, row.revision, actorId, correlationId],
    );
  }
  verified.mockRestore();
  expect(db.storage.read).toHaveBeenCalledWith(row.objectId, row.size);
  db.cleared();
});

it("distinguishes unavailable keys from corruption and quarantines exact revision", async () => {
  const db = database();
  const row = db.keep(fixture());
  db.get.mockRejectedValueOnce(Error("Synthetic unavailable key"));
  db.query.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({});
  await unavailable(db.store.read(context, row.evidenceId));
  expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining("INSERT INTO evidence_audit"), [
    actorId,
    correlationId,
    organizationId,
    assetId,
    row.evidenceId,
    "read.unavailable",
    1,
  ]);
  db.query.mockResolvedValueOnce({ rows: [{ ...row, size: 1025 }] }).mockResolvedValueOnce({});
  await unavailable(db.store.read(context, row.evidenceId));
  expect(db.storage.read).not.toHaveBeenCalled();
  expect(db.txQuery).not.toHaveBeenCalled();
  const corrupt = db.objects.get(row.objectId);
  if (!corrupt) throw Error("Synthetic fixture absent");
  corrupt.writeUInt8(corrupt.readUInt8(0) ^ 1, 0);
  db.query.mockResolvedValueOnce({ rows: [row] });
  db.txQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({});
  await unavailable(db.store.read(context, row.evidenceId));
  expect(db.txQuery).toHaveBeenNthCalledWith(1, "SELECT quarantine_evidence($1,$2,$3,$4)", [
    row.evidenceId,
    organizationId,
    assetId,
    row.revision,
  ]);
  expect(db.txQuery).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT INTO evidence_audit"),
    [actorId, correlationId, organizationId, assetId, row.evidenceId, "integrity.failed", 1],
  );
  db.cleared();
});

it("gives stream consumers owned chunks and clears plaintext on closure", async () => {
  const db = database();
  for (const early of [true, false]) {
    const owned = Buffer.alloc(65537, 7);
    const read = vi.spyOn(db.store, "read").mockResolvedValueOnce(owned);
    const stream = db.store.readStream(context, fixtureId);
    const first = await successful(stream.next());
    expect(first.done).toBe(false);
    expect(first.value?.length).toBe(65536);
    expect(first.value?.every((byte) => byte === 7)).toBe(true);
    if (early) await successful(stream.return(undefined));
    else {
      expect(await successful(stream.next())).toEqual({ done: false, value: Buffer.alloc(1, 7) });
      expect((await successful(stream.next())).done).toBe(true);
    }
    expect(first.value?.length).toBe(65536);
    expect(first.value?.every((byte) => byte === 7)).toBe(true);
    expect(owned.every((byte) => byte === 0)).toBe(true);
    expect(read).toHaveBeenCalledWith(context, fixtureId);
    read.mockRestore();
  }
  for (const length of [0, 65536]) {
    const read = vi.spyOn(db.store, "read").mockResolvedValueOnce(Buffer.alloc(length, 7));
    const stream = db.store.readStream(context, fixtureId);
    if (length) expect((await successful(stream.next())).value?.length).toBe(length);
    expect((await successful(stream.next())).done).toBe(true);
    read.mockRestore();
  }
});

it("rejects reused keys and calls authorization before valid activation", async () => {
  const db = database();
  for (const version of [0, 1, 1.5, 2.5, Number.MAX_SAFE_INTEGER + 1])
    expect(await rejected(db.store.activate(context, version))).toMatchObject({
      message: "Invalid key version",
    });
  expect(db.get).not.toHaveBeenCalled();
  db.query.mockResolvedValueOnce({ rows: [{ version: 2 }] });
  expect(await rejected(db.store.activate(context, 2))).toMatchObject({ message: "Reused key" });
  expect(db.txQuery).not.toHaveBeenCalled();
  db.cleared();
  db.query.mockResolvedValueOnce({ rows: [{ version: 1 }] });
  const denied = Error("Synthetic approval denial");
  const authorize = vi.fn().mockRejectedValueOnce(denied).mockResolvedValue(undefined);
  expect(await rejected(db.store.activate(context, 2, authorize))).toBe(denied);
  expect(authorize).toHaveBeenCalledWith(db.client);
  expect(db.txQuery).not.toHaveBeenCalled();
  for (const rowCount of [0, 2]) {
    db.query.mockResolvedValueOnce({ rows: [{ version: 1 }] });
    db.txQuery.mockResolvedValueOnce({ rowCount });
    expect(await rejected(db.store.activate(context, 2))).toMatchObject({
      message: "Invalid key transition",
    });
  }
  db.txQuery.mockClear();
  db.query.mockResolvedValueOnce({ rows: [{ version: 1 }] });
  db.txQuery
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({});
  expect(await successful(db.store.activate(context, 2, authorize))).toBeUndefined();
  expect(db.txQuery).toHaveBeenNthCalledWith(
    1,
    "UPDATE evidence_key_versions SET active=false WHERE active AND version<$1",
    [2],
  );
  expect(db.txQuery).toHaveBeenNthCalledWith(
    2,
    "INSERT INTO evidence_key_versions(version,active) VALUES ($1,true)",
    [2],
  );
  expect(db.txQuery).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT INTO evidence_audit"),
    [actorId, correlationId, undefined, undefined, undefined, "key.activated", 2],
  );
  db.cleared();
});

it("rewraps only current active revision without content change or lost-race credit", async () => {
  const db = database();
  for (const limit of [0, 1.5, 101])
    expect(await rejected(db.store.rewrapBatch(context, limit))).toMatchObject({
      message: "Invalid rewrap limit",
    });
  expect(db.query).not.toHaveBeenCalled();
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await successful(db.store.rewrapBatch(context))).toBe(0);
  expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining("ORDER BY id LIMIT $1"), [16]);
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await successful(db.store.rewrapBatch(context, 100))).toBe(0);
  expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining("ORDER BY id LIMIT $1"), [100]);
  const item = fixture();
  for (const mode of [
    "inactive",
    "ambiguous-active",
    "lost-revision",
    "ambiguous-revision",
    "changed",
  ]) {
    db.txQuery.mockClear();
    db.query.mockResolvedValueOnce({ rows: [item.row] });
    db.reserve(2);
    const active = mode !== "inactive" && mode !== "ambiguous-active";
    db.txQuery.mockResolvedValueOnce({ rowCount: active ? 1 : mode === "inactive" ? 0 : 2 });
    if (active)
      db.txQuery.mockResolvedValueOnce({
        rowCount: mode === "changed" ? 1 : mode === "ambiguous-revision" ? 2 : 0,
      });
    if (mode === "changed") db.txQuery.mockResolvedValueOnce({});
    const authorize = vi.fn().mockResolvedValue(undefined);
    expect(await successful(db.store.rewrapBatch(context, 1, authorize))).toBe(
      mode === "changed" ? 1 : 0,
    );
    expect(authorize).toHaveBeenCalledWith(db.client);
    expect(db.query).toHaveBeenLastCalledWith(expect.stringContaining("ORDER BY id LIMIT $1"), [1]);
    expect(db.txQuery).toHaveBeenNthCalledWith(
      3,
      "SELECT version FROM evidence_key_versions WHERE active AND version=$1 FOR SHARE",
      [2],
    );
    if (!active) {
      expect(db.txQuery).toHaveBeenCalledTimes(3);
      continue;
    }
    const [sql, values] = db.txQuery.mock.calls[3];
    expect(sql).toContain("id=$3 AND state='verified' AND revision=$4 AND key_version=$5");
    expect(values.slice(1)).toEqual([2, item.row.evidenceId, item.row.revision, 1]);
    const clear = envelopeCrypto.decrypt(
      { ...item.row, keyVersion: 2, envelope: values[0] },
      item.data,
      nextKey,
    );
    expect(clear).toEqual(plain);
    clear.fill(0);
    if (mode === "changed")
      expect(db.txQuery).toHaveBeenLastCalledWith(
        expect.stringContaining("INSERT INTO evidence_audit"),
        [actorId, correlationId, organizationId, assetId, item.row.evidenceId, "rewrapped", 2],
      );
    else expect(db.txQuery).toHaveBeenCalledTimes(4);
  }
  db.cleared();
});

it("reconciles pending quarantined verified and orphaned inventory within bounds", async () => {
  const db = database();
  const pending = db.keep(fixture(plain, "pending"));
  const quarantined = db.keep(fixture(plain, "quarantined"));
  const verified = db.keep(fixture());
  const corrupt = db.keep(fixture());
  db.objects.set(corrupt.objectId, Buffer.alloc(corrupt.size));
  const orphan = randomUUID();
  db.objects.set(orphan, Buffer.alloc(1));
  db.query.mockResolvedValueOnce({ rows: [pending, quarantined, verified, corrupt] });
  db.txQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({});
  const verifiedBytes = vi.spyOn(envelopeCrypto, "decrypt");
  expect(await successful(db.store.reconcile(context))).toEqual({
    pending: [pending.evidenceId],
    quarantined: [quarantined.evidenceId, corrupt.evidenceId],
    unreferenced: [orphan],
  });
  expect(verifiedBytes.mock.results[0]?.value.every((byte: number) => byte === 0)).toBe(true);
  verifiedBytes.mockRestore();
  expect(db.storage.read).toHaveBeenCalledTimes(2);
  expect(db.txQuery).toHaveBeenNthCalledWith(1, "SELECT quarantine_evidence($1,$2,$3,$4)", [
    corrupt.evidenceId,
    organizationId,
    assetId,
    corrupt.revision,
  ]);
  db.cleared();
  db.query.mockResolvedValueOnce({ rows: Array.from({ length: 1000 }, () => pending) });
  expect((await successful(db.store.reconcile(context))).pending).toHaveLength(1000);
  db.query.mockResolvedValueOnce({ rows: Array.from({ length: 1001 }, () => pending) });
  expect(await rejected(db.store.reconcile(context))).toMatchObject({
    message: "Inventory exceeds fixture limit",
  });
  db.objects.clear();
  for (let i = 0; i < 1001; i++) db.objects.set(`orphan-${i}`, Buffer.alloc(0));
  db.query.mockResolvedValueOnce({ rows: [] });
  expect(await rejected(db.store.reconcile(context))).toMatchObject({
    message: "Inventory exceeds fixture limit",
  });
  db.objects.delete("orphan-1000");
  db.query.mockResolvedValueOnce({ rows: [] });
  const bounded = await successful(db.store.reconcile(context));
  expect(bounded.unreferenced).toHaveLength(1000);
  db.get.mockRejectedValueOnce(Error("Synthetic key unavailable"));
  db.query.mockResolvedValueOnce({ rows: [verified] });
  await unavailable(db.store.reconcile(context));
});

it("authorizes scoped expiry before unlink and only audits completed deletion", async () => {
  const db = database();
  const row = db.keep(fixture());
  db.txQuery.mockResolvedValueOnce({ rows: [] });
  await unavailable(db.store.deleteExpired(context, row.evidenceId));
  expect(db.storage.remove).not.toHaveBeenCalled();
  expect(db.objects.has(row.objectId)).toBe(true);
  const interrupted = Error("Synthetic unlink interrupted");
  db.storage.remove.mockRejectedValueOnce(interrupted);
  db.txQuery
    .mockResolvedValueOnce({ rows: [{ object_id: row.objectId }] })
    .mockResolvedValueOnce({});
  expect(await rejected(db.store.deleteExpired(context, row.evidenceId))).toBe(interrupted);
  expect(db.objects.has(row.objectId)).toBe(true);
  db.txQuery.mockClear();
  db.txQuery
    .mockResolvedValueOnce({ rows: [{ object_id: row.objectId }] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({});
  expect(await successful(db.store.deleteExpired(context, row.evidenceId))).toBeUndefined();
  expect(db.storage.remove).toHaveBeenLastCalledWith(row.objectId);
  expect(db.objects.has(row.objectId)).toBe(false);
  expect(db.txQuery).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining("retain_until<=now() AND NOT held RETURNING object_id"),
    [row.evidenceId, organizationId, assetId],
  );
  expect(db.txQuery).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining("INSERT INTO evidence_audit"),
    [
      actorId,
      correlationId,
      organizationId,
      assetId,
      row.evidenceId,
      "deletion.authorized",
      undefined,
    ],
  );
  expect(db.txQuery).toHaveBeenNthCalledWith(3, expect.stringContaining("state='deleting'"), [
    row.evidenceId,
    organizationId,
    assetId,
  ]);
  expect(db.txQuery).toHaveBeenLastCalledWith(
    expect.stringContaining("INSERT INTO evidence_audit"),
    [actorId, correlationId, organizationId, assetId, row.evidenceId, "deleted", undefined],
  );
  db.txQuery.mockClear();
  db.txQuery
    .mockResolvedValueOnce({ rows: [{ object_id: row.objectId }] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rowCount: 0 });
  expect(await successful(db.store.deleteExpired(context, row.evidenceId))).toBeUndefined();
  expect(db.txQuery).toHaveBeenCalledTimes(3);
});
