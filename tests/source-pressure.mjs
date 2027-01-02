// Actual disposable API peer-budget verification. No external network access.
import assert from "node:assert/strict";
import { request } from "node:http";
import { createPool } from "@ucap/core";

let stage = "input";
const pool = createPool();
try {
  assert.equal(process.env.UCAP_ROLE, "api");
  const token = await new Response(process.stdin).text();
  assert.match(token, /^[a-zA-Z0-9_-]{43}$/);
  // Use two reserved test loopback peers, distinct from health, browser and
  // other prior test traffic. The destination is fixed inside this container.
  function localRequest(peer, method, headers, body) {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          hostname: "127.0.0.1",
          localAddress: peer,
          port: 3000,
          path: "/v1/session",
          method,
          headers,
        },
        (response) => {
          let payload = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            payload += chunk;
            if (payload.length > 4096) outgoing.destroy(Error("Unexpected response size"));
          });
          response.on("error", reject);
          response.on("end", () => resolve({ status: response.statusCode, body: payload }));
        },
      );
      outgoing.on("error", reject);
      outgoing.setTimeout(5000, () => outgoing.destroy(Error("Local request timeout")));
      outgoing.end(body);
    });
  }
  const firstPeer = "127.0.0.2";
  async function activeRead() {
    const response = await localRequest(firstPeer, "GET", { Authorization: `Bearer ${token}` });
    assert.equal(response.status, 200);
    const actor = JSON.parse(response.body);
    assert.equal(typeof actor.sessionId, "string");
    return actor.sessionId;
  }
  async function windows() {
    const {
      rows: [row],
    } = await pool.query("SELECT count(*)::int AS count FROM login_windows");
    return row.count;
  }
  async function attempt(i, expected) {
    // Reserved documentation addresses; the actual socket peer never changes.
    const fake = `192.0.2.${i + 1}`;
    const response = await localRequest(
      firstPeer,
      "POST",
      {
        "Content-Type": "application/json",
        "Content-Length": "2",
        "X-Forwarded-For": fake,
        "X-Real-IP": fake,
        Forwarded: `for=${fake}`,
      },
      "{}",
    );
    assert.equal(response.status, expected);
    const result = JSON.parse(response.body);
    assert.equal(result.code, expected === 400 ? "INVALID_REQUEST" : "RATE_LIMIT");
  }

  stage = "before";
  const session = await activeRead();
  const before = await windows();
  stage = "login-admission";
  for (let i = 0; i < 60; i++) await attempt(i, 400);
  stage = "spoofed-denial";
  await attempt(60, 429);
  await attempt(61, 429);
  stage = "active-session";
  assert.equal(await activeRead(), session);
  assert.equal(await windows(), before);
  stage = "distinct-loopback-peer";
  // Select another actual Linux loopback address, not an HTTP identity header.
  const other = await localRequest(
    "127.0.0.3",
    "POST",
    { "Content-Type": "application/json", "Content-Length": "2" },
    "{}",
  );
  assert.equal(other.status, 400);
  assert.equal(JSON.parse(other.body).code, "INVALID_REQUEST");
  assert.equal(await windows(), before);
  console.log(
    JSON.stringify({
      scope: "disposable-source-pressure",
      qualifies: false,
      loginAdmitted: 60,
      spoofedDenied: 2,
      activeSessionPreserved: true,
      loginWindowsUnchanged: true,
      otherPeerAdmitted: true,
    }),
  );
} catch {
  console.error(`Disposable source pressure refused at ${stage}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
