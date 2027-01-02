import { randomBytes, randomUUID } from "node:crypto";
import { transaction } from "@ucap/core";
import type { Pool, PoolClient } from "pg";
import {
  decrypt,
  digest,
  type EvidenceActor,
  type EvidenceContext,
  type EvidenceScope,
  encrypt,
  MAX_BYTES,
  type RecordData,
  requireId,
  rewrap,
  validateContext,
} from "./envelope.js";
import { type CiphertextStorage, type KeyProvider, LocalStorage } from "./files.js";

export type { EvidenceActor, EvidenceContext, EvidenceScope } from "./envelope.js";
export { type CiphertextStorage, type KeyProvider, LocalStorage, MountedKeys } from "./files.js";

export interface PreparedEvidence {
  readonly evidenceId: string;
}
interface Options {
  directory: string;
  keys: KeyProvider;
  maxBytes?: number;
  storage?: CiphertextStorage;
}
interface Entry extends RecordData {
  revision: number;
  state: string;
}
const columns = `id AS "evidenceId", object_id AS "objectId", organization_id AS "organizationId",
 asset_id AS "assetId", assessment_id AS "assessmentId", snapshot_digest AS "snapshotDigest",
 purpose, size_bytes AS "size", content_digest AS "contentDigest", ciphertext_digest AS "ciphertextDigest",
 envelope, key_version AS "keyVersion", revision, state`;
const scopeQuery = "id=$1 AND organization_id=$2 AND asset_id=$3";
const scoped = (scope: EvidenceScope, id: string) => [id, scope.organizationId, scope.assetId];

