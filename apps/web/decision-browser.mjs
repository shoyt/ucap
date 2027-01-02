// A separate read-only UI execution on the real disposable API. The alternate
// test bundle is served only through this Playwright page's same-origin route.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { rotationStatusProbe } from "./rotation-probes.mjs";

const [, , base, out, suite, buildDirectory] = process.argv;
assert.equal(process.argv.length, 6);
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
assert.ok(out && buildDirectory && ["system", "access"].includes(suite));
const { username, password } = JSON.parse(await new Response(process.stdin).text());
const origin = new URL(base).origin;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inventoryRaw = readFileSync(join(out, "decision-inventory.json"));
const inventory = JSON.parse(inventoryRaw);
const manifestRaw = readFileSync(join(out, "decision-browser-build.json"));
const manifest = JSON.parse(manifestRaw);
assert.equal(manifest.scope, "test-only-browser-decision-build");
assert.equal(manifest.qualifies, false);
assert.equal(manifest.inventorySha256, hash(inventoryRaw));
const definitions = [];
for (const [path, record] of Object.entries(manifest.transformed)) {
  assert.ok(
    path.startsWith("apps/web/src/") && record.sourceSha256 === inventory.files[path].sha256,
  );
  for (const row of inventory.files[path].decisions) {
    if (row.mode) definitions.push({ path, id: row.id, mode: row.mode, edges: row.edges });
  }
}
assert.ok(definitions.length > 0 && definitions.length < 5000);
const files = new Map();
for (const [path, record] of Object.entries(manifest.outputs)) {
  assert.match(path, /^(index\.html|assets\/[a-zA-Z0-9_-]+\.(js|css))$/);
  const file = join(buildDirectory, path);
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size === record.bytes);
  assert.ok(stat.size <= 8 * 1024 * 1024);
  const body = readFileSync(file);
  assert.equal(hash(body), record.sha256);
  files.set(path === "index.html" ? "/" : `/${path}`, body);
}
assert.ok(files.has("/") && files.size > 1);
const served = new Set();
const browser = await chromium.launch({
  ...(process.env.UCAP_CHROMIUM
    ? { executablePath: process.env.UCAP_CHROMIUM }
    : { channel: "chrome" }),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.addInitScript((rows) => {
    const catalog = new Map(rows.map((row) => [`${row.path}\0${row.id}`, row]));
    const observed = new Map();
    Object.defineProperty(globalThis, "__ucapDecisionProbe", {
      value(path, id, mode, value) {
        const key = `${path}\0${id}`;
        const row = catalog.get(key);
        if (!row || row.mode !== mode) throw Error("Unexpected diagnostic decision");
        const edge =
          mode === "boolean"
            ? value
              ? "true"
              : "false"
            : value === null || value === undefined
              ? "nullish"
              : "present";
        if (!observed.has(key)) {
          observed.set(key, { path, id, counts: Object.fromEntries(row.edges.map((e) => [e, 0])) });
        }
        const counts = observed.get(key).counts;
        if (!Number.isSafeInteger(++counts[edge])) {
          throw Error("Diagnostic decision count overflow");
        }
        return value;
      },
    });
    Object.defineProperty(globalThis, "__ucapDecisionSnapshot", {
      value: () => [...observed.values()],
    });
  }, definitions);
  let routeFailure = false;
  await page.route("**/*", async (route) => {
    try {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) {
        routeFailure = true;
        return route.abort("blockedbyclient");
      }
      if (request.method() !== "GET" || !files.has(url.pathname)) {
        if (url.pathname.startsWith("/assets/")) {
          routeFailure = true;
          return route.abort("blockedbyclient");
        }
        return route.continue();
      }
      const body = files.get(url.pathname);
      served.add(url.pathname);
      if (url.pathname === "/") {
        const response = await route.fetch({ maxRedirects: 0 });
        assert.equal(response.status(), 200);
        const headers = response.headers();
        assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
        delete headers["content-length"];
        delete headers["content-encoding"];
        return route.fulfill({ status: 200, headers, body });
      }
      return route.fulfill({
        status: 200,
        contentType: url.pathname.endsWith(".js") ? "text/javascript" : "text/css",
        headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
        body,
      });
    } catch {
      routeFailure = true;
      await route.abort("failed").catch(() => undefined);
    }
  });
  const button = (name, root = page) => root.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const steps = [];
  const signIn = async (workspace) => {
    await page.getByLabel("Workspace").selectOption(workspace);
    await page.getByLabel("Username", { exact: true }).fill(username);
    try {
      await page.getByLabel("Password", { exact: true }).fill(password);
    } catch {
      throw Error("Diagnostic synthetic password entry failed");
    }
    await click("Sign in");
  };
  const signOut = async () => {
    await click("Sign out");
    await page.getByLabel("Workspace").waitFor();
  };
  await page.goto(origin);
  if (suite === "access") {
    await signIn("admin");
    await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
    await page.getByLabel("Search", { exact: true }).fill("absent diagnostic account");
    await page.getByText("No matches", { exact: true }).waitFor();
    await page.getByLabel("Search", { exact: true }).fill("");
    await page.getByLabel("Filter by status").selectOption("disabled");
    await page.getByLabel("Filter by status").selectOption("all");
    await click("Roles & permissions");
    await page.getByRole("heading", { name: "Roles & permissions", exact: true }).waitFor();
    await page.route("**/v1/admin/access", (route) => route.abort("connectionreset"), { times: 1 });
    const refresh = button("Refresh", page.locator("main > header"));
    await refresh.click();
    await page.getByText(/Connection interrupted/).waitFor();
    assert(await button("Create role").isDisabled());
    await refresh.click();
    await page.getByText("Up to date", { exact: true }).waitFor();
    assert(!(await button("Create role").isDisabled()));
    await click("Teams");
    await click("Create team");
    await page.getByRole("dialog").getByLabel("Team name").waitFor();
    await click("Cancel");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await click("Service accounts");
    await page.getByRole("heading", { name: "Service accounts", exact: true }).waitFor();
    await click("Activity");
    await click("Key rotation");
    await page.getByRole("dialog").getByText("Active key v2").waitFor();
    await click("Close");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await click("Toggle color theme");
    steps.push("admin-navigation-search-filter-and-unsaved-editor");
    await rotationStatusProbe(page);
    steps.push("controlled-rotation-intent-retry-conflict-and-refresh");
    await signOut();
    await signIn("assets");
    await page.getByLabel("Search assets").fill("Fresh inventory");
    await click("No requests 1");
    await page.getByText("No assessments recorded.", { exact: true }).waitFor();
    await click("All assets 1");
    await page.getByLabel("Search assets").fill("Invoices");
    await page.getByRole("heading", { name: "Invoices", exact: true }).waitFor();
    await click("Start assessment");
    await click("Dismiss");
    assert.equal(await button("Queue assessment").count(), 0);
    await click("Refresh assets");
    await page.getByRole("heading", { name: "Invoices", exact: true }).waitFor();
    steps.push("asset-read-and-unsent-confirmation");
  } else {
    await signIn("review");
    const list = page.getByRole("group", { name: "Completed assessments" });
    const choose = async (name) => {
      await list.getByRole("button", { name: new RegExp(`^${name}\\b`) }).click();
      await page.getByRole("heading", { name, exact: true }).waitFor();
    };
    await choose("bad");
    await page.getByText("Gate blocked").waitFor();
    await page
      .getByRole("region", { name: "Decisions for LOCAL-01" })
      .getByText(/Critical finding/)
      .waitFor();
    await choose("ai-bad");
    await page
      .getByRole("region", { name: "AI assurance" })
      .getByText(/Behavior unassessed/)
      .waitFor();
    await choose("ucap");
    await page.getByText("Gate pass").waitFor();
    await page.route("**/v1/reviews", (route) => route.abort("connectionreset"), { times: 1 });
    await click("Refresh reviews");
    await page.getByText(/Connection interrupted/).waitFor();
    assert.equal(await list.count(), 0);
    await click("Refresh reviews");
    await list.getByRole("button", { name: /^ucap.*Signed off/ }).waitFor();
    await page.getByText("Gate pass").waitFor();
    await page.getByText(/Signed off · QA-456/).waitFor();
    await page.getByText("Evidence source", { exact: true }).click();
    await page.getByText(/Snapshot SHA-256/).waitFor();
    steps.push("blocked-ai-critical-and-signed-evidence-read");
    await signOut();
    await signIn("assets");
    await page.getByLabel("Search assets").fill("ucap");
    await click("Completed 1");
    await click("Inspect findings");
    const dialog = page.getByRole("dialog", { name: "Assessment evidence" });
    await dialog.getByText("Gate pass").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    steps.push("read-only-registry-evidence-inspection");
  }
  await signOut();
  assert.ok(!routeFailure);
  assert.deepEqual(errors, []);
  assert.ok(served.has("/") && [...served].some((path) => path.endsWith(".js")));
  const rows = await page.evaluate(() => globalThis.__ucapDecisionSnapshot());
  assert.ok(Array.isArray(rows) && rows.length > 0);
  assert.ok(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0));
  writeFileSync(
    join(out, `decision-browser-${suite}.json`),
    `${JSON.stringify({
      scope: "disposable-probe-browser-ui",
      qualifies: false,
      suite,
      browserVersion: browser.version(),
      inventorySha256: hash(inventoryRaw),
      buildManifestSha256: hash(manifestRaw),
      served: [...served].sort(),
      steps,
      rows,
    })}\n`,
  );
  console.log("PASS separate read-only instrumented browser decision execution", suite);
} finally {
  await browser.close();
}
