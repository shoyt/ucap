export type Grant = { roleId: string; assetId: string | null };
export type Role = {
  id: string;
  name: string;
  locked: boolean;
  permissions: string[];
  version: number;
};
export type Account = {
  id: string;
  username: string;
  provider: "local" | "ldap" | "service";
  disabled: boolean;
  locked: boolean;
  version: number;
  grants: Grant[];
  mappedRoleId: string | null;
  expiresAt: string | null;
};
export type Team = {
  id: string;
  name: string;
  version: number;
  memberIds: string[];
  grants: Grant[];
};
export type Access = {
  teams: Team[];
  actorId: string;
  permissions: string[];
  roles: Role[];
  accounts: Account[];
  assets: { id: string; name: string }[];
  changes: {
    action: string;
    actorId: string;
    targetId: string;
    version: number;
    correlationId: string;
    occurredAt: string;
  }[];
};
export type Change = {
  id: string;
  version: number;
  replayed: boolean;
  token?: string;
  expiresAt?: string;
};
export type Login = { token: string; expiresAt: string };
export const labels: Record<string, string> = {
  "asset.read": "Read assets",
  "asset.register": "Register assets",
  "assessment.start": "Start assessments",
  "assessment.read": "Read assessments",
  "assessment.cancel": "Cancel assessments",
  "risk.accept": "Accept and revoke risk",
  "remediation.manage": "Manage remediation",
  "remediation.review": "Review remediation",
  "assessment.approve": "Approve assessments (local reviewers)",
  "evidence.read": "Read evidence",
  "access.manage": "Manage access",
  adminCreateTeam: "Created team",
  adminSetTeam: "Updated team",
  adminCreateRole: "Created role",
  adminSetRole: "Updated role",
  adminCreateUser: "Created user",
  adminSetUser: "Updated user",
  adminCreateService: "Created service account",
  adminSetService: "Updated service account",
  adminRotate: "Issued credential",
  adminRevoke: "Revoked credential",
};
const messages: Record<string, string> = {
  UNAUTHORIZED: "Sign-in failed or the session expired. Check your credentials and try again.",
  FORBIDDEN: "Only an authorized local administrator can manage access.",
  EVIDENCE_UNAVAILABLE: "Evidence could not be verified. Review is unavailable.",
  FINDING_NOT_CURRENT: "Only a current failed finding is eligible. Refresh to review the evidence.",
  GATE_BLOCKED: "The current gate is blocked. Refresh to review the findings.",
  ALREADY_APPROVED: "This assessment already has an approval. Refresh to see it.",
  VERSION_OR_STATE_CONFLICT: "The record changed. Refresh before trying again.",
  KEY_UNAVAILABLE:
    "The host must provide a distinct staged key and all historical versions. Check the mounts before retrying.",
  DUPLICATE: "That name or grant already exists. Choose another.",
  VERSION_CONFLICT:
    "Someone else saved a change. Close the editor and refresh before trying again.",
  IDEMPOTENCY_CONFLICT: "This request was already used. Refresh before trying again.",
  RATE_LIMIT: "Too many requests. Wait one minute before trying again.",
  INVALID_REQUEST: "Check the required fields, names and password length.",
  CONSOLE_LIMIT: "The organization exceeds the current console limit. Contact the host operator.",
  ACCOUNT_DISABLED: "Enable the account before issuing a credential.",
  SCOPE_REQUIRED: "Assign an asset and role before issuing a credential.",
};
const generic = "The request could not be completed. Refresh and verify the current state.";
const correlation = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export type Approval = {
  ticket: string;
  approvedAt: string;
  reviewerId: string;
  jobVersion: number;
};

