import { createHash, randomBytes } from "node:crypto";
import { transaction } from "@ucap/core";
import type { Pool } from "pg";
import {
  boundedSecret,
  IdentityError,
  matches,
  normalizeLogin,
  type Verifier,
} from "./credentials.js";

import { directoryLogin } from "./directory.js";

export { createVerifier, matches, type Verifier } from "./credentials.js";
export { IdentityError };

export type Principal = {
  organizationId: string;
  userId: string;
  sessionId: string;
};
export type Permission =
  | "asset.register"
  | "asset.read"
  | "assessment.start"
  | "assessment.read"
  | "assessment.cancel"
  | "assessment.approve"
  | "risk.accept"
  | "evidence.read";

type Account = Verifier & { id: string; organization_id: string; disabled: boolean };
const digest = (text: string) => createHash("sha256").update(text).digest();
const unauthorized = () => new IdentityError(401, "UNAUTHORIZED");
const throttled = () => new IdentityError(429, "RATE_LIMIT");
const inFlight = { local: 0, ldap: 0 };

// Serialize attempts per login, including unknown names. Reclaim expired buckets
// in bounded batches, skipping any held by other concurrent sign-ins.
const reserveAttempt = `
WITH expired AS (
  DELETE FROM login_windows WHERE account_key IN (
    SELECT account_key FROM login_windows
    WHERE starts_at < now() - interval '1 minute' AND account_key <> $1
    ORDER BY starts_at LIMIT 32 FOR UPDATE SKIP LOCKED
  )
)
INSERT INTO login_windows AS w (account_key) VALUES ($1)
ON CONFLICT (account_key) DO UPDATE SET
  attempts = CASE WHEN w.starts_at <= now() - interval '1 minute' THEN 1 ELSE w.attempts+1 END,
  starts_at = CASE WHEN w.starts_at <= now() - interval '1 minute' THEN now() ELSE w.starts_at END
WHERE w.attempts < 5 OR w.starts_at <= now() - interval '1 minute'
RETURNING attempts`;

export class Authenticator {
  constructor(
    private readonly pool: Pool,
    private readonly directoryUrl?: string,
  ) {}

  async login(
    username: string,
    password: string,
    provider = "local",
  ): Promise<{ token: string; expiresAt: string }> {
    // Never try a local verifier for an explicitly different provider.
    if (provider !== "local" && provider !== "ldap")
      throw new IdentityError(400, "INVALID_REQUEST");
    const name = normalizeLogin(username);
    const url = this.directoryUrl;
    if (provider === "ldap" && !url) throw new IdentityError(400, "INVALID_REQUEST");
    if (!boundedSecret(password) || !password || (provider === "ldap" && password.includes("\0")))
      throw new IdentityError(400, "INVALID_REQUEST");
    if (inFlight[provider] >= 2) throw throttled();
    inFlight[provider]++;
    try {
      const bucket = provider === "local" ? name : `ldap:${name}`;
      if (!(await this.pool.query(reserveAttempt, [digest(bucket)])).rowCount) throw throttled();
      if (provider === "ldap" && url) {
        const token = randomBytes(32).toString("base64url");
        return {
          token,
          expiresAt: await directoryLogin(this.pool, url, name, password, digest(token)),
        };
      }
      const {
        rows: [account],
      } = await this.pool.query<Account>(
        `SELECT id, organization_id, disabled, password_profile, password_hash, password_salt
           FROM users WHERE username = $1 AND provider='local'`,
        [name],
      );
      if (!(await matches(password, account)) || !account || account.disabled) {
        await this.pool.query(
          "INSERT INTO identity_events(organization_id,user_id,event) VALUES ($1,$2,'login.denied')",
          [account?.organization_id ?? null, account?.id ?? null],
        );
        throw unauthorized();
      }
      // Recheck the verifier and status after hashing, before issuing the token.
      const token = randomBytes(32).toString("base64url");
      const expiresAt = await transaction(this.pool, async (client) => {
        const {
          rows: [session],
        } = await client.query<{ expires_at: Date }>(
          `INSERT INTO sessions(organization_id, user_id, token_digest, credential_generation)
           SELECT organization_id, id, $1, credential_generation FROM users
           WHERE id=$2 AND organization_id=$3 AND NOT disabled
             AND password_hash=$4 AND password_salt=$5 AND password_profile=$6
           RETURNING expires_at`,
          [
            digest(token),
            account.id,
            account.organization_id,
            account.password_hash,
            account.password_salt,
            account.password_profile,
          ],
        );
        if (!session) throw unauthorized();
        await client.query(
          "INSERT INTO identity_events(organization_id,user_id,event) VALUES ($1,$2,'login.success')",
          [account.organization_id, account.id],
        );
        return session.expires_at.toISOString();
      });
      return { token, expiresAt };
    } finally {
      inFlight[provider]--;
    }
  }

  async authenticate(authorization: string | undefined): Promise<Principal> {
    const token = /^Bearer ([a-zA-Z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
    if (!token) throw unauthorized();
    const {
      rows: [principal],
    } = await this.pool.query<Principal>(
      `SELECT s.id AS "sessionId", s.organization_id AS "organizationId", s.user_id AS "userId"
       FROM sessions s JOIN users u ON (u.organization_id,u.id)=(s.organization_id,s.user_id)
       WHERE s.credential_generation=u.credential_generation
         AND s.directory_version IS NOT DISTINCT FROM u.directory_version
         AND s.token_digest=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND NOT u.disabled`,
      [digest(token)],
    );
    if (!principal) throw unauthorized();
    return principal;
  }

  async require(principal: Principal, permission: Permission, assetId?: string): Promise<void> {
    const result = await this.pool.query(
      `SELECT 1 FROM sessions s
       JOIN users u ON (u.organization_id,u.id)=(s.organization_id,s.user_id)
       JOIN effective_grants g ON (g.organization_id,g.user_id)=(s.organization_id,s.user_id)
       JOIN role_permissions p ON p.role_id=g.role_id
       WHERE s.credential_generation=u.credential_generation
         AND s.directory_version IS NOT DISTINCT FROM u.directory_version
         AND (u.directory_role IS NULL OR u.directory_role=g.role_id)
         AND s.id=$1 AND s.organization_id=$2 AND s.user_id=$3
         AND NOT u.disabled AND s.expires_at>now() AND s.revoked_at IS NULL
         AND p.permission=$4 AND (g.asset_id IS NULL OR (p.permission <> 'asset.register' AND g.asset_id=$5::uuid))
       LIMIT 1`,
      [
        principal.sessionId,
        principal.organizationId,
        principal.userId,
        permission,
        assetId ?? null,
      ],
    );
    if (!result.rowCount) throw new IdentityError(403, "FORBIDDEN");
  }

  async revoke(principal: Principal): Promise<void> {
    await this.pool.query(
      `WITH revoked AS (
         UPDATE sessions SET revoked_at=now() WHERE id=$1 AND organization_id=$2
           AND user_id=$3 AND revoked_at IS NULL RETURNING organization_id,user_id
       ) INSERT INTO identity_events(organization_id,user_id,event,provider)
         SELECT r.organization_id,r.user_id,'logout',u.provider FROM revoked r JOIN users u ON u.id=r.user_id`,
      [principal.sessionId, principal.organizationId, principal.userId],
    );
  }
}
