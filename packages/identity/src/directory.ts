import { readFileSync } from "node:fs";
import { transaction } from "@ucap/core";
import { Client, InvalidCredentialsError, NoSuchObjectError } from "ldapts";
import type { Pool } from "pg";
import { IdentityError } from "./credentials.js";
import { creditLogin, type LoginReservation } from "./login-budget.js";

type Mapping = {
  id: string;
  organization_id: string;
  directory_dn: string;
  directory_subject: string;
  directory_group: string;
  directory_version: string;
};

// The client never receives a request-selected host, DN, search filter or role.
export async function verifyDirectory(
  url: string,
  account: Mapping,
  password: string,
): Promise<boolean> {
  if (!password || password.includes("\0")) return false;
  let client: Client | undefined;
  try {
    const endpoint = new URL(url);
    if (
      endpoint.protocol !== "ldaps:" ||
      !endpoint.hostname ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !["", "/"].includes(endpoint.pathname)
    ) {
      throw new Error("Invalid directory endpoint");
    }
    client = new Client({
      url,
      connectTimeout: 2000,
      timeout: 2000,
      tlsOptions: {
        ca: readFileSync("/run/directory/ca.pem"),
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        servername: endpoint.hostname,
      },
    });
    await client.bind(account.directory_dn, password);
    return (
      client.isBound &&
      (await client.compare(account.directory_dn, "entryUUID", account.directory_subject)) &&
      (await client.compare(account.directory_group, "member", account.directory_dn)) &&
      client.isBound
    );
  } catch (error) {
    if (error instanceof InvalidCredentialsError || error instanceof NoSuchObjectError)
      return false;
    throw new IdentityError(503, "UNAVAILABLE");
  } finally {
    await client?.unbind().catch(() => undefined);
  }
}

export async function directoryLogin(
  pool: Pool,
  url: string,
  name: string,
  password: string,
  tokenDigest: Buffer,
  reservation: LoginReservation,
) {
  const {
    rows: [actor],
  } = await pool.query<Mapping>(
    `SELECT id,organization_id,directory_dn,directory_subject,directory_group,directory_version
       FROM users WHERE provider='ldap' AND username=$1 AND NOT disabled`,
    [name],
  );
  let failure = new IdentityError(401, "UNAUTHORIZED");
  if (actor) {
    let verified = false;
    try {
      verified = await verifyDirectory(url, actor, password);
    } catch {
      failure = new IdentityError(503, "UNAVAILABLE");
    }
    if (verified) {
      // Recheck the mapping after the network calls. Only the mapped role can
      // contribute grants. Keep session issuance and the success event atomic.
      const expiresAt = await transaction(pool, async (client) => {
        const {
          rows: [session],
        } = await client.query<{ expires_at: Date }>(
          `WITH issued AS (
             INSERT INTO sessions(organization_id,user_id,token_digest,directory_version)
             SELECT organization_id,id,$3,directory_version FROM users u
             WHERE id=$1 AND provider='ldap' AND directory_version=$2 AND NOT disabled
               AND EXISTS (SELECT FROM role_grants g WHERE g.user_id=u.id AND g.role_id=u.directory_role)
             RETURNING expires_at,organization_id,user_id
           ), logged AS (
             INSERT INTO identity_events(organization_id,user_id,event,provider)
             SELECT organization_id,user_id,'login.success','ldap' FROM issued
           ) SELECT expires_at FROM issued`,
          [actor.id, actor.directory_version, tokenDigest],
        );
        if (!session) return;
        await creditLogin(client, reservation);
        return session.expires_at.toISOString();
      });
      if (expiresAt) return expiresAt;
    }
  }
  await pool.query(
    "INSERT INTO identity_events(organization_id,user_id,event,provider) VALUES ($1,$2,'login.denied','ldap')",
    [actor?.organization_id ?? null, actor?.id ?? null],
  );
  throw failure;
}
