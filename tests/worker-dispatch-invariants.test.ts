import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { completionTarget, readAttempt, target } from "../apps/worker/src/dispatch.js";
import { profileFor, snapshot } from "../packages/core/src/profile.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("@ucap/core", async () => ({
  ...(await import("../packages/core/src/profile.js")),
  createPool: () => ({ query }),
}));

const attempt = {
  jobId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  fence: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const base = {
  organizationId: randomUUID(),
  assetId: randomUUID(),
  actorId: randomUUID(),
  correlationId: randomUUID(),
};
function scopeFor(fixture: string) {
  return { ...base, fixture, profile: profileFor(fixture), snapshotDigest: snapshot(fixture) };
}

async function successful<T>(pending: Promise<T>): Promise<T> {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("fulfilled");
  if (result.status !== "fulfilled") throw Error("Expected synthetic success");
  return result.value;
}
async function denied(pending: Promise<unknown>, message: string) {
  const [result] = await Promise.allSettled([pending]);
  expect(result.status).toBe("rejected");
  if (result.status !== "rejected") throw Error("Expected synthetic denial");
  expect(result.reason).toMatchObject({ message });
}

async function* input(...chunks: Buffer[]) {
  yield* chunks;
}

function message(value: unknown) {
  return input(Buffer.from(JSON.stringify(value)));
}

it("binds the target to one live lease authorized actor and approved snapshot", async () => {
  const scopedQuery = vi.fn();
  const db = { query: scopedQuery } as unknown as Pick<Pool, "query">;
  for (const fixture of ["good", "ai-good", "git-good"]) {
    const row = scopeFor(fixture);
    scopedQuery.mockResolvedValueOnce({ rows: [row] });
    expect(await successful(target(attempt, db))).toEqual(row);
    expect(row.snapshotDigest).toMatch(/^[0-9a-f]{64}$/);
  }
  for (const rows of [
    [],
    [null],
    [scopeFor("good"), scopeFor("good")],
    [{ ...scopeFor("good"), profile: "ai-static@1.0.0" }],
    [{ ...scopeFor("good"), snapshotDigest: "0".repeat(64) }],
    [scopeFor("unknown-fixture")],
  ]) {
    scopedQuery.mockResolvedValueOnce({ rows });
    await denied(target(attempt, db), "SCOPE_REVOKED");
  }
  const [sql, values] = scopedQuery.mock.calls[0];
  expect(values).toEqual([attempt.jobId, attempt.fence]);
  for (const restriction of [
    "s.id=a.asset_id AND s.organization_id=a.organization_id",
    "j.id=a.id AND j.organization_id=a.organization_id",
    "u.id=a.requested_by AND u.organization_id=a.organization_id",
    "a.id=$1 AND j.fence=$2 AND j.status='running' AND j.lease_until>clock_timestamp()",
    "AND NOT u.disabled",
    "g.user_id=u.id",
    "u.directory_role IS NULL OR u.directory_role=g.role_id",
    "g.organization_id=a.organization_id AND (g.asset_id IS NULL OR g.asset_id=s.id)",
    "p.permission='assessment.start'",
  ])
    expect(sql).toContain(restriction);
  query.mockReset().mockResolvedValueOnce({ rows: [scopeFor("bad")] });
  expect(await successful(target(attempt))).toEqual(scopeFor("bad"));
  expect(query).toHaveBeenCalledTimes(1);
});

it("fences completion with the same organization lock before live scope recheck", async () => {
  const scopedQuery = vi.fn();
  const db = { query: scopedQuery } as unknown as PoolClient;
  const row = scopeFor("good");
  scopedQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [row] });
  expect(await successful(completionTarget(attempt, base.organizationId, db))).toEqual(row);
  expect(scopedQuery).toHaveBeenNthCalledWith(
    1,
    "SELECT pg_advisory_xact_lock(hashtextextended($1::text,812))",
    [base.organizationId],
  );
  expect(scopedQuery).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining("j.lease_until>clock_timestamp()"),
    [attempt.jobId, attempt.fence],
  );
  scopedQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [] });
  await denied(completionTarget(attempt, base.organizationId, db), "SCOPE_REVOKED");
  scopedQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [row] });
  await denied(completionTarget(attempt, randomUUID(), db), "SCOPE_REVOKED");
});

it("requires strict UUID string fields and only admitted launcher message properties", async () => {
  for (const value of [
    null,
    [],
    1,
    "fixture",
    {},
    { ...attempt, jobId: [attempt.jobId] },
    { ...attempt, fence: [attempt.fence] },
    { ...attempt, jobId: attempt.jobId.toUpperCase() },
    { ...attempt, fence: "../fixture" },
    { ...attempt, fence: `${attempt.fence}\n` },
    { ...attempt, extra: true },
  ])
    await denied(readAttempt(message(value)), "INVALID_ATTEMPT");
  for (const value of [
    attempt,
    { ...attempt, error: "SANDBOX_FAILED" },
    { ...attempt, imageId: `sha256:${"a".repeat(64)}`, result: { checks: [] } },
  ])
    expect(await successful(readAttempt(message(value)))).toEqual(value);
});

it("rejects malformed encodings and enforces the exact aggregate byte limit", async () => {
  const valid = Buffer.from(JSON.stringify(attempt));
  const exact = Buffer.concat([valid, Buffer.alloc(70000 - valid.length, 32)]);
  expect(await successful(readAttempt(input(exact.subarray(0, 20), exact.subarray(20))))).toEqual(
    attempt,
  );
  await denied(readAttempt(input(exact, Buffer.from(" "))), "INVALID_RESULT");
  await denied(readAttempt(input(Buffer.from("{"))), "INVALID_RESULT");
  await denied(readAttempt(input(Buffer.from([0xff]))), "INVALID_RESULT");
  // Invalid UTF-8 inside an otherwise valid JSON string must not become a
  // replacement character and enter the later result-admission step.
  const malformed = Buffer.concat([
    Buffer.from(JSON.stringify({ ...attempt, error: "" }).slice(0, -2)),
    Buffer.from([0xff]),
    Buffer.from('"}'),
  ]);
  await denied(readAttempt(input(malformed)), "INVALID_RESULT");
  await denied(readAttempt(input("fixture" as unknown as Buffer)), "INVALID_RESULT");
  await denied(readAttempt(input(new Uint8Array(valid) as unknown as Buffer)), "INVALID_RESULT");
});
