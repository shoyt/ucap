import { createHash, randomBytes } from "node:crypto";
import type { createPool } from "@ucap/core";
import { MountedKeys } from "@ucap/evidence";
import { createVerifier, matches, type Principal, type Verifier } from "@ucap/identity";
import { Problem } from "./resources.js";

type Database = ReturnType<typeof createPool>;
type Change = { id: string; version: number; replayed: boolean; expiresAt?: string };

// Use byte ordering consistently on glibc and musl deployments.
// One snapshot for the bounded single-host console. Never include secret columns.
const snapshot = `
SELECT jsonb_build_object(
  'actorId',$2::uuid,
  'permissions',(SELECT jsonb_agg(code ORDER BY code COLLATE "C") FROM permissions WHERE delegable),
  'roles',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',r.id,'name',r.name,'version',r.access_version,
      'permissions',ARRAY(SELECT permission FROM role_permissions WHERE role_id=r.id ORDER BY permission COLLATE "C"),
      'locked',EXISTS(SELECT FROM role_permissions WHERE role_id=r.id AND permission='access.manage')
           OR EXISTS(SELECT FROM role_grants WHERE role_id=r.id AND user_id=$2))
      ORDER BY r.name COLLATE "C",r.id),'[]') FROM roles r WHERE r.organization_id=$1),
  'teams',ARRAY(SELECT jsonb_build_object(
    'id',t.id,'name',t.name,'version',t.access_version,
    'memberIds',ARRAY(SELECT user_id FROM team_members WHERE organization_id=$1 AND team_id=t.id ORDER BY user_id),
    'grants',ARRAY(SELECT jsonb_build_object('roleId',role_id,'assetId',asset_id)
      FROM team_grants WHERE organization_id=$1 AND team_id=t.id ORDER BY role_id,asset_id))
    FROM teams t WHERE t.organization_id=$1 ORDER BY t.name COLLATE "C",t.id),
  'accounts',(SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',u.id,'username',u.username,'provider',u.provider,'disabled',u.disabled,'version',u.access_version,
      'mappedRoleId',u.directory_role,
      'locked',u.id=$2 OR EXISTS(SELECT FROM role_grants g JOIN role_permissions p ON p.role_id=g.role_id
        WHERE g.user_id=u.id AND p.permission='access.manage'),
      'grants',ARRAY(SELECT jsonb_build_object('roleId',g.role_id,'assetId',g.asset_id)
        FROM role_grants g WHERE g.user_id=u.id ORDER BY g.role_id,g.asset_id),
      'expiresAt',(SELECT expires_at FROM sessions WHERE user_id=u.id AND service AND revoked_at IS NULL AND expires_at>now()))
      ORDER BY u.username COLLATE "C",u.id),'[]') FROM users u WHERE u.organization_id=$1),
  'assets',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name COLLATE "C",id),'[]')
    FROM assets WHERE organization_id=$1),
  'changes',(SELECT coalesce(jsonb_agg(jsonb_build_object('action',action,'actorId',actor,'targetId',target,
    'occurredAt',occurred_at,'version',result_version,'correlationId',correlation_id) ORDER BY occurred_at DESC),'[]')
    FROM (SELECT * FROM access_changes WHERE organization_id=$1 ORDER BY occurred_at DESC LIMIT 25) recent)
) AS value WHERE access_operator($3)=$2
 AND (SELECT count(*) FROM users WHERE organization_id=$1)<=500
 AND (SELECT count(*) FROM teams WHERE organization_id=$1)<=500
 AND (SELECT count(*) FROM roles WHERE organization_id=$1)<=500
 AND (SELECT count(*) FROM assets WHERE organization_id=$1)<=500`;

