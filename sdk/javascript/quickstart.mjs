// Disposable CI only. Read a local login from stdin. Never include credentials in argv.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Ucap, UcapError } from "./index.mjs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const local = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/v1$/;

function resourceId(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    typeof value.id !== "string" ||
    !uuid.test(value.id)
  )
    throw Error("Invalid resource receipt");
  return value.id;
}

export async function runQuickstart(args, stdin, output = console) {
  const [baseUrl, operation, id, key, ...extra] = args;
  const port = typeof baseUrl === "string" ? local.exec(baseUrl)?.[1] : undefined;
  if (!port || Number(port) > 65535 || extra.length) throw Error("Invalid arguments");
  const submit = operation === "submit" && id === "--authorize-read-only";
  const gate = operation === "gate" && typeof id === "string" && uuid.test(id);
  if (!submit && !gate) throw Error("Expected submit or gate");
  if (gate && key !== undefined) throw Error("Unexpected gate argument");
  const keys = submit ? (key?.split(",") ?? [randomUUID(), randomUUID()]) : [];
  if (
    submit &&
    (keys.length !== 2 || !keys.every((value) => uuid.test(value)) || keys[0] === keys[1])
  )
    throw Error("Invalid request IDs");
  if (stdin.isTTY) throw Error("STDIN_REQUIRED");
  const chunks = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 8192) throw Error("LIMIT");
    chunks.push(chunk);
  }
  const credentials = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  if (
    !credentials ||
    typeof credentials !== "object" ||
    Array.isArray(credentials) ||
    Object.keys(credentials).some(
      (field) => !["username", "password", "provider"].includes(field),
    ) ||
    (credentials.provider !== undefined && credentials.provider !== "local") ||
    typeof credentials.username !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}$/.test(credentials.username) ||
    typeof credentials.password !== "string" ||
    credentials.password.length < 1 ||
    credentials.password.length > 128
  )
    throw Error("Invalid local credentials");

  const client = await Ucap.login({ baseUrl }, credentials);
  let result;
  let exit = 0;
  try {
    if (submit) {
      const [register, start] = keys;
      output.error(`Registration and start request IDs ${register},${start}`);
      const assetId = resourceId(
        await client.register(
          { name: "SDK smoke", fixture: "good", authorizeReadOnly: true },
          { key: register },
        ),
      );
      const assessmentId = resourceId(await client.start(assetId, { key: start }));
      result = { assetId, assessmentId };
    } else {
      const job = await client.wait(id);
      if (job.status !== "completed" || !job.report) throw Error("No completed assessment");
      const evidence = await client.evidence(job.report.evidenceId);
      const manifest = job.report.manifest;
      const passed =
        job.report.gate === "pass" &&
        job.assessmentId === id &&
        typeof job.assetId === "string" &&
        uuid.test(job.assetId) &&
        manifest?.assessmentId === id &&
        manifest.assetId === job.assetId &&
        evidence.evidenceId === job.report.evidenceId &&
        isDeepStrictEqual(evidence.manifest, manifest);
      if (!Array.isArray(job.report.findings)) throw Error("Missing findings");
      result = { assessmentId: id, passed, findings: job.report.findings.length };
      if (!passed) exit = 1;
    }
  } finally {
    await client.logout();
  }
  // Do not publish a successful receipt or gate if session cleanup failed.
  output.log(JSON.stringify(result));
  return exit;
}

if (import.meta.main) {
  try {
    process.exitCode = await runQuickstart(process.argv.slice(2), process.stdin);
  } catch (error) {
    console.error(
      error instanceof UcapError
        ? `UCAP ${error.status} ${error.code} ${error.correlationId ?? ""}`
        : "UCAP check incomplete",
    );
    process.exitCode = 2;
  }
}
