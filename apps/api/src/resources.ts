import { createHash, randomUUID } from "node:crypto";
import {
  cancel,
  type createPool,
  enqueue,
  evaluate,
  profile,
  rules,
  snapshot,
  transaction,
  validateResult,
} from "@ucap/core";
import { EvidenceStore, MountedKeys } from "@ucap/evidence";
import type { Authenticator, Principal } from "@ucap/identity";
export class Problem extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(code);
  }
}
type Database = ReturnType<typeof createPool>;
type Asset = { assetId: string; fixture: string; name: string; snapshotDigest: string };
type Operation = {
  assessmentId: string;
  assetId: string;
  status: string;
  version: number;
  errorCode: string | null;
  evidenceId: string | null;
  stale: boolean;
};
const missing = () => new Problem(404, "NOT_FOUND");
export class Resources {
  private readonly evidence: EvidenceStore;
  constructor(
    private readonly pool: Database,
    private readonly identity: Authenticator,
  ) {
    this.evidence = new EvidenceStore(pool, {
      directory: "/evidence",
      keys: new MountedKeys("/run/keys"),
    });
  }
  private async asset(actor: Principal, id: string) {
    const {
      rows: [asset],
    } = await this.pool.query<Asset>(
      `SELECT id AS "assetId",fixture,name,snapshot_digest AS "snapshotDigest"
 FROM assets WHERE organization_id=$1 AND id=$2`,
      [actor.organizationId, id],
    );
    if (!asset) throw missing();
    return asset;
  }
  async handle(
    operation: string,
    actor: Principal,
    params: Record<string, string>,
    input: unknown,
    correlationId: string,
  ) {
    const { organizationId, userId } = actor;
    if (operation === "asset" && params.assetId) {
      await this.identity.require(actor, "asset.read", params.assetId);
      return this.asset(actor, params.assetId);
    }
    if (operation === "register" || operation === "start") {
      const key = params["Idempotency-Key"];
      if (!key) throw new Problem(400, "KEY_REQUIRED");
      const assetId = params.assetId;
      const registration = operation === "register";
      await this.identity.require(
        actor,
        registration ? "asset.register" : "assessment.start",
        assetId,
      );
      const { fixture, name } = registration
        ? (input as { fixture: string; name: string })
        : await this.asset(actor, assetId ?? "");
      const digest = snapshot(fixture);
      if (!digest) throw new Problem(422, "UNAPPROVED_SNAPSHOT");
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([operation, assetId, fixture, name, digest]))
        .digest("hex");
      return transaction(this.pool, async (client) => {
        const id = randomUUID();
        const inserted = await client.query(
          "INSERT INTO request_keys VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
          [userId, key, fingerprint, id],
        );
        if (!inserted.rowCount) {
          const previous = await client.query<{ resource_id: string }>(
            "SELECT resource_id FROM request_keys WHERE actor=$1 AND key=$2 AND digest=$3",
            [userId, key, fingerprint],
          );
          if (!previous.rows[0]) throw new Problem(409, "IDEMPOTENCY_CONFLICT");
          return { id: previous.rows[0].resource_id };
        }
        if (registration) {
          await client.query(
            "INSERT INTO assets(id,organization_id,name,fixture,snapshot_digest,authorized_by) VALUES($1,$2,$3,$4,$5,$6)",
            [id, organizationId, name, fixture, digest, userId],
          );
        } else {
          const added = await client.query(
            `INSERT INTO assessments(id,organization_id,asset_id,snapshot_digest,requested_by,profile,correlation_id)
 SELECT $1,$2,id,snapshot_digest,$4,$5,$6 FROM assets WHERE id=$3 AND organization_id=$2 AND snapshot_digest=$7`,
            [id, organizationId, assetId, userId, profile, correlationId, digest],
          );
          if (!added.rowCount) throw new Problem(409, "SNAPSHOT_CHANGED");
          try {
            await enqueue(client, id, organizationId);
          } catch (err) {
            if (err instanceof Error && err.message === "QUEUE_FULL")
              throw new Problem(429, "QUEUE_FULL");
            throw err;
          }
        }
        return { id };
      });
    }
    if (!["cancel", "assessment", "evidence"].includes(operation)) throw missing();
    const byEvidence = operation === "evidence";
    const {
      rows: [job],
    } = await this.pool.query<Operation>(
      `SELECT a.id AS "assessmentId",a.asset_id AS "assetId",j.status,j.version,j.error_code AS "errorCode",r.evidence_id AS "evidenceId",
 r.collected_at<now()-interval '1 day' AS stale FROM assessments a
 JOIN jobs j ON j.id=a.id LEFT JOIN reports r ON r.assessment_id=a.id
 WHERE a.organization_id=$1 AND ${byEvidence ? "r.evidence_id" : "a.id"}=$2`,
      [organizationId, byEvidence ? params.evidenceId : params.assessmentId],
    );
    if (!job) throw missing();
    const { assessmentId, assetId, evidenceId, stale, ...state } = job;
    if (operation === "cancel") {
      await this.identity.require(actor, "assessment.cancel", assetId);
      const changed = await transaction(this.pool, (c) =>
        cancel(c, assessmentId, (input as { expectedVersion: number }).expectedVersion),
      );
      if (!changed) throw new Problem(409, "VERSION_OR_STATE_CONFLICT");
      return { status: "ok" };
    }
    await this.identity.require(actor, "assessment.read", assetId);
    const summary = { assessmentId, assetId, ...state };
    if (job.status !== "completed") {
      if (byEvidence) throw missing();
      return { ...summary, report: null };
    }
    await this.identity.require(actor, "evidence.read", assetId);
    if (!evidenceId) throw new Problem(409, "EVIDENCE_UNAVAILABLE");
    try {
      const bytes = await this.evidence.read(
        { organizationId, assetId, actorId: userId, correlationId },
        evidenceId,
      );
      const { manifest, result } = JSON.parse(bytes.toString("utf8"));
      validateResult(result);
      if (
        manifest.assessmentId !== assessmentId ||
        manifest.assetId !== assetId ||
        manifest.profile !== profile
      )
        throw Error("WRONG_CONTEXT");
      if (byEvidence) return { evidenceId, manifest, result };
      const policy = await rules(this.pool);
      return { ...summary, report: { evidenceId, manifest, ...evaluate(policy, result, stale) } };
    } catch {
      throw new Problem(409, "EVIDENCE_UNAVAILABLE");
    }
  }
}
