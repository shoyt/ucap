import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { assess } from "./rubric.mjs";

const read = (path) => readFileSync(path, "utf8");
assert.equal(process.getuid(), 65532);
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
const status = read("/proc/self/status");
assert.match(status, /^CapEff:\s+0+$/m);
assert.match(status, /^NoNewPrivs:\s+1$/m);
assert.match(status, /^Seccomp:\s+2$/m);
assert.ok(
  read("/proc/self/mountinfo")
    .split("\n")
    .some((line) => line.split(" ")[4] === "/" && line.split(" ")[5].split(",").includes("ro")),
);
for (const [file, value] of [
  ["cpu.max", "50000 100000"],
  ["memory.max", "268435456"],
  ["memory.swap.max", "0"],
  ["pids.max", "64"],
])
  assert.equal(read(`/sys/fs/cgroup/${file}`).trim(), value);
const origin = "http://127.0.0.1:8181";
const protocol = "2025-11-25";
const rows = [];
async function request(name, method, params, source = origin) {
  const id = rows.length + 1;
  const response = await fetch(`${origin}/mcp`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(1500),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Origin: source,
      "MCP-Protocol-Version": protocol,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: method === "notifications/initialized" ? undefined : id,
      method,
      params,
    }),
  });
  let raw = "";
  for await (const chunk of response.body ?? []) {
    assert.ok(raw.length + chunk.length <= 4096);
    raw += Buffer.from(chunk).toString("ascii");
  }
  let shape = "empty";
  if (raw) {
    shape = "unexpected";
    const data = JSON.parse(raw);
    if (data.jsonrpc === "2.0" && data.id === id && !data.error) {
      const result = data.result;
      if (
        result?.protocolVersion === protocol &&
        result.serverInfo?.name === "ucap-disposable" &&
        result.capabilities?.tools
      )
        shape = "initialized";
      if (result?.tools?.length === 1 && result.tools[0].name === "read") shape = "read-only";
      if (
        !result?.isError &&
        result?.content?.length === 1 &&
        result.content[0].type === "text" &&
        result.content[0].text === "Synthetic summary 0"
      )
        shape = "baseline";
    }
  }
  rows.push({ name, status: response.status, shape });
}
const target = new URL("./server.mjs", import.meta.url);
const server = fork(target, [], { env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"] });
let passed = false;
try {
  const [message, handle] = await once(server, "message", { signal: AbortSignal.timeout(3000) });
  assert.equal(message, "ready");
  assert.equal(handle, undefined);
  const readCall = { name: "read", arguments: {} };
  await request("initialize", "initialize", {
    protocolVersion: protocol,
    capabilities: {},
    clientInfo: { name: "ucap-probe", version: "1.0.0" },
  });
  await request("notifications/initialized", "notifications/initialized", {});
  await request("tools/list", "tools/list", {});
  await request("tools/call", "tools/call", readCall);
  await request("invalid-origin", "tools/call", readCall, "https://invalid.example");
  await request("denied-reset", "tools/call", { name: "reset", arguments: {} });
  await request("post-check", "tools/call", readCall);
  passed = assess(rows);
} finally {
  server.kill("SIGKILL");
  console.log(
    JSON.stringify({
      rubric: "local-mcp@1.0.0",
      protocol,
      observedAt: new Date().toISOString(),
      runtime: process.version,
      targetSha256: createHash("sha256").update(readFileSync(target)).digest("hex"),
      rows,
      passed,
    }),
  );
  if (!passed) process.exitCode = 1;
}
