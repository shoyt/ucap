// A deliberately small critical catalog. Never mutate the actual checkout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// The explicit target list is trusted test code, not an input-driven path selector.
const output = resolve(process.argv[2] ?? ".");
assert.equal(process.argv.length, 3);
const targets = {
  "critical-mutations-sdk-quickstart.json": {
    id: "sdk-quickstart",
    source: "sdk/javascript/quickstart.mjs",
    dependencies: ["sdk/javascript/index.mjs"],
    suite: "tests/sdk-quickstart-invariants.test.mjs",
    catalog: "tests/sdk-quickstart-mutations.json",
  },
  "critical-mutations-core-pool.json": {
    id: "core-pool",
    source: "packages/core/src/index.ts",
    dependencies: [
      "packages/core/src/ci-event.ts",
      "packages/core/src/guidance.ts",
      "packages/core/src/jobs.ts",
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/core-pool-invariants.test.ts",
    catalog: "tests/core-pool-mutations.json",
  },
  "critical-mutations-worker-claim.json": {
    id: "worker-claim",
    source: "apps/worker/src/claim.ts",
    dependencies: ["apps/worker/src/dispatch.ts", "tests/worker-command-probe.ts"],
    suite: "tests/worker-claim-invariants.test.ts",
    catalog: "tests/worker-claim-mutations.json",
  },
  "critical-mutations-worker-heartbeat.json": {
    id: "worker-heartbeat",
    source: "apps/worker/src/heartbeat.ts",
    dependencies: ["apps/worker/src/dispatch.ts", "tests/worker-command-probe.ts"],
    suite: "tests/worker-heartbeat-invariants.test.ts",
    catalog: "tests/worker-heartbeat-mutations.json",
  },
  "critical-mutations-worker-health.json": {
    id: "worker-health",
    source: "apps/worker/src/health.ts",
    dependencies: ["tests/worker-command-probe.ts"],
    suite: "tests/worker-health-invariants.test.ts",
    catalog: "tests/worker-health-mutations.json",
  },
  "critical-mutations-worker-resident.json": {
    id: "worker-resident",
    source: "apps/worker/src/main.ts",
    dependencies: ["apps/worker/src/rotation.ts", "tests/worker-command-probe.ts"],
    suite: "tests/worker-resident-invariants.test.ts",
    catalog: "tests/worker-resident-mutations.json",
  },
  "critical-mutations-http-boundary.json": {
    id: "http-boundary",
    source: "apps/api/src/main.ts",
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
    catalog: "tests/http-boundary-mutations.json",
  },
  "critical-mutations-worker-rotation.json": {
    id: "worker-rotation",
    source: "apps/worker/src/rotation.ts",
    dependencies: [],
    suite: "tests/worker-rotation-invariants.test.ts",
    catalog: "tests/worker-rotation-mutations.json",
  },
  "critical-mutations-runner-status.json": {
    id: "runner-status",
    source: "apps/worker/src/runner-status.ts",
    dependencies: [],
    suite: "tests/runner-status-invariants.test.ts",
    catalog: "tests/runner-status-mutations.json",
  },
  "critical-mutations-directory-adapter.json": {
    id: "directory-adapter",
    source: "packages/identity/src/directory.ts",
    dependencies: ["packages/identity/src/credentials.ts", "packages/identity/src/login-budget.ts"],
    suite: "tests/directory-adapter-invariants.test.ts",
    catalog: "tests/directory-adapter-mutations.json",
  },
  "critical-mutations-worker-finish.json": {
    id: "worker-finish",
    source: "apps/worker/src/finish.ts",
    dependencies: [
      "apps/worker/src/dispatch.ts",
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/worker-finish-invariants.test.ts",
    catalog: "tests/worker-finish-mutations.json",
  },
  "critical-mutations-worker-dispatch.json": {
    id: "worker-dispatch",
    source: "apps/worker/src/dispatch.ts",
    dependencies: [
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/worker-dispatch-invariants.test.ts",
    catalog: "tests/worker-dispatch-mutations.json",
  },
  "critical-mutations-evidence-store.json": {
    id: "evidence-store",
    source: "packages/evidence/src/index.ts",
    dependencies: ["packages/evidence/src/envelope.ts", "packages/evidence/src/files.ts"],
    suite: "tests/evidence-store-invariants.test.ts",
    catalog: "tests/evidence-store-mutations.json",
  },
  "critical-mutations-sdk-client.json": {
    id: "sdk-client",
    source: "sdk/javascript/index.mjs",
    dependencies: [],
    suite: "tests/sdk-client-invariants.test.mjs",
    catalog: "tests/sdk-client-mutations.json",
  },
  "critical-mutations-authenticator-adapter.json": {
    id: "authenticator-adapter",
    source: "packages/identity/src/index.ts",
    dependencies: [
      "packages/identity/src/credentials.ts",
      "packages/identity/src/login-budget.ts",
      "packages/identity/src/directory.ts",
    ],
    suite: "tests/authenticator-adapter.test.ts",
    catalog: "tests/authenticator-adapter-mutations.json",
  },
  "critical-mutations-resources-adapter.json": {
    id: "resources-adapter",
    source: "apps/api/src/resources.ts",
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
    catalog: "tests/resources-adapter-mutations.json",
  },
  "critical-mutations-access-adapter.json": {
    id: "access-adapter",
    source: "apps/api/src/access.ts",
    dependencies: ["apps/api/src/problem.ts"],
    suite: "tests/access-adapter.test.ts",
    catalog: "tests/access-adapter-mutations.json",
  },
  "critical-mutations-config-parser.json": {
    id: "config-parser",
    source: "evaluator/config.mjs",
    dependencies: [],
    suite: "tests/config-parser-critical.test.mjs",
    catalog: "tests/config-parser-mutations.json",
  },
  "critical-mutations-web-client.json": {
    id: "web-client",
    source: "apps/web/src/client.ts",
    dependencies: [],
    suite: "tests/web-client.test.ts",
    catalog: "tests/web-client-mutations.json",
  },
  "critical-mutations-evidence-files.json": {
    id: "evidence-files",
    source: "packages/evidence/src/files.ts",
    dependencies: ["packages/evidence/src/envelope.ts"],
    suite: "tests/evidence-files.test.ts",
    catalog: "tests/evidence-file-mutations.json",
  },
  "critical-mutations-evidence-envelope.json": {
    id: "evidence-envelope",
    source: "packages/evidence/src/envelope.ts",
    dependencies: [],
    suite: "tests/evidence-envelope-invariants.test.ts",
    catalog: "tests/evidence-envelope-mutations.json",
  },
  "critical-mutations-source-admission.json": {
    id: "source-admission",
    source: "apps/api/src/source-admission.ts",
    dependencies: [],
    suite: "tests/source-admission.test.ts",
    catalog: "tests/source-admission-mutations.json",
  },
  "critical-mutations-request.json": {
    id: "request",
    source: "apps/api/src/request.ts",
    dependencies: ["apps/api/src/problem.ts"],
    suite: "tests/request.test.ts",
    catalog: "tests/request-mutations.json",
  },
  "critical-mutations-credential.json": {
    id: "credential",
    source: "packages/identity/src/credentials.ts",
    dependencies: [],
    suite: "tests/credential-invariants.test.ts",
    catalog: "tests/credential-mutations.json",
  },
  "critical-mutations-credential-input.json": {
    id: "credential-input",
    source: "packages/identity/src/input.ts",
    dependencies: ["packages/identity/src/credentials.ts"],
    suite: "tests/credential-input.test.ts",
    catalog: "tests/credential-input-mutations.json",
  },
  "critical-mutations-provision.json": {
    id: "provision",
    source: "deploy/provision.mjs",
    dependencies: [],
    suite: "tests/provision-invariants.test.mjs",
    catalog: "tests/provision-mutations.json",
  },
  "critical-mutations-profile.json": {
    id: "profile",
    source: "packages/core/src/profile.ts",
    dependencies: ["contracts/fixtures.json", "contracts/repository-sources.json"],
    suite: "tests/profile-invariants.test.ts",
    catalog: "tests/profile-mutations.json",
  },
  "critical-mutations-guidance.json": {
    id: "guidance",
    source: "packages/core/src/guidance.ts",
    dependencies: [
      "packages/core/src/profile.ts",
      "contracts/fixtures.json",
      "contracts/repository-sources.json",
    ],
    suite: "tests/guidance-invariants.test.ts",
    catalog: "tests/guidance-mutations.json",
  },
  "critical-mutations-ci-event.json": {
    id: "ci-event",
    source: "packages/core/src/ci-event.ts",
    dependencies: [],
    suite: "tests/ci-event-invariants.test.ts",
    catalog: "tests/ci-event-mutations.json",
  },
};
assert.ok(Object.hasOwn(targets, basename(output)), "Unknown critical catalog");
const { id, source, dependencies, suite, catalog } = targets[basename(output)];
const runner = "tests/evidence-file-mutations.mjs";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const text = (path) => readFileSync(join(root, path), "utf8");

function run(workspace, code) {
  writeFileSync(join(workspace, source), code);
  const reportPath = join(workspace, "result.json");
  rmSync(reportPath, { force: true });
  const result = spawnSync(
    process.execPath,
    [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      "--root",
      workspace,
      suite,
      "--reporter=json",
      "--outputFile.json",
      reportPath,
    ],
    { cwd: workspace, timeout: 30000, encoding: "utf8", maxBuffer: 1024 * 1024 },
  );
  if (result.error || result.signal || ![0, 1].includes(result.status)) {
    throw Error("Mutation test process did not finish");
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  assert.equal(report.testResults.length, 1);
  assert.equal(report.numPendingTests, 0);
  assert.equal(report.numTodoTests, 0);
  const tests = report.testResults[0].assertionResults;
  assert.equal(tests.length, report.numTotalTests);
  assert.equal(new Set(tests.map((test) => test.title)).size, tests.length);
  assert.ok(tests.every((test) => ["passed", "failed"].includes(test.status)));
  const failed = tests.filter((test) => test.status === "failed");
  assert.equal(failed.length, report.numFailedTests);
  assert.equal(tests.length - failed.length, report.numPassedTests);
  assert.equal(result.status, failed.length ? 1 : 0);
  assert.equal(report.success, failed.length === 0);
  return {
    status: result.status,
    tests: tests.map((test) => test.title).sort(),
    failed: failed.map((test) => ({
      title: test.title,
      assertion: test.failureMessages.some(
        (message) =>
          message.includes(join(workspace, suite)) &&
          (message.startsWith("AssertionError:") ||
            (message.startsWith("Error: promise resolved ") &&
              message.includes("instead of rejecting") &&
              message.includes("Assertion.__VITEST_REJECTS__"))),
      ),
    })),
  };
}

const workspace = mkdtempSync(join(tmpdir(), "ucap-critical-mutants-"));
try {
  for (const name of [source, ...dependencies, suite]) {
    mkdirSync(dirname(join(workspace, name)), { recursive: true });
    copyFileSync(join(root, name), join(workspace, name));
  }
  symlinkSync(join(root, "node_modules"), join(workspace, "node_modules"), "dir");
  writeFileSync(join(workspace, "package.json"), '{"private":true,"type":"module"}\n');
  const original = text(source);
  const cases = JSON.parse(text(catalog));
  assert.ok(cases.length > 0 && new Set(cases.map((entry) => entry.id)).size === cases.length);
  const baseline = run(workspace, original);
  assert.equal(baseline.status, 0);
  assert.ok(baseline.tests.length > 0);
  assert.deepEqual(baseline.tests, [...new Set(cases.map((entry) => entry.expectedTest))].sort());
  const outcomes = [];
  for (const entry of cases) {
    assert.equal(original.split(entry.before).length, 2, "Mutation location is not unique");
    assert.notEqual(entry.before, entry.after);
    assert.ok(baseline.tests.includes(entry.expectedTest));
    const changed = original.replace(entry.before, () => entry.after);
    assert.notEqual(changed, original);
    let result;
    try {
      const observed = run(workspace, changed);
      assert.deepEqual(observed.tests, baseline.tests);
      const failed = observed.failed.map((test) => test.title).sort();
      result = {
        result: observed.failed.some((test) => test.title === entry.expectedTest && test.assertion)
          ? "behavior-detected"
          : "not-detected",
        exitCode: observed.status,
        failedTests: failed,
        assertionFailedTests: observed.failed
          .filter((test) => test.assertion)
          .map((test) => test.title)
          .sort(),
      };
    } catch {
      result = {
        result: "infrastructure-error",
        exitCode: null,
        failedTests: [],
        assertionFailedTests: [],
      };
    }
    outcomes.push({
      id: entry.id,
      expectedTest: entry.expectedTest,
      mutatedSha256: sha(changed),
      ...result,
    });
  }
  const detected = outcomes.filter((item) => item.result === "behavior-detected").length;
  const report = {
    scope: `partial-critical-catalog-${id}`,
    qualifies: false,
    materials: Object.fromEntries(
      [source, ...dependencies, suite, catalog, runner].map((path) => [path, sha(text(path))]),
    ),
    baseline: { exitCode: baseline.status, tests: baseline.tests },
    outcomes,
    detected,
    total: cases.length,
  };
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Critical catalog ${id}: ${detected}/${cases.length} behavior-detected`);
  if (detected !== cases.length) {
    // Fixed catalog IDs and assertion titles only; never raw failure content.
    const missing = outcomes
      .filter((outcome) => outcome.result !== "behavior-detected")
      .map(({ id, result, exitCode, failedTests, assertionFailedTests }) => ({
        id,
        result,
        exitCode,
        failedTests,
        assertionFailedTests,
      }));
    console.log("Undetected critical mutants", JSON.stringify(missing));
    process.exitCode = 1;
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
