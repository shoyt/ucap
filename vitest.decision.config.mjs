// Separate, test-only execution of source-bound decision probes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { instrument } from "./tests/decision-inventory.mjs";

const source = (path) => fileURLToPath(new URL(path, import.meta.url));
const root = source("./");
const input = process.env.UCAP_DECISION_INVENTORY;
assert.ok(input && process.env.UCAP_DECISION_TRACES);
const inventory = JSON.parse(readFileSync(input, "utf8"));
assert.equal(inventory.scope, "js-ts-syntactic-decision-inventory");
assert.equal(inventory.qualifies, false);

export default defineConfig({
  resolve: {
    alias: {
      "@ucap/core": source("./packages/core/src/index.ts"),
      "@ucap/evidence": source("./packages/evidence/src/index.ts"),
      "@ucap/identity": source("./packages/identity/src/index.ts"),
    },
  },
  plugins: [
    {
      name: "ucap-decision-probe",
      enforce: "pre",
      transform(code, id) {
        const path = relative(root, id.split("?")[0]);
        if (!Object.hasOwn(inventory.files, path)) return;
        const record = inventory.files[path];
        assert.equal(
          createHash("sha256").update(code).digest("hex"),
          record.sha256,
          "Decision probe source bytes changed",
        );
        assert.equal(code.length, record.length);
        return { code: instrument(code, path, record.decisions), map: null };
      },
    },
  ],
  test: {
    setupFiles: [source("./tests/decision-trace-setup.mjs")],
  },
});