export function approvalReceipt(
  value: unknown,
  assessmentId: string,
  evidenceId: string,
  intent?: { ticket: string; version: number },
): Approval {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid approval receipt");
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).length !== 6 ||
    row.assessmentId !== assessmentId ||
    row.evidenceId !== evidenceId ||
    typeof row.ticket !== "string" ||
    !/^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$/.test(row.ticket) ||
    typeof row.reviewerId !== "string" ||
    !correlation.test(row.reviewerId) ||
    typeof row.approvedAt !== "string" ||
    !Number.isFinite(Date.parse(row.approvedAt)) ||
    typeof row.jobVersion !== "number" ||
    !Number.isSafeInteger(row.jobVersion) ||
    row.jobVersion < 1 ||
    row.jobVersion > 2147483647 ||
    (intent && (row.ticket !== intent.ticket || row.jobVersion !== intent.version))
  )
    throw Error("Invalid approval receipt");
  return {
    ticket: row.ticket,
    reviewerId: row.reviewerId,
    approvedAt: row.approvedAt,
    jobVersion: row.jobVersion,
  };
}

// These receipts have the same exact contract in governance and rotation.
// A success response that cannot establish the confirmed version is uncertain.
export function versionReceipt(value: unknown, previous: number, expectedId?: string) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid mutation receipt");
  const row = value as Record<string, unknown>;
  if (
    !Number.isInteger(previous) ||
    previous < 0 ||
    previous >= 2147483647 ||
    Object.keys(row).length !== 3 ||
    typeof row.id !== "string" ||
    !correlation.test(row.id) ||
    (expectedId !== undefined && row.id !== expectedId) ||
    row.version !== previous + 1 ||
    typeof row.replayed !== "boolean"
  )
    throw Error("Invalid mutation receipt");
  return { id: row.id, version: row.version as number, replayed: row.replayed };
}

// A new credential must be returned once and only on confirmed issuance.
export function accessReceipt(
  value: unknown,
  previous: number,
  expectedId: string | undefined,
  issuesCredential: boolean,
): Change {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid access receipt");
  const receipt = value as Record<string, unknown>;
  if (issuesCredential && (previous < 1 || expectedId === undefined))
    throw Error("Invalid access receipt");
  if (!issuesCredential || receipt.replayed !== false)
    return versionReceipt(value, previous, expectedId);
  const base = versionReceipt(
    { id: receipt.id, version: receipt.version, replayed: receipt.replayed },
    previous,
    expectedId,
  );
  if (
    Object.keys(receipt).length !== 5 ||
    typeof receipt.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(receipt.token) ||
    typeof receipt.expiresAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      receipt.expiresAt,
    ) ||
    !Number.isFinite(Date.parse(receipt.expiresAt))
  )
    throw Error("Invalid access receipt");
  const calendar = receipt.expiresAt.slice(0, 10);
  const date = new Date(calendar);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== calendar)
    throw Error("Invalid access receipt");
  return { ...base, token: receipt.token, expiresAt: receipt.expiresAt };
}

// A successful HTTP status alone does not prove a queued job identity.
export function assessmentReceipt(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid assessment receipt");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 1 || typeof row.id !== "string" || !correlation.test(row.id))
    throw Error("Invalid assessment receipt");
  return row.id;
}

function errorCode(value: unknown) {
  return typeof value === "string" && Object.hasOwn(messages, value) ? value : "UNKNOWN";
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    reference?: string,
  ) {
    const message = Object.hasOwn(messages, code) ? messages[code] : undefined;
    super(
      (message ?? generic) +
        (typeof reference === "string" && correlation.test(reference)
          ? ` Reference ${reference}`
          : ""),
    );
  }
}
export async function api<T>(
  path: string,
  token?: string,
  method = "GET",
  body?: unknown,
  key?: string,
): Promise<T> {
  const hasBody = body !== undefined;
  const r = await fetch(`/v1/${path}`, {
    method,
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  });
  // Even a malformed intermediary error must preserve the HTTP status so a
  // real 401 always evicts protected UI state. Never reflect arbitrary text.
  if (!r.ok) {
    let result: unknown;
    try {
      result = await r.json();
    } catch {
      throw new ApiError(r.status, "UNKNOWN");
    }
    if (typeof result !== "object" || result === null || Array.isArray(result))
      throw new ApiError(r.status, "UNKNOWN");
    const record = result as Record<string, unknown>;
    const reference = typeof record.correlationId === "string" ? record.correlationId : undefined;
    throw new ApiError(r.status, errorCode(record.code), reference);
  }
  return r.json();
}
export function failure(e: unknown) {
  return e instanceof ApiError
    ? e.message
    : "Connection interrupted. Refresh to check whether your change was saved.";
}
