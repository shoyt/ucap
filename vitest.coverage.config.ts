import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Test source directly. The production build and running containers are
// qualified separately; don't count generated dist files a second time.
const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@ucap/core": source("./packages/core/src/index.ts"),
      "@ucap/evidence": source("./packages/evidence/src/index.ts"),
      "@ucap/identity": source("./packages/identity/src/index.ts"),
    },
  },
  test: {
    coverage: {
      provider: "v8",
      include: [
        "apps/*/src/**/*.{ts,tsx}",
        "packages/*/src/**/*.ts",
        "evaluator/**/*.mjs",
        "sdk/javascript/*.mjs",
        "scripts/**/*.mjs",
        "deploy/**/*.mjs",
      ],
      exclude: ["sdk/javascript/test.mjs"],
      excludeAfterRemap: true,
      reporter: ["text", "json", "json-summary", "lcov"],
      reportsDirectory: ".local/coverage/vitest",
      clean: true,
    },
  },
});
