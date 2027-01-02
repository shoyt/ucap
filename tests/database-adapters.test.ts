import type { Pool, PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import {
  cancel,
  claim,
  complete,
  enqueue,
  fail,
  recover,
  renew,
} from "../packages/core/src/jobs.js";
import { creditLogin, reserveLogin } from "../packages/identity/src/login-budget.js";

const jobId = "00000000-0000-4000-8000-000000000001";
const organizationId = "00000000-0000-4000-8000-000000000002";
const fence = "00000000-0000-4000-8000-000000000003";
const version = 3;

// A rejected promised-success operation is itself a behavioral failure. Keep
// infrastructure and unexpected exceptions out of the mutation kill count.
async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}

async function rejected(pending: Promise<unknown>): Promise<unknown> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic denial");
  return result.reason;
}

function database() {
  const query = vi.fn();
  return {
    query,
    pool: { query } as unknown as Pool,
    client: { query } as unknown as PoolClient,
  };
}

it("enqueues once and rejects an organization conflict", async () => {
  const { query, client } = database();
  query.mockResolvedValueOnce({ rowCount: 1 });
  expect(await successful(enqueue(client, jobId, organizationId))).toBeUndefined();
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(
    "INSERT INTO jobs(id,organization_id) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING",
    [jobId, organizationId],
  );
  query.mockReset();
  query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 1 });
  expect(await successful(enqueue(client, jobId, organizationId))).toBeUndefined();
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenNthCalledWith(
    2,
    "SELECT 1 FROM jobs WHERE id=$1 AND organization_id=$2",
    [jobId, organizationId],
  );
  query.mockReset();
  query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 0 });
  const conflict = await rejected(enqueue(client, jobId, organizationId));
  expect(conflict).toMatchObject({ message: "JOB_CONFLICT" });
});

it("maps only the database queue quota to the bounded public error", async () => {
  const { client, query } = database();
  const quota = Object.assign(new Error("synthetic quota"), { code: "UQ001" });
  query.mockRejectedValueOnce(quota);
  const refused = await rejected(enqueue(client, jobId, organizationId));
  expect(refused).toMatchObject({ message: "QUEUE_FULL" });
  for (const error of [new Error("synthetic failure"), { code: "UQ001" }, { code: "other" }]) {
    query.mockRejectedValueOnce(error);
    expect(await rejected(enqueue(client, jobId, organizationId))).toBe(error);
  }
  const foreign = Object.assign(new Error("synthetic failure"), { code: "42501" });
  query.mockRejectedValueOnce(foreign);
  expect(await rejected(enqueue(client, jobId, organizationId))).toBe(foreign);
});

it("requires an exact positive decision for version cancellation and fence renewal", async () => {
  const { client, pool, query } = database();
  for (const [rows, changed] of [
    [[{ changed: true }], true],
    [[{ changed: false }], false],
    [[{ changed: "true" }], false],
    [[], false],
  ] as const) {
    query.mockResolvedValueOnce({ rows });
    expect(await successful(cancel(client, jobId, version))).toBe(changed);
    const cancelSql = "SELECT cancel_job($1,$2) AS changed";
    expect(query).toHaveBeenLastCalledWith(cancelSql, [jobId, version]);
    query.mockResolvedValueOnce({ rows });
    expect(await successful(renew(pool, jobId, fence))).toBe(changed);
    expect(query).toHaveBeenLastCalledWith("SELECT renew_job($1,$2) AS changed", [jobId, fence]);
  }
});

it("claims the immutable job/fence pair or reports the absence of a claim", async () => {
  const { pool, query } = database();
  const owned = { jobId, fence };
  query.mockResolvedValueOnce({ rows: [owned] }).mockResolvedValueOnce({ rows: [] });
  expect(await successful(claim(pool))).toEqual(owned);
  expect(await successful(claim(pool))).toBeNull();
  expect(query).toHaveBeenCalledTimes(2);
  const claimSql = 'SELECT job_id AS "jobId", token AS fence FROM claim_job()';
  expect(query).toHaveBeenLastCalledWith(claimSql);
});

it("fails completion closed on missing or nontrue lease decisions", async () => {
  const { client, query } = database();
  query.mockResolvedValueOnce({ rows: [{ changed: true }] });
  expect(await successful(complete(client, jobId, fence))).toBeUndefined();
  for (const rows of [[], [{ changed: false }], [{ changed: "true" }], [{ changed: 1 }]]) {
    query.mockResolvedValueOnce({ rows });
    expect(await rejected(complete(client, jobId, fence))).toMatchObject({ message: "LEASE_LOST" });
  }
  const finishSql = "SELECT finish_job($1,$2,NULL) AS changed";
  expect(query).toHaveBeenLastCalledWith(finishSql, [jobId, fence]);
});

it("preserves allowlisted failure codes without forwarding exception text", async () => {
  const { pool, query } = database();
  query.mockResolvedValue({});
  const allowed = [
    "INTERRUPTED",
    "STORAGE_ERROR",
    "INVALID_RESULT",
    "SCOPE_REVOKED",
    "SANDBOX_FAILED",
  ];
  for (const code of allowed) {
    expect(await successful(fail(pool, jobId, fence, code))).toBeUndefined();
    expect(query).toHaveBeenLastCalledWith("SELECT finish_job($1,$2,$3)", [jobId, fence, code]);
  }
  for (const code of ["", "synthetic exception", "storage_error", "CONFLICT"]) {
    expect(await successful(fail(pool, jobId, fence, code))).toBeUndefined();
    const bindings = [jobId, fence, "INVALID_RESULT"];
    expect(query).toHaveBeenLastCalledWith("SELECT finish_job($1,$2,$3)", bindings);
  }
  expect(await successful(recover(pool))).toBeUndefined();
  expect(query).toHaveBeenLastCalledWith("SELECT recover_jobs()");
});

it("binds the admission key and credits only its exact database reservation window", async () => {
  const { client, pool, query } = database();
  const key = Buffer.alloc(32, 1);
  const windowStart = "2027-01-01 12:00:00.123456+00";
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ windowStart }] });
  expect(await successful(reserveLogin(pool, key))).toBeUndefined();
  const reservation = await successful(reserveLogin(pool, key));
  expect(reservation).toEqual({ key, windowStart });
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[0]?.[1]).toEqual([key]);
  expect(query.mock.calls[1]?.[0]).toContain("w.attempts < 5 AND w.total_attempts < 30");
  expect(query.mock.calls[1]?.[0]).toContain("RETURNING starts_at::text");
  if (!reservation) throw Error("missing synthetic reservation");
  query.mockResolvedValueOnce({ rows: [] });
  await successful(creditLogin(client, reservation));
  expect(query.mock.calls[2]?.[0]).toContain("account_key=$1 AND starts_at=$2::timestamptz");
  expect(query.mock.calls[2]?.[1]).toEqual([key, windowStart]);
});
