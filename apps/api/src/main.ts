import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { All, Controller, Module, Req, Res } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createPool, log } from "@ucap/core";
import { Authenticator, IdentityError } from "@ucap/identity";
import { Ajv } from "ajv";
import { default as formats } from "ajv-formats";
import type { Request, Response } from "express";
import { administer } from "./access.js";
import { Problem, Resources } from "./resources.js";

const pool = createPool();
const identity = new Authenticator(pool, process.env.UCAP_LDAP_URL);
const spec = JSON.parse(readFileSync("contracts/openapi.json", "utf8"));
const ajv = new Ajv({ allErrors: false });
formats.default(ajv);
for (const [key, schema] of Object.entries(spec.components.schemas)) {
  ajv.addSchema(schema as object, `#/components/schemas/${key}`);
}
type Input = {
  operationId: string;
  security?: unknown[];
  requestBody?: Content;
  responses: { "200": Content };
  parameters: { schema: object; in: string; name: string }[];
};
type Content = { content: { "application/json": { schema: object } } };
const compile = (media: Content) => ajv.compile(media.content["application/json"].schema);
const routes = Object.entries(spec.paths as Record<string, Record<string, Input>>).flatMap(
  ([path, verbs]) =>
    Object.entries(verbs).map(([method, op]) => ({
      id: op.operationId,
      public: op.security?.length === 0,
      method: method.toUpperCase(),
      pattern: new RegExp(`^${path.replace(/\{\w+\}/g, "([^/]+)")}$`),
      params: op.parameters.map((p) => ({ ...p, check: ajv.compile(p.schema) })),
      body: op.requestBody ? compile(op.requestBody) : null,
      response: compile(op.responses["200"]),
    })),
);
const resources = new Resources(pool, identity);
const rates = new Map<string, { count: number; end: number }>();
function throttle(req: Request) {
  const ip = req.socket.remoteAddress ?? "unknown";
  const now = Date.now();
  let counter = rates.get(ip);
  if (!counter || counter.end <= now) {
    if (rates.size >= 2048) {
      for (const [k, v] of rates) if (v.end <= now) rates.delete(k);
      if (rates.size >= 2048) throw new Problem(429, "RATE_LIMIT");
    }
    counter = { count: 0, end: now + 60000 };
    rates.set(ip, counter);
  }
  if (++counter.count > 180) throw new Problem(429, "RATE_LIMIT");
}
async function read(req: Request, hasBody: boolean): Promise<unknown> {
  if (!hasBody) {
    if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0)
      throw new Problem(400, "BODY_UNEXPECTED");
    return;
  }
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw new Problem(415, "JSON_REQUIRED");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 8192) throw new Problem(413, "LIMIT");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new Problem(400, "BAD_JSON");
  }
}
@Controller()
class HttpApi {
  @All("*path")
  async handle(@Req() req: Request, @Res() res: Response) {
    const correlationId = randomUUID();
    const start = Date.now();
    res.set({
      "Cache-Control": "no-store",
      "X-Correlation-Id": correlationId,
      "X-Content-Type-Options": "nosniff",
    });
    let operation = "unknown";
    try {
      throttle(req);
      const route = routes.find((r) => r.method === req.method && r.pattern.test(req.path));
      if (!route) throw new Problem(404, "NOT_FOUND");
      operation = route.id;
      if (req.url.includes("?") || (req.headersDistinct.authorization?.length ?? 0) > 1)
        throw new Problem(400, "BAD_REQUEST");
      const parts = route.pattern.exec(req.path)?.slice(1) ?? [];
      const params: Record<string, string> = {};
      for (const p of route.params) {
        const v = p.in === "path" ? parts.shift() : req.get(p.name);
        if (!v || !p.check(v)) throw new Problem(400, "BAD_PARAMETER");
        params[p.name] = v;
      }
      const body = await read(req, !!route.body);
      if (route.body && !route.body(body)) throw new Problem(400, "INVALID_REQUEST");
      let result: unknown = { status: "ok" };
      if (operation === "ready") {
        const r = await pool.query(
          "SELECT 1 FROM worker_status WHERE seen_at>now()-interval '12 seconds' LIMIT 1",
        );
        if (!r.rowCount) throw new Problem(503, "NOT_READY");
      }
      if (operation === "login") {
        const input = body as { username: string; password: string; provider?: string };
        result = await identity.login(input.username, input.password, input.provider);
      } else if (!route.public) {
        const actor = await identity.authenticate(req.headers.authorization);
        if (operation === "logout") await identity.revoke(actor);
        else if (operation === "me") result = actor;
        else if (operation.startsWith("admin"))
          result = await administer(pool, actor, operation, params, body, correlationId);
        else result = await resources.handle(operation, actor, params, body, correlationId);
      } else if (!["ready", "live"].includes(operation)) throw new Problem(403, "DENIED");
      if (!route.response(result)) throw new Problem(500, "CONTRACT_VIOLATION");
      res.status(200).json(result);
    } catch (err) {
      const problem =
        err instanceof Problem || err instanceof IdentityError
          ? err
          : new Problem(503, "UNAVAILABLE");
      res.status(problem.statusCode).json({ code: problem.code, correlationId });
    } finally {
      log("http", {
        operation,
        correlationId,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    }
  }
}
@Module({ controllers: [HttpApi] })
class AppModule {}
const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  bodyParser: false,
  logger: false,
  abortOnError: false,
});
app.getHttpAdapter().getInstance().disable("x-powered-by");
app.use((_req: Request, res: Response, next: () => void) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  next();
});
app.useStaticAssets("apps/web/dist", { redirect: false });
const server = await app.listen(3000, "0.0.0.0");
server.requestTimeout = 10000;
server.headersTimeout = 8000;
for (const sig of ["SIGTERM", "SIGINT"])
  process.once(sig, async () => {
    await app.close();
    await pool.end();
  });
