import { createHash, randomUUID } from "node:crypto";
import {
  type CiEvent,
  cancel,
  ciFingerprint,
  type createPool,
  enqueue,
  evaluateSnapshot,
  freshCiEvent,
  profileFor,
  rules,
  snapshot,
  sourceFor,
  transaction,
  validateResult,
  validSourceBinding,
  verifyCiEvent,
} from "@ucap/core";
import { EvidenceStore, MountedKeys } from "@ucap/evidence";
import type { Authenticator, Principal } from "@ucap/identity";
import { Problem } from "./problem.js";

type Database = ReturnType<typeof createPool>;
type Asset = { assetId: string; fixture: string; name: string; snapshotDigest: string };
type Operation = {
  requestedBy: string;
  assessmentId: string;
  assetId: string;
  status: string;
  version: number;
  errorCode: string | null;
  evidenceId: string | null;
  stale: boolean;
  fixture: string;
  snapshotDigest: string;
};
const missing = () => new Problem(404, "NOT_FOUND");
function parseEvidence(bytes: Buffer) {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } finally {
    bytes.fill(0);
  }
}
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
  private async approval(organizationId: string, assessmentId: string) {
    const {
      rows: [approval],
    } = await this.pool.query(
      `SELECT assessment_id AS "assessmentId", evidence_id AS "evidenceId", reviewer_id AS "reviewerId",
      job_version AS "jobVersion",ticket,approved_at AS "approvedAt"
      FROM assessment_approvals WHERE organization_id=$1 AND assessment_id=$2`,
      [organizationId, assessmentId],
    );
    if (!approval) throw missing();
    return { ...approval, approvedAt: approval.approvedAt.toISOString() };
  }
  private async govern(
    operation: string,
    actor: Principal,
    params: Record<string, string>,
    input: unknown,
    correlationId: string,
  ) {
    const args = [actor.sessionId, params.assessmentId, params.controlId];
    try {
      const { rows } =
        operation === "getGovernance"
          ? await this.pool.query("SELECT finding_governance($1,$2,$3) AS value", args)
          : await this.pool.query("SELECT govern_finding($1,$2,$3,$4,$5,$6) AS value", [
              ...args,
              params["Idempotency-Key"],
              correlationId,
              input,
            ]);
      return rows[0].value;
    } catch (err) {
      if (err instanceof Error && "code" in err) {
        if (err.code === "42501") throw new Problem(403, "FORBIDDEN");
        if (err.code === "P0002") throw missing();
        if (
          err.code === "P0001" &&
          ["VERSION_OR_STATE_CONFLICT", "IDEMPOTENCY_CONFLICT"].includes(err.message)
        )
          throw new Problem(409, err.message);
      }
      throw err;
    }
  }
  async handle(
    operation: string,
    actor: Principal,
    params: Record<string, string>,
    input: unknown,
    correlationId: string,
  ) {
    const { organizationId, userId } = actor;
    if (operation === "assetRegistry") {
      const { rows } = await this.pool.query(
        `WITH rights AS (
          SELECT DISTINCT g.asset_id,p.permission
          FROM sessions s JOIN users u ON (u.organization_id,u.id)=(s.organization_id,s.user_id)
          JOIN effective_grants g ON (g.organization_id,g.user_id)=(s.organization_id,s.user_id)
          JOIN role_permissions p ON p.role_id=g.role_id
          WHERE s.organization_id=$1 AND s.user_id=$2 AND s.id=$3 AND NOT u.disabled
            AND s.credential_generation=u.credential_generation AND s.revoked_at IS NULL AND s.expires_at>now()
            AND s.directory_version IS NOT DISTINCT FROM u.directory_version
            AND (u.directory_role IS NULL OR u.directory_role=g.role_id)
        ), visible AS (
          SELECT a.id,a.name,a.fixture,a.snapshot_digest,a.authorized_at,
            bool_or(permission='assessment.start') AS can_start,
            bool_or(permission='assessment.read') AS can_read,
            bool_or(permission='evidence.read') AS can_evidence
          FROM assets a JOIN rights r ON r.asset_id IS NULL OR r.asset_id=a.id
          WHERE a.organization_id=$1
          GROUP BY a.id HAVING bool_or(permission='asset.read')
          ORDER BY a.authorized_at DESC,a.id DESC LIMIT 101
        )
        SELECT v.id AS "assetId",v.name,v.fixture,v.snapshot_digest AS "snapshotDigest",
          v.can_start AS "canStart",v.can_read AS "canRead", v.can_read AND v.can_evidence AS "canInspect",
          ARRAY(SELECT jsonb_build_object('assessmentId',a.id,'requestedAt',a.requested_at,'status',j.status)
            FROM assessments a JOIN jobs j ON j.id=a.id AND j.organization_id=a.organization_id
            WHERE v.can_read AND a.asset_id=v.id AND a.organization_id=$1
            ORDER BY a.requested_at DESC,a.id DESC LIMIT 10) AS history
        FROM visible v ORDER BY v.authorized_at DESC,v.id DESC`,
        [organizationId, userId, actor.sessionId],
      );
      return { assets: rows.slice(0, 100), truncated: rows.length > 100 };
    }
    if (operation === "reviewQueue") {
      // Only return discovery metadata. Reports still require verified evidence reads.
      const { rows } = await this.pool.query(
        `SELECT a.id AS "assessmentId", CASE WHEN rights.show_name THEN s.name ELSE 'Restricted asset' END AS "assetName", r.collected_at AS "collectedAt",
          rights.can_approve AS "canApprove",rights.can_govern AS "canGovern",
          a.requested_by=$2 AS "requestedByMe", v.assessment_id IS NOT NULL AS approved
        FROM assessments a JOIN jobs j ON j.id=a.id
        JOIN assets s ON s.organization_id=a.organization_id AND s.id=a.asset_id
        JOIN reports r ON r.assessment_id=a.id
        LEFT JOIN assessment_approvals v ON v.assessment_id=a.id
        JOIN users u ON u.id=$2 AND u.organization_id=a.organization_id
        JOIN sessions sess ON (sess.organization_id,sess.user_id)=(u.organization_id,u.id)
        CROSS JOIN LATERAL (
          SELECT bool_or(p.permission='asset.read') AS show_name,
            bool_or(p.permission='assessment.approve') AS can_approve,
            bool_or(p.permission IN ('risk.accept','remediation.manage','remediation.review')) AS can_govern,
            bool_or(p.permission='assessment.read') AND bool_or(p.permission='evidence.read') AS can_read
          FROM effective_grants g JOIN role_permissions p ON p.role_id=g.role_id
          WHERE g.organization_id=a.organization_id AND g.user_id=u.id
            AND (u.directory_role IS NULL OR u.directory_role=g.role_id)
            AND (g.asset_id IS NULL OR g.asset_id=a.asset_id)
        ) rights
        WHERE a.organization_id=$1 AND j.status='completed' AND u.provider='local'
          AND NOT u.disabled AND sess.id=$3 AND sess.revoked_at IS NULL AND sess.expires_at>now()
          AND sess.credential_generation=u.credential_generation
          AND sess.directory_version IS NOT DISTINCT FROM u.directory_version
          AND rights.can_read AND (rights.can_approve OR rights.can_govern)
        ORDER BY r.collected_at DESC,a.id DESC LIMIT 50`,
        [organizationId, userId, actor.sessionId],
      );
      return rows.map((row) => ({ ...row, collectedAt: row.collectedAt.toISOString() }));
    }
    if (operation === "asset" && params.assetId) {
      await this.identity.require(actor, "asset.read", params.assetId);
      return this.asset(actor, params.assetId);
    }
    if (operation === "submitCiEvent" || operation === "getCiEvent") {
      const assetId = params.assetId ?? "";
      await this.identity.require(actor, "asset.read", assetId);
      await this.identity.require(actor, "assessment.start", assetId);
      if (operation === "getCiEvent") {
        const { rows } = await this.pool.query(
          'SELECT e.assessment_id AS id,e.event_id AS "eventId",j.status,e.binding_version AS version,e.issued_at::double precision AS "issuedAt",e.repository_id AS "repositoryId",e.commit_id AS commit,e.snapshot_digest AS "snapshotDigest",e.signature FROM ci_events e JOIN jobs j ON (j.organization_id,j.id)=(e.organization_id,e.assessment_id) WHERE e.organization_id=$1 AND e.asset_id=$2 AND e.actor_id=$3 AND e.event_id=$4',
          [organizationId, assetId, userId, params.eventId],
        );
        if (!rows[0]) throw missing();
        return rows[0];
      }
      const asset = await this.asset(actor, assetId);
      const source = sourceFor(asset.fixture);
      const event = input as CiEvent;
      if (params["Idempotency-Key"] !== event.eventId) throw new Problem(400, "EVENT_KEY_MISMATCH");
      if (
        !source ||
        snapshot(asset.fixture) !== asset.snapshotDigest ||
        event.repositoryId !== source.repositoryId ||
        event.commit !== source.commit ||
        event.snapshotDigest !== asset.snapshotDigest
      )
        throw new Problem(409, "SOURCE_CHANGED");
      const {
        rows: [binding],
      } = await this.pool.query<{ publicKey: string; version: number }>(
        'SELECT public_key AS "publicKey",version FROM ci_bindings WHERE organization_id=$1 AND asset_id=$2 AND actor_id=$3 AND enabled',
        [organizationId, assetId, userId],
      );
      const scope = { organizationId, assetId, userId };
      if (
        !binding ||
        binding.version !== event.version ||
        !verifyCiEvent(scope, event, binding.publicKey)
      )
        throw new Problem(403, "INVALID_CI_SIGNATURE");
      if (!freshCiEvent(event.issuedAt, Math.floor(Date.now() / 1000)))
        throw new Problem(409, "STALE_EVENT");
      try {
        const {
          rows: [accepted],
        } = await this.pool.query<{ id: string }>(
          "SELECT accept_ci_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS id",
          [
            actor.sessionId,
            assetId,
            event.eventId,
            event.version,
            event.repositoryId,
            event.commit,
            event.snapshotDigest,
            event.issuedAt,
            ciFingerprint(scope, event),
            binding.publicKey,
            event.signature,
            correlationId,
          ],
        );
        if (!accepted) throw new Problem(503, "UNAVAILABLE");
        return { id: accepted.id };
      } catch (err) {
        if (err instanceof Error && "code" in err) {
          if (err.code === "42501") throw new Problem(403, "FORBIDDEN");
          if (err.code === "UQ001") throw new Problem(429, "QUEUE_FULL");
          if (err.code === "P0001" && ["STALE_EVENT", "IDEMPOTENCY_CONFLICT"].includes(err.message))
            throw new Problem(409, err.message);
        }
        throw err;
      }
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
            [id, organizationId, assetId, userId, profileFor(fixture), correlationId, digest],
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
    if (
      ![
        "cancel",
        "assessment",
        "evidence",
        "approveAssessment",
        "getApproval",
        "getGovernance",
        "governFinding",
      ].includes(operation)
    )
      throw missing();
    const byEvidence = operation === "evidence";
    const {
      rows: [job],
    } = await this.pool.query<Operation>(
      `SELECT a.requested_by AS "requestedBy",a.id AS "assessmentId",a.asset_id AS "assetId",j.status,j.version,j.error_code AS "errorCode",r.evidence_id AS "evidenceId",
 r.collected_at<now()-interval '1 day' AS stale,s.fixture,a.snapshot_digest AS "snapshotDigest" FROM assessments a
 JOIN assets s ON (s.organization_id,s.id,s.snapshot_digest)=(a.organization_id,a.asset_id,a.snapshot_digest)
 JOIN jobs j ON j.id=a.id LEFT JOIN reports r ON r.assessment_id=a.id
 WHERE a.organization_id=$1 AND ${byEvidence ? "r.evidence_id" : "a.id"}=$2`,
      [organizationId, byEvidence ? params.evidenceId : params.assessmentId],
    );
    if (!job) throw missing();
    const {
      requestedBy,
      assessmentId,
      assetId,
      evidenceId,
      stale,
      fixture,
      snapshotDigest,
      ...state
    } = job;
    if (operation === "cancel") {
      await this.identity.require(actor, "assessment.cancel", assetId);
      const changed = await transaction(this.pool, (c) =>
        cancel(c, assessmentId, (input as { version: number }).version),
      );
      if (!changed) throw new Problem(409, "VERSION_OR_STATE_CONFLICT");
      return { status: "ok" };
    }
    await this.identity.require(actor, "assessment.read", assetId);
    if (operation === "getApproval") {
      await this.identity.require(actor, "evidence.read", assetId);
      return this.approval(organizationId, assessmentId);
    }
    const governance = operation === "getGovernance" || operation === "governFinding";
    const decision = input as { action: string };
    if (governance) {
      await this.identity.require(actor, "evidence.read", assetId);
      if (operation === "getGovernance" || decision.action !== "accept") {
        return this.govern(operation, actor, params, input, correlationId);
      }
      if (job.status !== "completed") throw new Problem(409, "VERSION_OR_STATE_CONFLICT");
      await this.identity.require(actor, "risk.accept", assetId);
    }
    const approving = operation === "approveAssessment";
    if (approving) {
      await this.identity.require(actor, "assessment.approve", assetId);
      if (requestedBy === userId) throw new Problem(403, "FORBIDDEN");
      if (job.status !== "completed" || (input as { version: number }).version !== job.version)
        throw new Problem(409, "VERSION_OR_STATE_CONFLICT");
    }
    const summary = { assessmentId, assetId, ...state };
    if (job.status !== "completed") {
      if (byEvidence) throw missing();
      return { ...summary, report: null };
    }
    await this.identity.require(actor, "evidence.read", assetId);
    if (!evidenceId) throw new Problem(409, "EVIDENCE_UNAVAILABLE");
    let evaluation: ReturnType<typeof evaluateSnapshot>;
    try {
      const bytes = await this.evidence.read(
        { organizationId, assetId, actorId: userId, correlationId },
        evidenceId,
      );
      const { manifest, result } = parseEvidence(bytes);
      const selected = profileFor(manifest.fixture);
      validateResult(result, selected);
      if (
        manifest.assessmentId !== assessmentId ||
        manifest.assetId !== assetId ||
        manifest.profile !== selected ||
        manifest.fixture !== fixture ||
        manifest.snapshotDigest !== snapshotDigest ||
        !validSourceBinding(manifest.fixture, manifest.snapshotDigest, manifest.source)
      )
        throw Error("WRONG_CONTEXT");
      if (byEvidence) return { evidenceId, manifest, result };
      const policy = await rules(this.pool, selected);
      evaluation = evaluateSnapshot(policy, result, stale, manifest);
      if (!approving && !governance)
        return { ...summary, report: { evidenceId, manifest, ...evaluation } };
    } catch {
      throw new Problem(409, "EVIDENCE_UNAVAILABLE");
    }
    if (governance) {
      const finding = evaluation.findings.find((f) => f.controlId === params.controlId);
      if (finding?.state !== "failed") throw new Problem(409, "FINDING_NOT_CURRENT");
      if (finding.critical || requestedBy === userId) throw new Problem(403, "FORBIDDEN");
      return this.govern(operation, actor, params, input, correlationId);
    }
    if (evaluation.gate !== "pass") throw new Problem(409, "GATE_BLOCKED");
    try {
      await this.pool.query("SELECT approve_assessment($1,$2,$3,$4,$5,$6,$7)", [
        actor.sessionId,
        assessmentId,
        evidenceId,
        job.version,
        (input as { ticket: string }).ticket,
        params["Idempotency-Key"],
        correlationId,
      ]);
    } catch (err) {
      if (err instanceof Error && "code" in err) {
        if (err.code === "42501") throw new Problem(403, "FORBIDDEN");
        if (err.code === "23505") throw new Problem(409, "ALREADY_APPROVED");
        if (
          err.code === "P0001" &&
          ["VERSION_OR_STATE_CONFLICT", "IDEMPOTENCY_CONFLICT"].includes(err.message)
        )
          throw new Problem(409, err.message);
      }
      throw err;
    }
    return this.approval(organizationId, assessmentId);
  }
}