async function audit(
  db: PoolClient | Pool,
  actor: EvidenceActor,
  event: string,
  scope?: EvidenceScope,
  id?: string,
  version?: number,
) {
  await db.query(
    `INSERT INTO evidence_audit(actor_id,correlation_id,organization_id,asset_id,evidence_id,event,key_version)
 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [actor.actorId, actor.correlationId, scope?.organizationId, scope?.assetId, id, event, version],
  );
}
export class EvidenceUnavailable extends Error {
  constructor() {
    super("Evidence unavailable");
  }
}
class IntegrityFailure extends Error {}

export class EvidenceStore {
  private readonly storage: CiphertextStorage;
  private readonly max: number;
  private readonly prepared = new WeakMap<
    PreparedEvidence,
    { context: EvidenceContext; row: RecordData }
  >();
  constructor(
    private readonly pool: Pool,
    private readonly options: Options,
  ) {
    this.storage = options.storage ?? new LocalStorage(options.directory);
    this.max = options.maxBytes ?? MAX_BYTES;
    if (!Number.isInteger(this.max) || this.max < 1 || this.max > MAX_BYTES)
      throw Error("Invalid evidence limit");
  }

  // Charge the invocation before using its nonce. Rollback of a later operation
  // never returns a nonce to the pool or decrements the active key's budget.
  private async reserve() {
    const nonce = randomBytes(12);
    const version = await transaction(this.pool, async (db) => {
      const {
        rows: [key],
      } = await db.query<{ version: number }>(`UPDATE evidence_key_versions SET uses=uses+1
 WHERE active AND uses<1048576 RETURNING version`);
      if (!key) throw Error("No active key capacity");
      await db.query("INSERT INTO evidence_wrap_nonces(version,nonce) VALUES ($1,$2)", [
        key.version,
        nonce,
      ]);
      return key.version;
    });
    return { version, nonce, key: await this.options.keys.get(version) };
  }
  private async verify(row: RecordData) {
    const key = await this.options.keys.get(row.keyVersion);
    try {
      if (row.size > this.max) throw new EvidenceUnavailable();
      const data = await this.storage.read(row.objectId, row.size);
      return decrypt(row, data, key);
    } catch (error) {
      if (error instanceof EvidenceUnavailable) throw error;
      throw new IntegrityFailure();
    } finally {
      key.fill(0);
    }
  }
  async prepare(context: EvidenceContext, bytes: Uint8Array): Promise<PreparedEvidence> {
    validateContext(context);
    if (bytes.length > this.max) throw Error("Evidence exceeds size limit");
    const c = { ...context };
    const payload = Buffer.from(bytes);
    const binding = {
      organizationId: c.organizationId,
      assetId: c.assetId,
      assessmentId: c.assessmentId,
      snapshotDigest: c.snapshotDigest,
      purpose: c.purpose,
      evidenceId: randomUUID(),
      objectId: randomUUID(),
      size: payload.length,
      contentDigest: digest(payload),
    };
    let encrypted: ReturnType<typeof encrypt>;
    try {
      const key = await this.reserve();
      try {
        encrypted = encrypt(binding, payload, key);
      } finally {
        key.key.fill(0);
      }
    } finally {
      payload.fill(0);
    }
    const { row, data } = encrypted;
    await this.pool.query(
      `INSERT INTO evidence_objects(id,object_id,organization_id,asset_id,assessment_id,
 snapshot_digest,purpose,size_bytes,content_digest,ciphertext_digest,key_version,envelope)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        row.evidenceId,
        row.objectId,
        row.organizationId,
        row.assetId,
        row.assessmentId,
        row.snapshotDigest,
        row.purpose,
        row.size,
        row.contentDigest,
        row.ciphertextDigest,
        row.keyVersion,
        row.envelope,
      ],
    );
    await this.storage.publish(row.objectId, data);
    const checked = await this.verify(row);
    checked.fill(0);
    const handle = Object.freeze({ evidenceId: row.evidenceId });
    this.prepared.set(handle, { context: c, row });
    return handle;
  }

  // The caller must fence the attempt and link findings in this same transaction.
  async commit(db: PoolClient, prepared: PreparedEvidence): Promise<string> {
    const record = this.prepared.get(prepared);
    if (!record) throw new EvidenceUnavailable();
    const { context, row } = record;
    const values = scoped(context, row.evidenceId);
    const {
      rows: [existing],
    } = await db.query<{ state: string }>(
      `SELECT state FROM evidence_objects WHERE ${scopeQuery} FOR UPDATE`,
      values,
    );
    if (existing?.state === "verified") return row.evidenceId;
    const active = await db.query(
      "SELECT version FROM evidence_key_versions WHERE active AND version=$1 FOR SHARE",
      [row.keyVersion],
    );
    if (active.rowCount !== 1) throw new EvidenceUnavailable();
    const result = await db.query(
      `UPDATE evidence_objects SET state='verified',verified_at=clock_timestamp(),revision=revision+1
 WHERE ${scopeQuery} AND state='pending' AND revision=1 AND key_version=$4 AND envelope=$5
 AND object_id=$6 AND ciphertext_digest=$7 AND assessment_id=$8 AND snapshot_digest=$9 AND purpose=$10 AND content_digest=$11 AND size_bytes=$12`,
      [
        ...values,
        row.keyVersion,
        row.envelope,
        row.objectId,
        row.ciphertextDigest,
        row.assessmentId,
        row.snapshotDigest,
        row.purpose,
        row.contentDigest,
        row.size,
      ],
    );
    if (result.rowCount !== 1) throw new EvidenceUnavailable();
    await audit(db, context, "committed", context, row.evidenceId, row.keyVersion);
    return row.evidenceId;
  }

  private async quarantine(actor: EvidenceActor, row: Entry) {
    await transaction(this.pool, async (db) => {
      await db.query("SELECT quarantine_evidence($1,$2,$3,$4)", [
        row.evidenceId,
        row.organizationId,
        row.assetId,
        row.revision,
      ]);
      await audit(
        db,
        actor,
        "integrity.failed",
        { ...row, ...actor },
        row.evidenceId,
        row.keyVersion,
      );
    });
  }

  // The API supplies an authorized, resource-scoped principal. Never accept a
  // storage path or use a globally resolved ID before checking both scope keys.
  async read(scope: EvidenceScope, id: string): Promise<Buffer> {
    requireId(id);
    const c = { ...scope };
    const values = scoped(c, id);
    const query = `SELECT ${columns} FROM evidence_objects WHERE ${scopeQuery} AND state='verified'`;
    const {
      rows: [row],
    } = await this.pool.query<Entry>(query, values);
    if (!row) {
      await audit(this.pool, c, "read.denied", c, id);
      throw new EvidenceUnavailable();
    }
    let bytes: Buffer;
    try {
      bytes = await this.verify(row);
    } catch (err) {
      if (err instanceof IntegrityFailure) await this.quarantine(c, row);
      else await audit(this.pool, c, "read.unavailable", c, id, row.keyVersion);
      throw new EvidenceUnavailable();
    }
    try {
      const result = await this.pool.query(
        `INSERT INTO evidence_audit(actor_id,correlation_id,organization_id,asset_id,evidence_id,event,key_version)
 SELECT $5,$6,organization_id,asset_id,id,'read',key_version FROM evidence_objects WHERE ${scopeQuery} AND state='verified' AND revision=$4`,
        [...values, row.revision, c.actorId, c.correlationId],
      );
      if (result.rowCount !== 1) throw new EvidenceUnavailable();
      return bytes;
    } catch (err) {
      bytes.fill(0);
      throw err;
    }
  }
  async *readStream(scope: EvidenceScope, id: string) {
    const bytes = await this.read(scope, id);
    // Each yielded chunk belongs to its consumer. Clear the verified source
    // buffer even when the consumer terminates early or throws.
    try {
      for (let i = 0; i < bytes.length; i += 65536) yield Buffer.from(bytes.subarray(i, i + 65536));
    } finally {
      bytes.fill(0);
    }
  }

  async activate(
    actor: EvidenceActor,
    version: number,
    authorize?: (db: PoolClient) => Promise<void>,
  ) {
    if (!Number.isSafeInteger(version) || version < 2) throw Error("Invalid key version");
    const key = await this.options.keys.get(version);
    try {
      const versions = await this.pool.query<{ version: number }>(
        "SELECT version FROM evidence_key_versions",
      );
      for (const old of versions.rows) {
        const other = await this.options.keys.get(old.version);
        try {
          if (other.equals(key)) throw Error("Reused key");
        } finally {
          other.fill(0);
        }
      }
    } finally {
      key.fill(0);
    }
    await transaction(this.pool, async (db) => {
      await authorize?.(db);
      const previous = await db.query(
        "UPDATE evidence_key_versions SET active=false WHERE active AND version<$1",
        [version],
      );
      if (previous.rowCount !== 1) throw Error("Invalid key transition");
      await db.query("INSERT INTO evidence_key_versions(version,active) VALUES ($1,true)", [
        version,
      ]);
      await audit(db, actor, "key.activated", undefined, undefined, version);
    });
  }

  // Each row has independent crash recovery. Concurrent work either wins
  // the revision check or is retried against the current key on the next pass.
  async rewrapBatch(
    actor: EvidenceActor,
    limit = 16,
    authorize?: (db: PoolClient) => Promise<void>,
  ) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error("Invalid rewrap limit");
    const { rows } = await this.pool.query<Entry>(
      `SELECT ${columns} FROM evidence_objects WHERE state='verified'
 AND key_version<>(SELECT version FROM evidence_key_versions WHERE active) ORDER BY id LIMIT $1`,
      [limit],
    );
    let changed = 0;
    for (const row of rows) {
      const key = await this.reserve();
      let envelope: RecordData["envelope"];
      try {
        const old = await this.options.keys.get(row.keyVersion);
        try {
          envelope = rewrap(row, old, key);
        } finally {
          old.fill(0);
        }
      } finally {
        key.key.fill(0);
      }
      const updated = await transaction(this.pool, async (db) => {
        await authorize?.(db);
        const active = await db.query(
          "SELECT version FROM evidence_key_versions WHERE active AND version=$1 FOR SHARE",
          [key.version],
        );
        if (active.rowCount !== 1) return false;
        const result = await db.query(
          `UPDATE evidence_objects SET envelope=$1,key_version=$2,revision=revision+1
 WHERE id=$3 AND state='verified' AND revision=$4 AND key_version=$5`,
          [envelope, key.version, row.evidenceId, row.revision, row.keyVersion],
        );
        if (result.rowCount !== 1) return false;
        await audit(db, actor, "rewrapped", { ...row, ...actor }, row.evidenceId, key.version);
        return true;
      });
      if (updated) changed++;
    }
    return changed;
  }

  async reconcile(actor: EvidenceActor) {
    const pending: string[] = [],
      quarantined: string[] = [],
      unreferenced: string[] = [];
    const { rows } = await this.pool.query<Entry>(
      `SELECT ${columns} FROM evidence_objects WHERE state<>'deleted' LIMIT 1001`,
    );
    if (rows.length > 1000) throw Error("Inventory exceeds fixture limit");
    const referenced = new Set(rows.map((row) => row.objectId));
    for (const row of rows) {
      if (row.state === "pending") pending.push(row.evidenceId);
      if (row.state === "quarantined") quarantined.push(row.evidenceId);
      if (row.state === "verified") {
        try {
          (await this.verify(row)).fill(0);
        } catch (err) {
          if (!(err instanceof IntegrityFailure)) throw new EvidenceUnavailable();
          await this.quarantine(actor, row);
          quarantined.push(row.evidenceId);
        }
      }
    }
    for await (const name of this.storage.inventory()) {
      if (unreferenced.length >= 1000) throw Error("Inventory exceeds fixture limit");
      if (!referenced.has(name)) unreferenced.push(name);
    }
    return { pending, quarantined, unreferenced };
  }

  async deleteExpired(scope: EvidenceScope, id: string) {
    const values = scoped(scope, id);
    const item = await transaction(this.pool, async (db) => {
      const {
        rows: [item],
      } = await db.query<{ object_id: string }>(
        `UPDATE evidence_objects SET state='deleting',revision=revision+1
 WHERE ${scopeQuery} AND state IN ('verified','quarantined','deleting') AND retain_until<=now() AND NOT held RETURNING object_id`,
        values,
      );
      if (!item) throw new EvidenceUnavailable();
      await audit(db, scope, "deletion.authorized", scope, id);
      return item;
    });
    await this.storage.remove(item.object_id);
    await transaction(this.pool, async (db) => {
      const result = await db.query(
        `UPDATE evidence_objects SET state='deleted',revision=revision+1
 WHERE ${scopeQuery} AND state='deleting'`,
        values,
      );
      if (result.rowCount) await audit(db, scope, "deleted", scope, id);
    });
  }
}
