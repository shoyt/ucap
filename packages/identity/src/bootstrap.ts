import { stdin } from "node:process";
import { createPool, log } from "@ucap/core";
import { bootstrap, IdentityError } from "./credentials.js";

async function readCredentials(): Promise<unknown> {
  if (stdin.isTTY || process.argv.length !== 2 || process.env.UCAP_ROLE !== "bootstrap") {
    throw new IdentityError(400, "STDIN_REQUIRED");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 4096) throw new IdentityError(400, "INVALID_REQUEST");
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

try {
  const credentials = await readCredentials();
  const pool = createPool();
  try {
    await bootstrap(pool, credentials);
    log("identity.bootstrapped");
  } finally {
    await pool.end();
  }
} catch (error) {
  log("identity.bootstrap.failed", {
    code: error instanceof IdentityError ? error.code : "BOOTSTRAP_FAILED",
  });
  process.exitCode = 1;
}