let hashing = 0;
export async function administer(
  pool: Database,
  actor: Principal,
  operation: string,
  params: Record<string, string>,
  body: unknown,
  correlationId: string,
) {
  const { organizationId, userId, sessionId } = actor;
  const allowed = await pool.query("SELECT 1 WHERE access_operator($1)=$2", [sessionId, userId]);
  if (!allowed.rowCount) throw new Problem(403, "FORBIDDEN");
  if (operation === "adminGetCiBinding") {
    const result = await pool.query(
      'SELECT actor_id AS "serviceId",public_key AS "publicKey",enabled,version FROM ci_bindings WHERE organization_id=$1 AND asset_id=$2',
      [organizationId, params.assetId],
    );
    if (!result.rowCount) throw new Problem(404, "NOT_FOUND");
    return result.rows[0];
  }
  if (operation === "adminAccess") {
    const result = await pool.query(snapshot, [organizationId, userId, sessionId]);
    if (!result.rowCount) throw new Problem(409, "CONSOLE_LIMIT");
    return result.rows[0].value;
  }
  const { password, ...data } = (body ?? {}) as Record<string, unknown>;
  const local = operation === "adminCreateUser";
  if (local && hashing >= 1) throw new Problem(429, "RATE_LIMIT");
  if (local) hashing++;
  try {
    if (operation === "adminSetCiBinding") {
      const result = await pool.query("SELECT apply_ci_binding($1,$2,$3,$4,$5) AS value", [
        sessionId,
        params["Idempotency-Key"],
        correlationId,
        params.assetId,
        data,
      ]);
      return result.rows[0].value;
    }
    if (operation === "adminKeyStatus" || operation === "adminKeyRotation") {
      const status = await pool.query("SELECT rotation_status($1) AS value", [sessionId]);
      if (operation === "adminKeyStatus") return status.rows[0].value;
      let fingerprint: string | null = null;
      if (data.action !== "cancel") {
        const keys = new MountedKeys("/run/keys");
        const target = data.target as number;
        try {
          fingerprint = await keys.fingerprint(target);
          const active = status.rows[0].value.activeVersion;
          if (data.action === "start" && target === active + 1) {
            for (let n = 1; n <= active; n++) {
              if ((await keys.fingerprint(n)) === fingerprint) throw Error("Reused key");
            }
          }
        } catch {
          throw new Problem(409, "KEY_UNAVAILABLE");
        }
      }
      const result = await pool.query("SELECT request_rotation($1,$2,$3,$4,$5) AS value", [
        sessionId,
        params["Idempotency-Key"],
        correlationId,
        data,
        fingerprint,
      ]);
      return result.rows[0].value;
    }
    const verifier = local
      ? await createVerifier({ username: data.username, password })
      : undefined;
    if (verifier) data.username = verifier.name;
    const token = operation === "adminRotate" ? randomBytes(32).toString("base64url") : undefined;
    const team = operation === "adminCreateTeam" || operation === "adminSetTeam";
    const args = [
      sessionId,
      params["Idempotency-Key"],
      correlationId,
      operation,
      params.id ?? null,
      data,
    ];
    const {
      rows: [row],
    } = await pool.query<{ change: Change }>(
      team
        ? "SELECT apply_team_change($1,$2,$3,$4,$5,$6) AS change"
        : "SELECT apply_access_change($1,$2,$3,$4,$5,$6,$7,$8,$9) AS change",
      team
        ? args
        : [
            ...args,
            verifier?.salt ?? null,
            verifier?.hash ?? null,
            token ? createHash("sha256").update(token).digest() : null,
          ],
    );
    if (!row) throw new Problem(503, "UNAVAILABLE");
    if (local && row.change.replayed) {
      // Compare against the existing Argon2 verifier. Never fingerprint a password for the replay ledger.
      const existing = await pool.query<Verifier>(
        "SELECT password_hash,password_salt,password_profile FROM users WHERE organization_id=$1 AND id=$2 AND provider='local'",
        [organizationId, row.change.id],
      );
      if (typeof password !== "string" || !(await matches(password, existing.rows[0])))
        throw new Problem(409, "IDEMPOTENCY_CONFLICT");
    }
    return token && !row.change.replayed ? { ...row.change, token } : row.change;
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      if (error.code === "42501") throw new Problem(403, "FORBIDDEN");
      if (error.code === "P0002") throw new Problem(404, "NOT_FOUND");
      if (error.code === "23505") throw new Problem(409, "DUPLICATE");
      if (
        error.code === "P0001" &&
        [
          "CONSOLE_LIMIT",
          "IDEMPOTENCY_CONFLICT",
          "VERSION_CONFLICT",
          "VERSION_OR_STATE_CONFLICT",
          "KEY_UNAVAILABLE",
          "ACCOUNT_DISABLED",
          "SCOPE_REQUIRED",
        ].includes(error.message)
      )
        throw new Problem(409, error.message);
    }
    throw error;
  } finally {
    if (local) hashing--;
  }
}
