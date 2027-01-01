import type { Pool, PoolClient } from "pg";

export type LoginReservation = { key: Buffer; windowStart: string };

// Serialize admissions by provider/account, including unknown names. Outstanding
// verification and failures consume five slots; only committed successes credit
// their own window. A separate all-attempt cap bounds even known-password abuse.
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
  total_attempts = CASE WHEN w.starts_at <= now() - interval '1 minute'
    THEN 1 ELSE w.total_attempts+1 END,
  starts_at = CASE WHEN w.starts_at <= now() - interval '1 minute' THEN now() ELSE w.starts_at END
WHERE (w.attempts < 5 AND w.total_attempts < 30)
  OR w.starts_at <= now() - interval '1 minute'
RETURNING starts_at::text AS "windowStart"`;

export async function reserveLogin(pool: Pool, key: Buffer): Promise<LoginReservation | undefined> {
  const {
    rows: [reservation],
  } = await pool.query<{ windowStart: string }>(reserveAttempt, [key]);
  return reservation ? { key, windowStart: reservation.windowStart } : undefined;
}

export async function creditLogin(client: PoolClient, reservation: LoginReservation) {
  // Exact database timestamp text (not a millisecond-truncated JS Date) prevents
  // a slow verifier from crediting a replacement window. Session issuance and
  // this update must commit together. Rollbacks retain the reserved slot.
  await client.query(
    `UPDATE login_windows SET attempts=attempts-1
     WHERE account_key=$1 AND starts_at=$2::timestamptz AND attempts>0`,
    [reservation.key, reservation.windowStart],
  );
}
