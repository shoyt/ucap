// Embedded only by the guarded disposable coverage collector. No host mount.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const entrypoint = process.argv[1];
const entries = new Set([
  "packages/identity/dist/bootstrap.js",
  "packages/identity/dist/recovery-verifier.js",
]);
const root = "/opt/ucap";
const prefix = "file:///opt/ucap/";
const pattern = /^(?:apps\/(?:api|worker)|packages\/[a-z-]+)\/dist\/[a-zA-Z0-9_-]+\.js$/;
const sha = (code) => createHash("sha256").update(code).digest("hex");

try {
  assert.equal(process.argv.length, 2);
  assert.ok(entries.has(entrypoint));
  assert.equal(process.cwd(), root);
  const directory = mkdtempSync(join(tmpdir(), "ucap-oneoff-v8-"));
  try {
    const result = spawnSync(process.execPath, [entrypoint], {
      cwd: root,
      env: { ...process.env, NODE_V8_COVERAGE: directory },
      stdio: ["inherit", "pipe", "pipe"],
      timeout: 30000,
      maxBuffer: 65536,
    });
    assert.ok(!result.error && !result.signal && [0, 1].includes(result.status));
    assert.equal(result.stderr.length, 0);
    let observation;
    if (entrypoint.endsWith("/bootstrap.js")) {
      const row = JSON.parse(result.stdout.toString("utf8"));
      if (result.status === 0) {
        assert.equal(row.event, "identity.bootstrapped");
        observation = { event: "identity.bootstrapped" };
      } else {
        assert.equal(row.event, "identity.bootstrap.failed");
        assert.ok(["ALREADY_BOOTSTRAPPED", "INVALID_REQUEST"].includes(row.code));
        observation = { event: "identity.bootstrap.failed", code: row.code };
      }
    } else if (result.status === 0) {
      const row = JSON.parse(result.stdout.toString("utf8"));
      assert.deepEqual(Object.keys(row).sort(), ["hash", "name", "salt"]);
      assert.equal(row.name, "coverage-reviewer");
      assert.match(row.salt, /^[a-f0-9]{32}$/);
      assert.match(row.hash, /^[a-f0-9]{64}$/);
      observation = { event: "recovery-verifier.valid" };
    } else {
      assert.equal(result.stdout.length, 0);
      observation = { event: "recovery-verifier.denied" };
    }
    // Never retain the original application output (which may contain a verifier).
    result.stdout.fill(0);
    result.stderr.fill(0);
    const paths = readdirSync(directory);
    assert.ok(paths.length === 1 && /^coverage-[0-9]+-[0-9]+-[0-9]+\.json$/.test(paths[0]));
    const file = join(directory, paths[0]);
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024);
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const scripts = {};
    const retained = [];
    for (const { url, functions } of raw.result) {
      if (!url.startsWith(prefix)) continue;
      const path = url.slice(prefix.length);
      if (!pattern.test(path)) continue;
      assert.ok(!Object.hasOwn(scripts, path));
      scripts[path] = sha(readFileSync(join(root, path)));
      retained.push({ url, functions });
    }
    assert.ok(Object.hasOwn(scripts, entrypoint));
    const report = JSON.stringify({
      exitCode: result.status,
      observation,
      scripts,
      result: retained,
    });
    assert.ok(Buffer.byteLength(report) <= 1024 * 1024);
    process.stdout.write(report);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
} catch {
  console.error("Disposable one-off capture refused");
  process.exitCode = 2;
}
