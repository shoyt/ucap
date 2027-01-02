import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";

export class IdentityError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function normalizeLogin(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}$/.test(value)) {
    throw new IdentityError(400, "INVALID_REQUEST");
  }
  return value.toLowerCase();
}

export function boundedSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 256 &&
    !/[\uD800-\uDFFF]/u.test(value) &&
    [...value].length <= 128
  );
}

export async function derive(password: string, salt: Buffer): Promise<Buffer> {
  const message = Buffer.from(password, "utf8");
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      argon2(
        "argon2id",
        {
          message,
          nonce: salt,
          parallelism: 4,
          memory: 65536,
          passes: 3,
          tagLength: 32,
        },
        (err, tag) => (err ? reject(err) : resolve(tag)),
      );
    });
  } finally {
    message.fill(0);
  }
}

export type Verifier = {
  password_hash: Buffer;
  password_salt: Buffer;
  password_profile: string;
};

const dummy: Verifier = {
  password_hash: randomBytes(32),
  password_salt: randomBytes(16),
  password_profile: "argon2id-v1",
};

// Unknown accounts still traverse the same asynchronous password derivation.
export async function matches(password: string, verifier: Verifier | undefined): Promise<boolean> {
  const saved = verifier ?? dummy;
  const actual = await derive(password, saved.password_salt);
  try {
    return (
      timingSafeEqual(saved.password_hash, actual) &&
      saved.password_profile === "argon2id-v1" &&
      verifier !== undefined
    );
  } finally {
    actual.fill(0);
  }
}

export async function createVerifier(input: unknown) {
  if (
    typeof input !== "object" ||
    !input ||
    Array.isArray(input) ||
    !("username" in input) ||
    !("password" in input) ||
    Object.keys(input).length !== 2 ||
    !Object.keys(input).every((key) => key === "username" || key === "password") ||
    !boundedSecret(input.password) ||
    [...input.password].length < 15 ||
    !input.password.trim()
  ) {
    throw new IdentityError(400, "INVALID_REQUEST");
  }
  const name = normalizeLogin(input.username);
  const salt = randomBytes(16);
  const hash = await derive(input.password, salt);
  return { name, salt, hash };
}

export async function bootstrap(pool: Pool, input: unknown): Promise<void> {
  const { name, salt, hash } = await createVerifier(input);
  const { rows } = await pool.query<{ created: boolean }>(
    "SELECT bootstrap_local($1, $2, $3) AS created",
    [name, salt, hash],
  );
  if (rows[0]?.created !== true) throw new IdentityError(409, "ALREADY_BOOTSTRAPPED");
}
