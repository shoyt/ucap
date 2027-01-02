// Verification-only module hook. Generated into a data URL for a fresh,
// isolated synthetic project. Never imported by the normal application.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = "/opt/ucap";
const OUT = "/tmp/ucap-decision";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const allowed = {
  api: ["apps/api/dist/main.js"],
  worker: ["main", "claim", "finish", "heartbeat", "runner-status", "health"].map(
    (name) => "apps/worker/dist/" + name + ".js",
  ),
};

export function install(instrument) {
  const role = process.env.UCAP_ROLE;
  const entry = process.argv[1] ? resolve(process.argv[1]).slice(ROOT.length + 1) : "";
  if (!Object.hasOwn(allowed, role) || !allowed[role].includes(entry)) return;
  assert.equal(resolve(process.argv[1]), join(ROOT, entry));
  const count = Number(process.env.UCAP_DECISION_PARTS);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 16);
  const parts = Array.from({ length: count }, (_, index) => process.env[`UCAP_DECISION_${index}`]);
  assert.ok(parts.every((part) => part && part.length <= 49152 && /^[A-Za-z0-9+/=]+$/.test(part)));
  const bundled = JSON.parse(
    gunzipSync(Buffer.from(parts.join(""), "base64"), { maxOutputLength: 8 * 1024 * 1024 }),
  );
  const raw = bundled.manifest;
  assert.ok(typeof raw === "string" && Buffer.byteLength(raw) <= 1024 * 1024);
  const manifest = JSON.parse(raw);
  assert.ok(typeof bundled.code === "string" && Buffer.byteLength(bundled.code) <= 4 * 1024 * 1024);
  assert.equal(hash(bundled.code), manifest.codeSha256);
  assert.equal(manifest.reproducible, true);
  const compiledModules = JSON.parse(bundled.code);
  assert.equal(manifest.scope, "test-only-service-decision-build");
  assert.equal(manifest.qualifies, false);
  assert.equal(manifest.nodeVersion, process.version);
  const entries = new Map();
  const definitions = new Map();
  for (const [path, row] of Object.entries(manifest.files)) {
    assert.match(path, /^(apps\/(api|worker)|packages\/[a-z-]+)\/src\/[a-zA-Z0-9_-]+\.ts$/);
    assert.equal(row.dist, path.replace("/src/", "/dist/").replace(/\.ts$/, ".js"));
    assert.ok(!entries.has(row.dist));
    entries.set(row.dist, { path, row });
    for (const decision of row.decisions) {
      definitions.set(path + "\0" + decision.id, decision);
    }
  }
  assert.ok(entries.has(entry));
  const loaded = new Map();
  const observed = new Map();
  Object.defineProperty(globalThis, "__ucapDecisionProbe", {
    value(path, id, mode, value) {
      const key = path + "\0" + id;
      const decision = definitions.get(key);
      assert.ok(decision && decision.mode === mode && loaded.has(path));
      const edge =
        mode === "boolean"
          ? value
            ? "true"
            : "false"
          : value === null || value === undefined
            ? "nullish"
            : "present";
      if (!observed.has(key)) {
        observed.set(key, {
          path,
          id,
          counts: Object.fromEntries(decision.edges.map((e) => [e, 0])),
        });
      }
      const counts = observed.get(key).counts;
      assert.ok(Number.isSafeInteger(++counts[edge]));
      return value;
    },
  });
  registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith("file:///opt/ucap/")) return nextLoad(url, context);
      const dist = fileURLToPath(url).slice(ROOT.length + 1);
      const record = entries.get(dist);
      if (!record) return nextLoad(url, context);
      const { path, row } = record;
      const sourcePath = join(ROOT, path);
      const distPath = join(ROOT, dist);
      for (const file of [sourcePath, distPath]) {
        const stat = lstatSync(file);
        assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1024 * 1024);
      }
      const source = readFileSync(sourcePath, "utf8");
      assert.equal(hash(source), row.sourceSha256);
      assert.equal(source.length, row.sourceLength);
      assert.equal(hash(readFileSync(distPath)), row.ordinarySha256);
      const alternate = instrument(source, path, row.decisions);
      assert.equal(hash(alternate), row.instrumentedSourceSha256);
      const compiled = compiledModules[dist];
      assert.ok(typeof compiled === "string" && Buffer.byteLength(compiled) <= 1024 * 1024);
      assert.equal(hash(compiled), row.compiledSha256);
      loaded.set(path, {
        sourceSha256: row.sourceSha256,
        ordinarySha256: row.ordinarySha256,
        instrumentedSourceSha256: row.instrumentedSourceSha256,
        compiledSha256: row.compiledSha256,
      });
      return { format: "module", source: compiled, shortCircuit: true };
    },
  });
  function capture(kind, exitCode) {
    try {
      assert.ok(loaded.has(entries.get(entry).path), "Missing diagnostic entrypoint");
      const id = randomUUID();
      const row = {
        scope: "disposable-probe-service",
        qualifies: false,
        manifestSha256: hash(raw),
        id,
        role,
        entrypoint: entry,
        kind,
        exitCode,
        loaded: Object.fromEntries(loaded),
        rows: [...observed.values()],
      };
      const payload = JSON.stringify(row);
      assert.ok(Buffer.byteLength(payload) <= 262144);
      mkdirSync(OUT, { recursive: true, mode: 0o700 });
      const dir = lstatSync(OUT);
      assert.ok(dir.isDirectory() && dir.uid === process.getuid() && (dir.mode & 0o777) === 0o700);
      const pending = join(OUT, id + ".pending");
      writeFileSync(pending, payload, { mode: 0o600, flag: "wx" });
      renameSync(pending, join(OUT, id + ".json"));
    } catch {
      // Do not emit raw errors, process arguments, credentials or values.
      console.error("Disposable service decision snapshot refused");
      process.exitCode = 1;
    }
  }
  if (entry === "apps/" + role + "/dist/main.js") {
    process.on("SIGUSR2", () => capture("snapshot", null));
  } else {
    process.once("exit", (code) => capture("exit", code));
  }
}
