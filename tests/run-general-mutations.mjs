// Actual partial general mutation execution on fixed, pure, synthetic unit suites.
// The full source inventory stays in the denominator; unexecuted entries earn no credit.
import assert from "node:assert/strict";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, parseSource, replaceSite } from "./general-mutation-inventory.mjs";
import { runBounded } from "./general-mutation-process.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const targets = {
  "packages/identity/src/credentials.ts": {
    dependencies: [],
    suite: "tests/credential-invariants.test.ts",
  },
  "apps/web/src/client.ts": {
    dependencies: [],
    suite: "tests/web-client.test.ts",
  },
  "apps/api/src/source-admission.ts": {
    dependencies: [],
    suite: "tests/source-admission.test.ts",
  },
  "packages/core/src/guidance.ts": {
    dependencies: [
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/guidance-invariants.test.ts",
  },
  "apps/api/src/request.ts": {
    dependencies: ["apps/api/src/problem.ts"],
    suite: "tests/request.test.ts",
  },
  "packages/identity/src/input.ts": {
    dependencies: ["packages/identity/src/credentials.ts"],
    suite: "tests/credential-input.test.ts",
  },
  "packages/core/src/profile.ts": {
    dependencies: ["contracts/fixtures.json", "contracts/repository-sources.json"],
    suite: "tests/profile-invariants.test.ts",
  },
  "packages/core/src/ci-event.ts": {
    dependencies: [],
    suite: "tests/ci-event-invariants.test.ts",
  },
  "packages/evidence/src/envelope.ts": {
    dependencies: [],
    suite: "tests/evidence-envelope-invariants.test.ts",
  },
  "packages/evidence/src/files.ts": {
    dependencies: ["packages/evidence/src/envelope.ts"],
    suite: "tests/evidence-files.test.ts",
  },
  "packages/core/src/jobs.ts": {
    dependencies: ["packages/identity/src/login-budget.ts"],
    suite: "tests/database-adapters.test.ts",
  },
  "evaluator/config.mjs": {
    dependencies: [
      "tests/fixtures/ai-bad/agent.json",
      "tests/fixtures/ai-bad/mcp.json",
      "tests/fixtures/ai-bad/skill.json",
      "tests/fixtures/ai-good/agent.json",
      "tests/fixtures/ai-good/mcp.json",
      "tests/fixtures/ai-good/skill.json",
    ],
    suite: "tests/config.test.mjs",
  },
  "evaluator/static.mjs": {
    dependencies: [
      "evaluator/config.mjs",
      "evaluator/Dockerfile",
      "evaluator/.dockerignore",
      "tests/fixtures/bad/Dockerfile",
      "tests/fixtures/bad/package-lock.json",
      "tests/fixtures/bad/package.json",
      "tests/fixtures/contradictory/Dockerfile",
      "tests/fixtures/contradictory/package-lock.json",
      "tests/fixtures/contradictory/package.json",
      "tests/fixtures/good/Dockerfile",
      "tests/fixtures/good/package-lock.json",
      "tests/fixtures/good/package.json",
      "tests/fixtures/incomplete/package.json",
      "tests/fixtures/unsupported/Dockerfile",
      "tests/fixtures/unsupported/package-lock.json",
      "tests/fixtures/unsupported/package.json",
    ],
    suite: "tests/static.test.mjs",
  },
  "apps/api/src/access.ts": {
    dependencies: ["apps/api/src/problem.ts"],
    suite: "tests/access-adapter.test.ts",
  },
  "apps/api/src/resources.ts": {
    dependencies: [
      "apps/api/src/problem.ts",
      "packages/core/src/index.ts",
      "packages/core/src/ci-event.ts",
      "packages/core/src/profile.ts",
      "packages/core/src/jobs.ts",
      "packages/core/src/guidance.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/resources-adapter.test.ts",
  },
  "packages/identity/src/index.ts": {
    dependencies: [
      "packages/identity/src/credentials.ts",
      "packages/identity/src/login-budget.ts",
      "packages/identity/src/directory.ts",
    ],
    suite: "tests/authenticator-adapter.test.ts",
  },
  "sdk/javascript/index.mjs": {
    dependencies: [],
    suite: "tests/sdk-client-invariants.test.mjs",
  },
  "packages/evidence/src/index.ts": {
    dependencies: ["packages/evidence/src/envelope.ts", "packages/evidence/src/files.ts"],
    suite: "tests/evidence-store-invariants.test.ts",
  },
  "apps/worker/src/dispatch.ts": {
    dependencies: [
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/worker-dispatch-invariants.test.ts",
  },
  "apps/worker/src/finish.ts": {
    dependencies: [
      "apps/worker/src/dispatch.ts",
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/worker-finish-invariants.test.ts",
  },
  "packages/identity/src/directory.ts": {
    dependencies: ["packages/identity/src/credentials.ts", "packages/identity/src/login-budget.ts"],
    suite: "tests/directory-adapter-invariants.test.ts",
  },
  "apps/worker/src/runner-status.ts": {
    dependencies: [],
    suite: "tests/runner-status-invariants.test.ts",
  },
  "apps/worker/src/rotation.ts": {
    dependencies: [],
    suite: "tests/worker-rotation-invariants.test.ts",
  },
  "apps/api/src/main.ts": {
    dependencies: [
      "apps/api/src/access.ts",
      "apps/api/src/problem.ts",
      "apps/api/src/request.ts",
      "apps/api/src/resources.ts",
      "apps/api/src/source-admission.ts",
      "contracts/openapi.json",
      "packages/identity/src/credentials.ts",
      "tsconfig.base.json",
      "apps/api/tsconfig.json",
      "packages/core/tsconfig.json",
      "packages/identity/tsconfig.json",
      "packages/evidence/tsconfig.json",
    ],
    suite: "tests/http-boundary.test.ts",
  },
  "apps/worker/src/claim.ts": {
    dependencies: ["apps/worker/src/dispatch.ts", "tests/worker-command-probe.ts"],
    suite: "tests/worker-claim-invariants.test.ts",
  },
  "apps/worker/src/health.ts": {
    dependencies: ["tests/worker-command-probe.ts"],
    suite: "tests/worker-health-invariants.test.ts",
  },
  "apps/worker/src/main.ts": {
    dependencies: ["apps/worker/src/rotation.ts", "tests/worker-command-probe.ts"],
    suite: "tests/worker-resident-invariants.test.ts",
  },
  "deploy/provision.mjs": {
    dependencies: [],
    suite: "tests/provision-invariants.test.mjs",
  },
  "packages/core/src/index.ts": {
    dependencies: [
      "packages/core/src/ci-event.ts",
      "packages/core/src/guidance.ts",
      "packages/core/src/jobs.ts",
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/core-pool-invariants.test.ts",
  },
  "sdk/javascript/quickstart.mjs": {
    dependencies: ["sdk/javascript/index.mjs"],
    suite: "tests/sdk-quickstart-invariants.test.mjs",
  },
};
const [, , inventoryPath, output] = process.argv;
assert.equal(process.argv.length, 4);
const raw = readFileSync(inventoryPath);
const inventory = JSON.parse(raw);
assert.equal(inventory.scope, "partial-js-ts-general-mutation-operator-inventory");
assert.equal(inventory.qualifies, false);
async function runTarget([source, { dependencies, suite }]) {
  let attempted = 0;
  let completed = 0;
  let detected = 0;
  const record = inventory.files[source];
  // The larger resource router has its own explicit finite bound. Do not
  // truncate its inventory or credit unexecuted mutants.
  const maximum = source === "apps/api/src/resources.ts" ? 256 : 160;
  assert.ok(record?.mutants.length > 0 && record.mutants.length <= maximum);
  const original = readFileSync(join(root, source), "utf8");
  assert.equal(digest(original), record.sha256);
  const workspace = mkdtempSync(join(tmpdir(), "ucap-general-mutants-"));
  let phase = "workspace-materials";
  try {
    for (const path of [source, ...dependencies, suite]) {
      mkdirSync(dirname(join(workspace, path)), { recursive: true });
      copyFileSync(join(root, path), join(workspace, path));
    }
    symlinkSync(join(root, "node_modules"), join(workspace, "node_modules"), "dir");
    writeFileSync(join(workspace, "package.json"), '{"private":true,"type":"module"}\n');
    const config = join(workspace, "vitest.config.mjs");
    writeFileSync(config, 'export default { cacheDir: "./cache" };\n');
    const home = join(workspace, "home");
    mkdirSync(home);
    async function run(code) {
      writeFileSync(join(workspace, source), code);
      const reportPath = join(workspace, "result.json");
      rmSync(reportPath, { force: true });
      phase = "child-process";
      const result = await runBounded(
        process.execPath,
        [
          join(root, "node_modules/vitest/vitest.mjs"),
          "run",
          "--root",
          workspace,
          "--config",
          config,
          suite,
          "--maxWorkers=1",
          "--reporter=json",
          "--outputFile.json",
          reportPath,
        ],
        {
          cwd: workspace,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            TMPDIR: home,
            LANG: "C.UTF-8",
            TZ: "UTC",
            CI: "1",
          },
          timeout: 30000,
          outputLimit: 1024 * 1024,
        },
      );
      phase = result.refused ? "child-refused" : "child-exit-status";
      assert.ok(!result.refused && !result.signal && [0, 1].includes(result.status));
      phase = "report-file";
      const stat = lstatSync(reportPath);
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 2 * 1024 * 1024);
      phase = "report-structure";
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      assert.equal(report.testResults.length, 1);
      assert.equal(report.numPendingTests, 0);
      assert.equal(report.numTodoTests, 0);
      const tests = report.testResults[0].assertionResults;
      assert.equal(tests.length, report.numTotalTests);
      assert.equal(new Set(tests.map((test) => test.title)).size, tests.length);
      assert.ok(tests.every((test) => ["passed", "failed"].includes(test.status)));
      const failed = tests.filter((test) => test.status === "failed");
      assert.equal(report.numFailedTests, failed.length);
      assert.equal(report.numPassedTests, tests.length - failed.length);
      assert.equal(result.status, failed.length ? 1 : 0);
      assert.equal(report.success, failed.length === 0);
      return {
        titles: tests.map((test) => test.title).sort(),
        failedTests: failed.map((test) => test.title).sort(),
        assertionFailedTests: failed
          .filter((test) =>
            test.failureMessages.some(
              (message) =>
                message.includes(join(workspace, suite)) &&
                (message.startsWith("AssertionError:") ||
                  (message.startsWith("Error: promise resolved ") &&
                    message.includes("instead of rejecting") &&
                    message.includes("Assertion.__VITEST_REJECTS__"))),
            ),
          )
          .map((test) => test.title)
          .sort(),
        exitCode: result.status,
      };
    }
    const baseline = await run(original);
    phase = "baseline-assertions";
    assert.ok(baseline.exitCode === 0 && baseline.titles.length > 0);
    const outcomes = [];
    for (const row of record.mutants) {
      const changed = replaceSite(original, row.sites[0]);
      assert.equal(digest(changed), row.mutatedSha256);
      let outcome = {
        id: row.id,
        result: "syntax-invalid",
        exitCode: null,
        failedTests: [],
        assertionFailedTests: [],
      };
      try {
        parseSource(source, changed);
      } catch {
        outcomes.push(outcome);
        continue;
      }
      attempted++;
      try {
        const result = await run(changed);
        assert.deepEqual(result.titles, baseline.titles);
        completed++;
        const { failedTests, assertionFailedTests, exitCode } = result;
        const classification =
          exitCode === 0
            ? "survived"
            : assertionFailedTests.length > 0
              ? "behavior-detected"
              : "non-assertion-failure";
        outcome = {
          id: row.id,
          result: classification,
          exitCode,
          failedTests,
          assertionFailedTests,
        };
        if (classification === "behavior-detected") detected++;
      } catch {
        outcome.result = "infrastructure-error";
      }
      outcomes.push(outcome);
    }
    const report = {
      materials: Object.fromEntries(
        [source, ...dependencies, suite].map((path) => [
          path,
          digest(readFileSync(join(root, path))),
        ]),
      ),
      baseline: { exitCode: 0, tests: baseline.titles },
      outcomes,
    };
    return { source, report, attempted, completed, detected };
  } catch {
    // Only the fixed target and a fixed stage label cross the process boundary.
    console.log("General target refused:", JSON.stringify({ source, phase }));
    throw Error("General target baseline or workspace refused");
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}
// Two independently writable disposable targets at most, never concurrent
// mutants of the same file. Wait for both results before reusing the slots;
// an invalid baseline rejects the entire run rather than publishing partial data.
const entries = Object.entries(targets);
const reports = {};
let attempted = 0;
let completed = 0;
let detected = 0;
for (let offset = 0; offset < entries.length; offset += 2) {
  const settled = await Promise.allSettled(entries.slice(offset, offset + 2).map(runTarget));
  for (const item of settled) {
    assert.equal(item.status, "fulfilled", "General target baseline or workspace refused");
    const value = item.value;
    reports[value.source] = value.report;
    attempted += value.attempted;
    completed += value.completed;
    detected += value.detected;
  }
}
const selected = Object.values(reports).reduce((sum, report) => sum + report.outcomes.length, 0);
const result = {
  scope: "partial-general-mutant-behavioral-run",
  qualifies: false,
  inventorySha256: digest(raw),
  total: inventory.total,
  selected,
  attempted,
  completed,
  detected,
  unselected: inventory.total - selected,
  reports,
};
writeFileSync(resolve(output), `${JSON.stringify(result)}\n`);
console.log(
  "General mutation rehearsal (not qualification):",
  JSON.stringify({
    selected,
    attempted,
    completed,
    detected,
    total: inventory.total,
    unselected: result.unselected,
  }),
);

for (const [path, report] of Object.entries(reports)) {
  const counts = {};
  for (const row of report.outcomes) counts[row.result] = (counts[row.result] ?? 0) + 1;
  console.log(
    "General mutation target (not qualification):",
    JSON.stringify({ path, selected: report.outcomes.length, counts }),
  );
}

// Safe, bounded diagnostics for the next requirement-focused test increment.
// Original/replacement values here are allowlisted public-source tokens, not
// evaluated runtime values, request bodies, or failure messages.
const remaining = Object.entries(reports).flatMap(([path, report]) =>
  report.outcomes
    .filter((row) => row.result !== "behavior-detected")
    .map((row) => {
      const entry = inventory.files[path].mutants.find((mutant) => mutant.id === row.id);
      const site = entry.sites[0];
      return {
        path,
        id: row.id,
        result: row.result,
        start: site.start,
        operator: site.operator,
        original: site.original,
        replacement: site.replacement,
      };
    }),
);
console.log(
  "General mutation gap priorities (not qualification):",
  JSON.stringify(
    Object.keys(reports).flatMap((path) =>
      remaining.filter((row) => row.path === path).slice(0, 24),
    ),
  ),
);
