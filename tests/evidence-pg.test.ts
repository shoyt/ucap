import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { transaction } from "@ucap/core";
import { EvidenceStore, EvidenceUnavailable, LocalStorage, MountedKeys } from "@ucap/evidence";
import { Pool } from "pg";
import { expect, it } from "vitest";

// Only the disposable, isolated Linux runner in ADR-002 creates this database.
// Connections are loopback-only in its private Docker network namespace.
it.runIf(process.env.UCAP_EVIDENCE_TEST === "disposable")(
  "publishes, recovers and rewraps evidence on real PostgreSQL",
  async () => {
    const dbConfig = {
      host: "127.0.0.1",
      user: "postgres",
      database: "ucap_evidence_test",
      password: process.env.POSTGRES_PASSWORD,
    };
    const admin = new Pool(dbConfig);
    const worker = new Pool({ ...dbConfig, options: "-c role=ucap_worker" });
    const api = new Pool({ ...dbConfig, options: "-c role=ucap_api" });
    const directory = await mkdtemp("/tmp/evidence-");
    const keydir = await mkdtemp("/tmp/keys-");
    try {
      await admin.query(
        "CREATE ROLE ucap_worker; CREATE ROLE ucap_api; CREATE ROLE ucap_bootstrap;",
      );
      for (const name of ["001-core", "003-evidence"])
        await admin.query(await readFile(`db/${name}.sql`, "utf8"));
      const {
        rows: [org],
      } = await admin.query("INSERT INTO organizations(name) VALUES ('synthetic') RETURNING id");
      const key = (version: number) => join(keydir, `local.${version}.key`);
      for (const n of [1, 2]) await writeFile(key(n), randomBytes(32), { mode: 0o400 });
      const options = { directory, keys: new MountedKeys(keydir), maxBytes: 1024 };
      const writer = new EvidenceStore(worker, options);
      const reader = new EvidenceStore(api, options);
      const scope = {
        organizationId: org.id,
        assetId: randomUUID(),
        actorId: randomUUID(),
        correlationId: randomUUID(),
      };
      const context = () => ({
        ...scope,
        assessmentId: randomUUID(),
        snapshotDigest: "f".repeat(64),
        purpose: "test",
      });
      const bytes = Buffer.from("synthetic observation");
      const publish = async () => {
        const prepared = await writer.prepare(context(), bytes);
        return transaction(worker, (client) => writer.commit(client, prepared));
      };
      const path = async (id: string) =>
        join(
          directory,
          (await admin.query("SELECT object_id FROM evidence_objects WHERE id=$1", [id])).rows[0]
            .object_id,
        );

      await expect(writer.prepare(context(), Buffer.alloc(1025))).rejects.toThrow();
      // Exit a separate writer process after durable file publication and
      // inside SQL finalization. No catch/finally runs to repair the result.
      const interrupted = context();
      const child = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
        import {EvidenceStore,MountedKeys} from "@ucap/evidence"
        import {Pool} from "pg"
        const pool=new Pool({host:"127.0.0.1",user:"postgres",password:process.env.POSTGRES_PASSWORD,
            database:"ucap_evidence_test",options:"-c role=ucap_worker"})
        const store=new EvidenceStore(pool,{keys:new MountedKeys(process.env.TEST_KEYS),directory:process.env.TEST_VOLUME})
        const record=await store.prepare(JSON.parse(process.env.TEST_CONTEXT),Buffer.from("interrupted fixture"))
        const db=await pool.connect()
        await db.query("BEGIN")
        await store.commit(db,record)
        process.exit(74)
      `,
        ],
        {
          env: {
            ...process.env,
            TEST_KEYS: keydir,
            TEST_VOLUME: directory,
            TEST_CONTEXT: JSON.stringify(interrupted),
          },
          timeout: 5000,
        },
      );
      expect(child.status).toBe(74);
      const {
        rows: [abandoned],
      } = await admin.query("SELECT id, state FROM evidence_objects WHERE assessment_id=$1", [
        interrupted.assessmentId,
      ]);
      expect(abandoned.state).toBe("pending");
      expect((await readFile(await path(abandoned.id))).length).toBeGreaterThan(0);
      await expect(reader.read(scope, abandoned.id)).rejects.toThrow(EvidenceUnavailable);
      const replacement = await writer.prepare(interrupted, bytes);
      await transaction(worker, (c) => writer.commit(c, replacement));
      expect(await reader.read(scope, replacement.evidenceId)).toEqual(bytes);
      const first = await writer.prepare(context(), bytes);
      await expect(reader.read(scope, first.evidenceId)).rejects.toThrow(EvidenceUnavailable);
      await expect(
        transaction(worker, async (client) => {
          await writer.commit(client, first);
          throw Error("simulated rollback");
        }),
      ).rejects.toThrow("simulated rollback");
      expect((await writer.reconcile(scope)).pending).toContain(first.evidenceId);
      await expect(reader.read(scope, first.evidenceId)).rejects.toThrow(EvidenceUnavailable);
      const id = await transaction(worker, (client) => writer.commit(client, first));
      expect(await transaction(worker, (client) => writer.commit(client, first))).toBe(id);
      expect(await reader.read(scope, id)).toEqual(bytes);
      await expect(reader.read({ ...scope, organizationId: randomUUID() }, id)).rejects.toThrow(
        EvidenceUnavailable,
      );
      await expect(reader.read({ ...scope, assetId: randomUUID() }, id)).rejects.toThrow(
        EvidenceUnavailable,
      );
      await expect(api.query("UPDATE evidence_objects SET state='verified'")).rejects.toThrow();
      const original = await readFile(await path(id));
      expect(original).not.toEqual(bytes);

      const id2 = await publish();
      const stale = await writer.prepare(context(), bytes);
      await writer.activate(scope, 2);
      await expect(transaction(worker, (c) => writer.commit(c, stale))).rejects.toThrow();
      expect(await writer.rewrapBatch(scope, 1)).toBe(1);
      const restored = new EvidenceStore(worker, options);
      const [id3, changed] = await Promise.all([publish(), restored.rewrapBatch(scope)]);
      expect(changed).toBe(2);
      expect(await restored.rewrapBatch(scope)).toBe(0);
      expect(await readFile(await path(id))).toEqual(original);
      await rename(key(2), `${key(2)}.offline`);
      await expect(reader.read(scope, id)).rejects.toThrow(EvidenceUnavailable);
      await rename(`${key(2)}.offline`, key(2));
      for (const item of [id, id2, id3]) expect(await reader.read(scope, item)).toEqual(bytes);
      expect(
        (await admin.query("SELECT id FROM evidence_audit WHERE event='rewrapped'")).rowCount,
      ).toBe(3);

      await writeFile(await path(id), randomBytes(bytes.length));
      await expect(reader.read(scope, id)).rejects.toThrow(EvidenceUnavailable);
      await admin.query("UPDATE evidence_objects SET purpose='other' WHERE id=$1", [id2]);
      await expect(reader.read(scope, id2)).rejects.toThrow(EvidenceUnavailable);
      await unlink(await path(id3));
      const truncated = await publish();
      await writeFile(await path(truncated), Buffer.from("short"));
      await expect(reader.read(scope, truncated)).rejects.toThrow(EvidenceUnavailable);
      const orphan = randomUUID();
      await writeFile(join(directory, orphan), original, { mode: 0o600 });
      const inventory = await restored.reconcile(scope);
      expect(inventory.pending).toContain(stale.evidenceId);
      expect(inventory.unreferenced).toContain(orphan);
      expect(inventory.quarantined.sort()).toEqual([id, id2, id3, truncated].sort());
      const link = randomUUID();
      await symlink(await path(id), join(directory, link));
      await expect(new LocalStorage(directory).read(link, original.length)).rejects.toThrow();
      expect(await readdir(directory)).toContain(orphan);

      const expired = await publish();
      await admin.query("UPDATE evidence_objects SET retain_until=now(), held=true WHERE id=$1", [
        expired,
      ]);
      await expect(restored.deleteExpired(scope, expired)).rejects.toThrow(EvidenceUnavailable);
      await admin.query("UPDATE evidence_objects SET held=false WHERE id=$1", [expired]);
      await restored.deleteExpired(scope, expired);
      await expect(reader.read(scope, expired)).rejects.toThrow(EvidenceUnavailable);
      await expect(readFile(await path(expired))).rejects.toThrow();
    } finally {
      await Promise.all([admin.end(), worker.end(), api.end()]);
      await rm(directory, { recursive: true, force: true });
      await rm(keydir, { recursive: true, force: true });
    }
  },
  30000,
);
