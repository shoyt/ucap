import "reflect-metadata";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import type { Request, Response } from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IdentityError } from "../packages/identity/src/credentials.js";

const adapters = vi.hoisted(() => ({
  create: vi.fn(),
  pool: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  auth: vi.fn(),
  login: vi.fn(),
  authenticate: vi.fn(),
  revoke: vi.fn(),
  resources: vi.fn(),
  resource: vi.fn(),
  admin: vi.fn(),
  log: vi.fn(),
  contract: undefined as string | undefined,
}));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const read = fs.readFileSync as (...args: unknown[]) => unknown;
  return {
    ...fs,
    readFileSync: (...args: unknown[]) =>
      args[0] === "contracts/openapi.json" && args[1] === "utf8" && adapters.contract !== undefined
        ? adapters.contract
        : read(...args),
  };
});
vi.mock("@nestjs/core", () => ({ NestFactory: { create: adapters.create } }));
vi.mock("@ucap/core", () => ({ createPool: adapters.pool, log: adapters.log }));
vi.mock("@ucap/identity", () => ({
  Authenticator: class {
    login = adapters.login;
    authenticate = adapters.authenticate;
    revoke = adapters.revoke;
    constructor(...args: unknown[]) {
      adapters.auth(...args);
    }
  },
  IdentityError,
}));
vi.mock("../apps/api/src/access.js", () => ({ administer: adapters.admin }));
vi.mock("../apps/api/src/resources.js", () => ({
  Resources: class {
    handle = adapters.resource;
    constructor(...args: unknown[]) {
      adapters.resources(...args);
    }
  },
}));

const ids = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
];
const principal = { organizationId: ids[0], userId: ids[1], sessionId: ids[2] };
const session = { token: "x".repeat(43), expiresAt: "2027-01-01T00:15:00Z" };
const login = { username: "fixture.admin", password: "synthetic password" };
const bearer = "Bearer synthetic fixture credential";
const idempotency = ids[3];
const pool = { query: adapters.query, end: adapters.end };
const ok = { status: "ok" };
const workerProbe = "SELECT 1 FROM worker_status WHERE seen_at>now()-interval '12 seconds' LIMIT 1";
const runnerProbe =
  "SELECT 1 FROM runner_status WHERE state IN ('ready','busy') AND seen_at>now()-interval '30 seconds' LIMIT 1";

beforeEach(() => {
  vi.resetAllMocks();
  adapters.contract = undefined;
  adapters.pool.mockReturnValue(pool);
  adapters.query.mockResolvedValue({ rowCount: 1 });
  adapters.login.mockResolvedValue(session);
  adapters.authenticate.mockResolvedValue(principal);
  adapters.revoke.mockResolvedValue(undefined);
  adapters.admin.mockResolvedValue({ id: ids[3], version: 1, replayed: false });
  adapters.resource.mockResolvedValue({ assets: [], truncated: false });
});
afterEach(() => vi.restoreAllMocks());

type Result = {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
};
function response() {
  const result: Result = { statusCode: 200, headers: {}, body: undefined };
  const res = {
    get statusCode() {
      return result.statusCode;
    },
    set(headers: Record<string, string>) {
      Object.assign(result.headers, headers);
      return res;
    },
    status(code: number) {
      result.statusCode = code;
      return res;
    },
    json(body: unknown) {
      result.body = body;
      return res;
    },
  };
  return { result, res: res as unknown as Response };
}
type RequestInput = {
  method?: string;
  path?: string;
  body?: unknown;
  raw?: Buffer;
  headers?: Record<string, string>;
  duplicate?: string;
  peer?: string;
  noPeer?: boolean;
  url?: string;
};
function request(input: RequestInput) {
  const path = input.path ?? "/v1/health";
  const content =
    input.raw ?? (input.body === undefined ? undefined : Buffer.from(JSON.stringify(input.body)));
  const headers = {
    ...(input.body !== undefined ? { "content-type": "application/json" } : {}),
    ...input.headers,
  };
  const distinct = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key, [value]]),
  );
  if (input.duplicate) distinct[input.duplicate] = ["one", "two"];
  return Object.assign(Readable.from(content ? [content] : []), {
    method: input.method ?? "GET",
    path,
    url: input.url ?? path,
    headers,
    headersDistinct: distinct,
    socket: { remoteAddress: input.noPeer ? undefined : (input.peer ?? "127.0.0.1") },
    get: (name: string) => headers[name.toLowerCase() as keyof typeof headers],
  }) as unknown as Request;
}

async function boot() {
  const server = { requestTimeout: 0, headersTimeout: 0 };
  const disable = vi.fn();
  const use = vi.fn();
  const useStaticAssets = vi.fn();
  const listen = vi.fn().mockResolvedValue(server);
  const close = vi.fn().mockResolvedValue(undefined);
  adapters.create.mockResolvedValue({
    getHttpAdapter: () => ({ getInstance: () => ({ disable }) }),
    use,
    useStaticAssets,
    listen,
    close,
  });
  // Do not start a network listener or change the process's real signal handlers.
  const signals = new Map<string, () => Promise<void>>();
  const original = process.once.bind(process);
  const signalSpy = vi.spyOn(process, "once").mockImplementation((event, callback) => {
    if (event === "SIGINT" || event === "SIGTERM") {
      signals.set(event, callback as () => Promise<void>);
      return process;
    }
    return original(event, callback);
  });
  vi.resetModules();
  const [load] = await Promise.allSettled([import("../apps/api/src/main.js")]);
  signalSpy.mockRestore();
  expect(load.status).toBe("fulfilled");
  const [module, options] = adapters.create.mock.calls[0] ?? [];
  expect(options).toEqual({ bodyParser: false, logger: false, abortOnError: false });
  const controllers = Reflect.getMetadata("controllers", module) as [
    new () => { handle(req: Request, res: Response): Promise<void> },
  ];
  expect(controllers).toHaveLength(1);
  const controller = new controllers[0]();
  async function send(input: RequestInput = {}) {
    const { result, res } = response();
    const [outcome] = await Promise.allSettled([controller.handle(request(input), res)]);
    expect(outcome.status).toBe("fulfilled");
    const id = result.headers["X-Correlation-Id"];
    expect(id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(result.headers).toEqual({
      "Cache-Control": "no-store",
      "X-Correlation-Id": id,
      "X-Content-Type-Options": "nosniff",
    });
    expect(adapters.log).toHaveBeenLastCalledWith("http", {
      operation: expect.any(String),
      correlationId: id,
      status: result.statusCode,
      durationMs: expect.any(Number),
    });
    return result;
  }
  return { send, server, disable, use, useStaticAssets, listen, signals, close };
}

function denied(result: Result, status: number, code: string, operation: string) {
  expect(result.statusCode).toBe(status);
  expect(result.body).toEqual({ code, correlationId: result.headers["X-Correlation-Id"] });
  expect(adapters.log).toHaveBeenLastCalledWith("http", {
    operation,
    correlationId: result.headers["X-Correlation-Id"],
    status,
    durationMs: expect.any(Number),
  });
}

it("configures the real HTTP controller with bounded listener and security headers", async () => {
  const app = await boot();
  expect(adapters.pool).toHaveBeenCalledTimes(1);
  expect(adapters.auth).toHaveBeenCalledWith(pool, process.env.UCAP_LDAP_URL);
  expect(adapters.resources.mock.calls[0]?.[0]).toBe(pool);
  expect(app.disable.mock.calls).toEqual([["x-powered-by"]]);
  expect(app.useStaticAssets.mock.calls).toEqual([["apps/web/dist", { redirect: false }]]);
  expect(app.listen.mock.calls).toEqual([[3000, "0.0.0.0"]]);
  expect(app.server).toEqual({ requestTimeout: 10000, headersTimeout: 8000 });
  expect([...app.signals.keys()]).toEqual(["SIGTERM", "SIGINT"]);
  expect(app.use).toHaveBeenCalledTimes(1);
  const { result, res } = response();
  const next = vi.fn();
  app.use.mock.calls[0]?.[0](request({}), res, next);
  expect(result.headers).toEqual({
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  expect(next).toHaveBeenCalledTimes(1);
  for (const signal of app.signals.values()) await signal();
  expect(app.close).toHaveBeenCalledTimes(2);
  expect(adapters.end).toHaveBeenCalledTimes(2);
  expect(app.close.mock.invocationCallOrder[0]).toBeLessThan(
    adapters.end.mock.invocationCallOrder[0] ?? -1,
  );
});

it("checks both real readiness queries and does not require a session for public health", async () => {
  const app = await boot();
  expect((await app.send()).body).toEqual(ok);
  expect(adapters.query).not.toHaveBeenCalled();
  expect((await app.send({ path: "/v1/ready" })).body).toEqual(ok);
  expect(adapters.query.mock.calls).toEqual([[workerProbe]]);
  adapters.query.mockClear();
  expect((await app.send({ path: "/v1/runner-ready" })).body).toEqual(ok);
  expect(adapters.query.mock.calls).toEqual([[workerProbe], [runnerProbe]]);
  adapters.query.mockClear();
  adapters.query.mockResolvedValueOnce({ rowCount: 0 });
  denied(await app.send({ path: "/v1/runner-ready" }), 503, "NOT_READY", "runnerReady");
  expect(adapters.query.mock.calls).toEqual([[workerProbe]]);
  adapters.query.mockClear();
  adapters.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
  denied(await app.send({ path: "/v1/runner-ready" }), 503, "RUNNER_NOT_READY", "runnerReady");
  expect(adapters.query.mock.calls).toEqual([[workerProbe], [runnerProbe]]);
  adapters.query.mockResolvedValueOnce({ rowCount: 0 });
  denied(await app.send({ path: "/v1/ready" }), 503, "NOT_READY", "ready");
  expect(adapters.authenticate).not.toHaveBeenCalled();
  expect(adapters.resource).not.toHaveBeenCalled();
});

it("enforces real OpenAPI request shapes and sends the exact credentials only to login", async () => {
  const app = await boot();
  for (const provider of [undefined, "local", "ldap"]) {
    const result = await app.send({
      path: "/v1/session",
      method: "POST",
      body: { ...login, provider },
    });
    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual(session);
    expect(adapters.login).toHaveBeenLastCalledWith(login.username, login.password, provider);
  }
  adapters.login.mockClear();
  for (const invalid of [
    {},
    { ...login, extra: true },
    { ...login, provider: "other" },
    { ...login, username: "a" },
    { ...login, password: "" },
  ]) {
    denied(
      await app.send({ path: "/v1/session", method: "POST", body: invalid }),
      400,
      "INVALID_REQUEST",
      "login",
    );
  }
  denied(
    await app.send({ path: "/v1/session", method: "POST", raw: Buffer.from("{}") }),
    415,
    "JSON_REQUIRED",
    "login",
  );
  denied(
    await app.send({
      path: "/v1/session",
      method: "POST",
      raw: Buffer.from('{"username":"one","username":"two"}'),
      headers: { "content-type": "application/json" },
    }),
    400,
    "BAD_JSON",
    "login",
  );
  expect(adapters.login).not.toHaveBeenCalled();
  expect(adapters.authenticate).not.toHaveBeenCalled();
});

it("rejects unknown operations ambiguous headers invalid path and idempotency parameters before dispatch", async () => {
  const app = await boot();
  denied(await app.send({ path: "/v1/health", method: "POST" }), 404, "NOT_FOUND", "unknown");
  denied(await app.send({ path: "/v1/health/extra" }), 404, "NOT_FOUND", "unknown");
  denied(
    await app.send({ path: "/v1/health", url: "/v1/health?token=x" }),
    400,
    "BAD_REQUEST",
    "live",
  );
  denied(
    await app.send({ path: "/v1/session", duplicate: "authorization" }),
    400,
    "BAD_REQUEST",
    "me",
  );
  denied(await app.send({ path: "/v1/assets/broken" }), 400, "BAD_PARAMETER", "asset");
  denied(await app.send({ path: "/v1/assets/" }), 404, "NOT_FOUND", "unknown");
  for (const headers of [{}, { "idempotency-key": "bad" }]) {
    denied(
      await app.send({
        path: "/v1/admin/teams",
        method: "POST",
        body: { name: "Fixture Team", memberIds: [], grants: [] },
        headers,
      }),
      400,
      "BAD_PARAMETER",
      "adminCreateTeam",
    );
  }
  denied(
    await app.send({ path: "/v1/assets", headers: { "content-length": "1" } }),
    400,
    "BODY_UNEXPECTED",
    "assetRegistry",
  );
  expect(adapters.authenticate).not.toHaveBeenCalled();
  expect(adapters.resource).not.toHaveBeenCalled();
  expect(adapters.admin).not.toHaveBeenCalled();
});

it("binds authenticated operations and parameters to their exact actor and adapter", async () => {
  const app = await boot();
  const headers = { authorization: bearer };
  expect((await app.send({ path: "/v1/session", headers })).body).toEqual(principal);
  expect(adapters.authenticate).toHaveBeenLastCalledWith(bearer);
  expect((await app.send({ path: "/v1/session", headers, method: "DELETE" })).body).toEqual(ok);
  expect(adapters.revoke.mock.calls).toEqual([[principal]]);
  const team = {
    name: "Fixture Team",
    memberIds: [ids[1]],
    grants: [{ roleId: ids[1], assetId: ids[2] }],
  };
  const created = await app.send({
    path: "/v1/admin/teams",
    headers: { ...headers, "idempotency-key": idempotency },
    method: "POST",
    body: team,
  });
  expect(created.body).toEqual({ id: ids[3], version: 1, replayed: false });
  expect(adapters.admin.mock.calls).toEqual([
    [
      pool,
      principal,
      "adminCreateTeam",
      { "Idempotency-Key": idempotency },
      team,
      created.headers["X-Correlation-Id"],
    ],
  ]);
  const asset = {
    assetId: ids[1],
    name: "Fixture",
    fixture: "good",
    snapshotDigest: "a".repeat(64),
  };
  adapters.resource.mockResolvedValueOnce(asset);
  const found = await app.send({ path: `/v1/assets/${ids[1]}`, headers });
  expect(found.body).toEqual(asset);
  expect(adapters.resource).toHaveBeenLastCalledWith(
    "asset",
    principal,
    { assetId: ids[1] },
    undefined,
    found.headers["X-Correlation-Id"],
  );
  // A stale-contract request must not reach the resource or implicitly overwrite.
  denied(
    await app.send({
      path: `/v1/assessments/${ids[2]}/cancel`,
      method: "POST",
      headers,
      body: { expectedVersion: 1 },
    }),
    400,
    "INVALID_REQUEST",
    "cancel",
  );
  const { Problem } = await import("../apps/api/src/problem.js");
  adapters.resource.mockRejectedValueOnce(new Problem(409, "CONFLICT"));
  const conflict = await app.send({
    path: `/v1/assessments/${ids[2]}/cancel`,
    method: "POST",
    headers,
    body: { version: 1 },
  });
  denied(conflict, 409, "CONFLICT", "cancel");
  expect(adapters.resource).toHaveBeenLastCalledWith(
    "cancel",
    principal,
    { assessmentId: ids[2] },
    { version: 1 },
    conflict.headers["X-Correlation-Id"],
  );
  expect(adapters.authenticate.mock.calls.every(([value]) => value === bearer)).toBe(true);
});

it("withholds malformed adapter replies and redacts unknown errors without bypassing authorization", async () => {
  const app = await boot();
  adapters.authenticate.mockRejectedValueOnce(new IdentityError(401, "UNAUTHORIZED"));
  denied(await app.send({ path: "/v1/assets" }), 401, "UNAUTHORIZED", "assetRegistry");
  expect(adapters.resource).not.toHaveBeenCalled();
  adapters.resource.mockResolvedValueOnce({ assets: [], truncated: false, private: "sensitive" });
  denied(await app.send({ path: "/v1/assets" }), 500, "CONTRACT_VIOLATION", "assetRegistry");
  adapters.resource.mockRejectedValueOnce(Error("private database detail"));
  denied(await app.send({ path: "/v1/assets" }), 503, "UNAVAILABLE", "assetRegistry");
  adapters.login.mockResolvedValueOnce({ ...session, token: "short" });
  denied(
    await app.send({ method: "POST", path: "/v1/session", body: login }),
    500,
    "CONTRACT_VIOLATION",
    "login",
  );
  const rotate = {
    method: "POST",
    path: `/v1/admin/service-accounts/${ids[3]}/credentials`,
    headers: { authorization: bearer, "idempotency-key": idempotency },
    body: { version: 1, days: 1 },
  };
  const base = { id: ids[3], version: 2, replayed: false };
  const fresh = { ...base, ...session };
  const replay = { ...base, replayed: true };
  for (const valid of [fresh, replay]) {
    adapters.admin.mockResolvedValueOnce(valid);
    const accepted = await app.send(rotate);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.body).toEqual(valid);
  }
  for (const invalid of [base, { ...fresh, replayed: true }, { ...fresh, token: "private" }]) {
    adapters.admin.mockResolvedValueOnce(invalid);
    denied(await app.send(rotate), 500, "CONTRACT_VIOLATION", "adminRotate");
  }
  adapters.admin.mockResolvedValueOnce(fresh);
  denied(
    await app.send({
      method: "POST",
      path: "/v1/admin/roles",
      headers: rotate.headers,
      body: { name: "Reviewers", permissions: [] },
    }),
    500,
    "CONTRACT_VIOLATION",
    "adminCreateRole",
  );
  expect(JSON.stringify(adapters.log.mock.calls)).not.toMatch(
    /password|private|sensitive|Bearer|token/,
  );
});

it("uses the actual socket peer and separates login from ordinary API admissions", async () => {
  const app = await boot();
  const peer = "192.0.2.1";
  for (let i = 0; i < 60; i++) {
    const result = await app.send({
      path: "/v1/session",
      method: "POST",
      body: login,
      peer,
      headers: { "x-forwarded-for": `198.51.100.${i}` },
    });
    expect(result.statusCode).toBe(200);
  }
  denied(
    await app.send({
      method: "POST",
      path: "/v1/session",
      body: login,
      peer,
      headers: { "x-forwarded-for": "203.0.113.1" },
    }),
    429,
    "RATE_LIMIT",
    "unknown",
  );
  expect(adapters.login).toHaveBeenCalledTimes(60);
  for (let i = 0; i < 180; i++) expect((await app.send({ peer })).statusCode).toBe(200);
  denied(await app.send({ peer }), 429, "RATE_LIMIT", "unknown");
  expect((await app.send({ peer: "192.0.2.2" })).statusCode).toBe(200);
});

it("fails closed for a newly declared public operation without a handler", async () => {
  const contract = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
  // This is a deliberately altered in-memory contract, not a new production route.
  contract.paths["/v1/unlisted-synthetic"] = {
    get: { ...contract.paths["/v1/health"].get, operationId: "unlistedSynthetic" },
  };
  adapters.contract = JSON.stringify(contract);
  const app = await boot();
  denied(await app.send({ path: "/v1/unlisted-synthetic" }), 403, "DENIED", "unlistedSynthetic");
  expect(adapters.authenticate).not.toHaveBeenCalled();
  expect(adapters.resource).not.toHaveBeenCalled();
  expect(adapters.admin).not.toHaveBeenCalled();
});
