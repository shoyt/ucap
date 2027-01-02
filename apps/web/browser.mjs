import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { startBrowserCoverage } from "./browser-coverage.mjs";
import { rotationStatusProbe } from "./rotation-probes.mjs";

const [, , base, out] = process.argv;
if (!/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(base) || !out) throw Error("Disposable host required");
const { username, password } = JSON.parse(await new Response(process.stdin).text());
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.UCAP_CHROMIUM
    ? { executablePath: process.env.UCAP_CHROMIUM }
    : { channel: "chrome" }),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  const finishCoverage = await startBrowserCoverage(page, base);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  const button = (name, root = page) => root.getByRole("button", { name, exact: true });
  const row = (name) => page.getByRole("row").filter({ hasText: name });
  const dialog = page.getByRole("dialog");
  const click = async (name) => button(name).click();
  // Playwright exceptions can include request headers or submitted data.
  // Only a fixed, redacted stage label may cross this test boundary.
  async function safeCall(action, label) {
    try {
      return await action();
    } catch {
      throw Error(label);
    }
  }
  const forward = (route) =>
    safeCall(() => route.fetch({ maxRedirects: 0 }), "Synthetic browser forwarding failed");
  const responseJson = (response) =>
    safeCall(() => response.json(), "Synthetic browser response format refused");
  async function save() {
    await click("Save changes");
    await dialog.waitFor({ state: "hidden" });
    await page.locator("article[aria-busy=false]").waitFor();
  }
  async function signIn(name, pw) {
    await page.getByLabel("Username", { exact: true }).fill(name);
    await safeCall(
      () => page.getByLabel("Password", { exact: true }).fill(pw),
      "Synthetic sign-in password entry failed",
    );
    await click("Sign in");
  }
  const res = await page.goto(new URL(base).origin);
  assert.equal(res.status(), 200);
  assert.match(res.headers()["content-security-policy"], /frame-ancestors 'none'/);
  await signIn(username, password);
  await row(username).waitFor();
  assert.equal(await button("Edit", row(username)).count(), 0);
  await click("Roles & permissions");
  await click("Create role");
  await page.getByLabel("Role name").fill("Auditors");
  await page.getByLabel("Read assets").check();
  await save();
  await row("Auditors").waitFor();
  await button("Edit", row("Auditors")).click();
  await page.getByLabel("Read assessments").check();
  await save();
  await row("Auditors").getByText("Read assessments").waitFor();
  // A real server-side commit with a lost response must replay the same request.
  // Never emit the captured body, idempotency key or response.
  const editorRetry = {};
  async function loseResponseAndReplay(scenario, pattern, firstAction) {
    let originalKey;
    let originalBody;
    let calls = 0;
    let committed = false;
    let replayed = false;
    const handler = async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      const key = request.headers()["idempotency-key"];
      const body = request.postData();
      calls++;
      if (calls === 1) {
        originalKey = key;
        originalBody = body;
        const response = await forward(route);
        committed = response.status() === 200 && (await responseJson(response)).replayed === false;
        return route.abort("connectionreset");
      }
      assert.ok((calls === 2 || calls === 3) && key === originalKey && body === originalBody);
      const response = await forward(route);
      const result = await responseJson(response);
      assert.ok(response.status() === 200 && result.replayed === true && !result.token);
      if (calls === 2) {
        // Only the response is altered after a genuine exact server replay.
        // The injected credential is a fixed synthetic marker, never the lost secret.
        const malformed =
          scenario === "credential"
            ? { ...result, token: "A".repeat(43), expiresAt: "2027-01-02T12:34:56Z" }
            : scenario === "role"
              ? { ...result, version: 0 }
              : { ...result, id: 7 };
        return route.fulfill({ response, json: malformed });
      }
      replayed = true;
      await route.fulfill({ response });
    };
    await page.route(pattern, handler);
    try {
      await click(firstAction);
      await dialog.getByText(/The outcome is unknown/).waitFor();
      assert.ok(committed && originalKey && originalBody);
      assert(
        await dialog
          .locator("fieldset")
          .evaluate(
            (el) =>
              el.disabled &&
              [...el.querySelectorAll("input, select, textarea, button")].every((control) =>
                control.matches(":disabled"),
              ),
          ),
      );
      await click("Retry original request");
      await dialog.getByText(/The outcome is unknown/).waitFor();
      await button("Retry original request").waitFor();
      // Busy completion, not the pre-existing notice, establishes that the
      // malformed reply was processed without displaying a synthetic token.
      await page.waitForFunction(() => {
        const retry = [...document.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Retry original request",
        );
        return retry && !retry.disabled;
      });
      assert.equal(calls, 2);
      assert.equal(await page.getByLabel("Service token").count(), 0);
      assert(await dialog.locator("fieldset").isDisabled());
      await click("Retry original request");
      await dialog.waitFor({ state: "hidden" });
      await page.locator("article[aria-busy=false]").waitFor();
      assert.ok(replayed && calls === 3);
      editorRetry[scenario] = {
        calls,
        committed,
        replayed,
        fieldsFrozen: true,
        tokenWithheld: true,
        malformedReceiptRefused: true,
      };
    } finally {
      await page.unroute(pattern, handler);
    }
  }
  await click("Create role");
  await page.getByLabel("Role name").fill("Auditors");
  await click("Save changes");
  await dialog.getByText(/That name or grant already exists/).waitFor();
  await page.getByLabel("Role name").fill("Retry auditors");
  await page.getByLabel("Read assets").check();
  await loseResponseAndReplay("role", "**/v1/admin/roles", "Save changes");
  assert.equal(await row("Retry auditors").count(), 1);
  await page.getByLabel("Search", { exact: true }).fill("No such role");
  await page.getByText("No matches", { exact: true }).waitFor();
  await page.getByLabel("Search", { exact: true }).fill("");
  await row("Retry auditors").waitFor();
  // A real registry read is interrupted; old controls cannot be used to mutate
  // until a fresh authenticated response has been obtained.
  await page.route("**/v1/admin/access", (route) => route.abort("connectionreset"), { times: 1 });
  const refresh = button("Refresh", page.locator("main > header"));
  await refresh.click();
  await page.getByText(/Connection interrupted/).waitFor();
  assert(await button("Create role").isDisabled());
  assert(await button("Edit", row("Retry auditors")).isDisabled());
  await button("Refresh", page.getByRole("alert")).click();
  await page.locator("article[aria-busy=false]").waitFor();
  assert(!(await button("Create role").isDisabled()));
  await refresh.click();
  const updated = page.getByRole("alert").filter({ hasText: "Up to date" });
  await updated.waitFor();
  await button("Close", updated).click();
  await updated.waitFor({ state: "hidden" });
  console.log("PASS interrupted administration refresh disables changes until recovery");
  console.log("PASS duplicate correction, committed role response loss, exact replay and search");
  // A separate authorized session writes while this editor retains its earlier version.
  await button("Edit", row("Retry auditors")).click();
  await dialog.getByLabel("Start assessments").check();
  const secondLogin = await safeCall(
    () =>
      page.request.post(`${base}/session`, {
        data: { provider: "local", username, password },
        maxRedirects: 0,
      }),
    "Concurrent synthetic sign-in failed",
  );
  assert.equal(secondLogin.status(), 200);
  const secondToken = (await responseJson(secondLogin)).token;
  assert.ok(typeof secondToken === "string");
  const headers = { Authorization: `Bearer ${secondToken}` };
  try {
    const current = await safeCall(
      () => page.request.get(`${base}/admin/access`, { headers, maxRedirects: 0 }),
      "Concurrent synthetic access read failed",
    );
    assert.equal(current.status(), 200);
    const role = (await responseJson(current)).roles.find((item) => item.name === "Retry auditors");
    assert.ok(role && Number.isSafeInteger(role.version));
    const saved = await safeCall(
      () =>
        page.request.put(`${base}/admin/roles/${role.id}`, {
          headers: { ...headers, "Idempotency-Key": randomUUID() },
          data: {
            name: role.name,
            permissions: ["asset.read", "assessment.read"],
            version: role.version,
          },
          maxRedirects: 0,
        }),
      "Concurrent synthetic role update failed",
    );
    assert.equal(saved.status(), 200);
    await click("Save changes");
    await dialog.getByText(/Someone else saved a change/).waitFor();
    assert.equal(await button("Save changes", dialog).count(), 0);
    assert(await dialog.getByLabel("Start assessments").isDisabled());
    await click("Close and refresh");
    await dialog.waitFor({ state: "hidden" });
    await row("Retry auditors").getByText("Read assessments").waitFor();
    assert.equal(await row("Retry auditors").getByText("Start assessments").count(), 0);
  } finally {
    const revoked = await safeCall(
      () => page.request.delete(`${base}/session`, { headers, maxRedirects: 0 }),
      "Concurrent synthetic session revocation failed",
    );
    assert.equal(revoked.status(), 200);
  }
  console.log(
    "PASS actual concurrent role version conflict, frozen stale editor and explicit refresh",
  );
  await click("Users");
  await click("Create user");
  const pw = randomBytes(24).toString("hex");
  await page.getByLabel("Username", { exact: true }).fill("audit-user");
  await safeCall(
    () => page.getByLabel("Initial password").fill(pw),
    "Synthetic initial password entry failed",
  );
  await click("Add grant");
  await dialog.getByRole("combobox", { name: "Role" }).selectOption({ label: "Auditors" });
  await loseResponseAndReplay("user", "**/v1/admin/users", "Save changes");
  await row("audit-user").waitFor();
  await page.screenshot({ path: `${out}/users.png`, fullPage: true });
  await click("Teams");
  await click("Create team");
  await page.getByLabel("Team name").fill("Audit group");
  assert.equal(await dialog.getByLabel(username).count(), 0);
  await dialog.getByLabel("audit-user").check();
  await click("Add grant");
  await dialog.getByRole("combobox", { name: "Role" }).selectOption({ label: "Auditors" });
  await dialog.getByRole("combobox", { name: "Scope" }).selectOption({ index: 1 });
  await save();
  await row("Audit group").getByText("audit-user").waitFor();
  await page.screenshot({ path: `${out}/teams.png`, fullPage: true });
  await click("Users");
  await row("audit-user")
    .getByText(/via Audit group/)
    .waitFor();
  await click("Teams");
  await button("Edit", row("Audit group")).click();
  await dialog.getByLabel("audit-user").uncheck();
  await save();
  await row("Audit group").getByText("No members").waitFor();
  await click("Users");
  await button("Edit", row("audit-user")).click();
  await dialog.getByLabel("Enabled", { exact: true }).uncheck();
  await save();
  await page.getByLabel("Filter by status").selectOption("disabled");
  await row("audit-user").getByText("Disabled", { exact: true }).waitFor();
  await button("Edit", row("audit-user")).click();
  await dialog.getByLabel("Enabled", { exact: true }).check();
  await save();
  await row("audit-user").waitFor({ state: "hidden" });
  await page.getByLabel("Filter by status").selectOption("enabled");
  await row("audit-user").getByText("Enabled", { exact: true }).waitFor();
  await page.getByLabel("Filter by status").selectOption("all");
  console.log("PASS actual account disable, filtered state, re-enable and refreshed visibility");
  await click("Service accounts");
  await click("Create service account");
  await page.getByLabel("Account name").fill("deploy-check");
  await click("Add grant");
  await dialog.getByRole("combobox", { name: "Role" }).selectOption({ label: "Auditors" });
  await dialog.getByRole("combobox", { name: "Scope" }).selectOption({ index: 1 });
  await save();
  await button("Issue token", row("deploy-check")).click();
  await click("Issue credential");
  assert.equal((await page.getByLabel("Service token").inputValue()).length, 43);
  await click("Done");
  await dialog.waitFor({ state: "hidden" });
  await button("Rotate", row("deploy-check")).click();
  await dialog.getByLabel("Lifetime in days").fill("3");
  await loseResponseAndReplay(
    "credential",
    "**/v1/admin/service-accounts/*/credentials",
    "Rotate credential",
  );
  await page.getByText(/Request already completed. Rotate again if you lost the token/).waitFor();
  assert.equal(await page.getByLabel("Service token").count(), 0);
  console.log(
    "PASS interrupted credential rotation confirms original request without disclosing token",
  );
  await button("Revoke", row("deploy-check")).click();
  await click("Revoke credential");
  await dialog.waitFor({ state: "hidden" });
  await row("deploy-check").getByText("No active token").waitFor();
  await click("Toggle color theme");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${out}/services-mobile.png`, fullPage: true });
  assert(
    await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll("nav, .scroll, .badge")].every(
        (node) => node.scrollWidth <= node.clientWidth + 1,
      ),
    ),
  );
  await click("Activity");
  await row("deploy-check").getByText("Revoked credential").waitFor();
  await click("Key rotation");
  await dialog.getByText("Active key v2").waitFor();
  await dialog.getByLabel("Change ticket").fill("ROT-321");
  assert(await button("Start rotation").isDisabled());
  await dialog.getByRole("checkbox").check();
  await dialog.locator("summary").first().click();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.screenshot({ path: `${out}/rotation-mobile.png` });
  // No v3 key is staged in this disposable project. Interrupt the first
  // browser delivery before forwarding; the retry must reach the real API
  // with precisely the same body and key, and receive the real missing-key denial.
  const rotationPattern = "**/v1/admin/key-rotations";
  let rotationIntent;
  let rotationCalls = 0;
  let rotationExactRetry = false;
  const interruptedRotation = async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const key = req.headers()["idempotency-key"];
    const body = req.postData();
    rotationCalls++;
    if (rotationCalls === 1) {
      rotationIntent = { key, body };
      assert.ok(typeof key === "string" && typeof body === "string");
      return route.abort("connectionreset");
    }
    rotationExactRetry =
      rotationCalls === 2 && key === rotationIntent.key && body === rotationIntent.body;
    assert.ok(rotationExactRetry);
    return route.continue();
  };
  await page.route(rotationPattern, interruptedRotation);
  try {
    await click("Start rotation");
    await dialog.getByText(/previous outcome is uncertain/).waitFor();
    assert.ok(await dialog.getByLabel("Change ticket").isDisabled());
    assert.ok(await dialog.getByRole("checkbox").isDisabled());
    await click("Retry same request");
    await dialog.getByText(/distinct staged key/).waitFor();
    assert.ok(rotationExactRetry && rotationCalls === 2);
  } finally {
    await page.unroute(rotationPattern, interruptedRotation);
  }
  await click("Refresh status");
  await dialog.getByText("Active key v2").waitFor();
  assert(await button("Start rotation").isDisabled());
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.screenshot({ path: `${out}/rotation.png` });
  await click("Close");
  await dialog.waitFor({ state: "hidden" });
  const rotationProbe = await rotationStatusProbe(page);
  await writeFile(
    `${out}/rotation-retry.json`,
    JSON.stringify({
      scope: "disposable-browser-rotation-intent",
      realRetry: { calls: rotationCalls, exact: rotationExactRetry, missingKeyRefused: true },
      controlled: rotationProbe,
    }) + "\n",
  );
  console.log(
    "PASS rotation status, exact retry, conflict refresh, missing key and accepted-read failure",
  );
  assert(
    await page.evaluate(() => [localStorage.length, sessionStorage.length].every((x) => x === 0)),
  );
  await click("Sign out");
  let deniedSessionRevoked = false;
  const lostDeniedRevocation = async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    const response = await forward(route);
    deniedSessionRevoked = response.status() === 200;
    await route.abort("connectionreset");
  };
  await page.route("**/v1/session", lostDeniedRevocation);
  try {
    await signIn("audit-user", pw);
    await page.getByText(/Only an authorized local administrator/).waitFor();
    await page.getByText(/Server revocation could not be confirmed/).waitFor();
    assert.ok(deniedSessionRevoked);
    assert.equal(await button("Sign out").count(), 0);
  } finally {
    await page.unroute("**/v1/session", lostDeniedRevocation);
  }
  console.log("PASS denied administrator session, actual revocation and lost-response warning");
  await page.getByLabel("Workspace").selectOption("review");
  await signIn("audit-user", pw);
  await page.getByText("No completed assessments in your review scope.").waitFor();
  await click("Sign out");
  await page.getByLabel("Workspace").waitFor();
  await page.getByLabel("Workspace").selectOption("assets");
  await page.route("**/v1/assets", (route) => route.abort("connectionreset"), { times: 1 });
  await signIn("audit-user", pw);
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(await page.getByLabel("Search assets").count(), 0);
  assert.equal(await button("Start assessment").count(), 0);
  await click("Refresh assets");
  await page.getByLabel("Search assets").fill("Orders");
  await page.getByRole("heading", { name: "Orders" }).waitFor();
  assert.equal(await button("Start assessment").count(), 0);
  await click("Sign out");
  await page.getByLabel("Workspace").selectOption("assets");
  await signIn(username, password);
  await page.getByLabel("Search assets").fill("Fresh inventory");
  await page.getByRole("heading", { name: "Fresh inventory" }).waitFor();
  const assetSummary = page.getByRole("region", { name: "Latest assessment requests" });
  await assetSummary.getByRole("button", { name: "No requests 1" }).click();
  await page.getByText("No assessments recorded.", { exact: true }).waitFor();
  await assetSummary.getByRole("button", { name: "All assets 1" }).click();
  await page.getByLabel("Search assets").fill("Invoices");
  await assetSummary.getByRole("button", { name: "Failed or interrupted 1" }).click();
  await page.getByText("failed", { exact: true }).waitFor();
  await assetSummary.getByRole("button", { name: "All assets 1" }).click();
  await page.getByRole("heading", { name: "Invoices" }).waitFor();
  console.log("PASS actual empty and failed request history filters");
  const history = page.locator("article .rotation-event");
  const priorRequests = await history.count();
  await click("Start assessment");
  await click("Dismiss");
  assert.equal(await button("Queue assessment").count(), 0);
  await click("Start assessment");
  await page.getByLabel("Search assets").fill("Orders");
  await page.getByText(/Another asset has a pending confirmation/).waitFor();
  assert(await button("Start assessment").isDisabled());
  const pendingNotice = page.getByRole("alert").filter({ hasText: "Another asset" });
  await button("Close", pendingNotice).click();
  assert(!(await button("Start assessment").isDisabled()));
  await page.getByLabel("Search assets").fill("Invoices");
  await click("Start assessment");
  // Commit once, drop the reply, and replay the pending confirmation.
  let originalKey;
  let acceptedId;
  let requestCount = 0;
  let exactReplay = false;
  let malformedReceiptRefused = false;
  const queuePattern = "**/v1/assets/*/assessments";
  const loseQueueResponse = async (route) => {
    assert.equal(route.request().method(), "POST");
    const key = route.request().headers()["idempotency-key"];
    requestCount++;
    const response = await forward(route);
    assert.equal(response.status(), 200);
    const result = await responseJson(response);
    if (requestCount === 1) {
      originalKey = key;
      acceptedId = result.id;
      assert.ok(originalKey && typeof acceptedId === "string");
      await route.abort("connectionreset");
    } else {
      assert.ok(requestCount <= 3 && originalKey === key && acceptedId === result.id);
      if (requestCount === 2)
        return route.fulfill({ status: 200, json: { id: "invalid-public-receipt-id" } });
      exactReplay = requestCount === 3;
      await route.fulfill({ response });
    }
  };
  await page.route(queuePattern, loseQueueResponse);
  try {
    await click("Queue assessment");
    await page.getByText(/Connection interrupted/).waitFor();
    assert.equal(await page.getByText(/Assessment request accepted for Invoices/).count(), 0);
    await button("Dismiss and refresh").waitFor();
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/assessments"),
      ),
      click("Queue assessment"),
    ]);
    await page.getByText(/Connection interrupted/).waitFor();
    await button("Dismiss and refresh").waitFor();
    assert.equal(await page.getByText(/Assessment request accepted for Invoices/).count(), 0);
    assert.equal(await button("Start assessment").count(), 0);
    assert.ok(requestCount === 2);
    malformedReceiptRefused = true;
    await click("Queue assessment");
    await page.getByText(/Assessment request accepted for Invoices/).waitFor();
    await page.getByText("queued", { exact: true }).waitFor();
    assert.ok(exactReplay && requestCount === 3);
    assert.equal(await history.count(), priorRequests + 1);
  } finally {
    await page.unroute(queuePattern, loseQueueResponse);
  }
  // A new controlled delivery fails before forwarding. Dismissing an uncertain
  // request must force an actual read and withhold new mutation controls until it succeeds.
  await click("Start assessment");
  await page.route(queuePattern, (route) => route.abort("connectionreset"), { times: 1 });
  await click("Queue assessment");
  await button("Dismiss and refresh").waitFor();
  await page.route("**/v1/assets", (route) => route.abort("connectionreset"), { times: 1 });
  await click("Dismiss and refresh");
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(await button("Start assessment").count(), 0);
  assert.equal(await button("Queue assessment").count(), 0);
  await click("Refresh assets");
  await page.getByText("queued", { exact: true }).waitFor();
  assert.equal(await history.count(), priorRequests + 1);
  assert.ok(!(await button("Start assessment").isDisabled()));
  await writeFile(
    `${out}/asset-retry.json`,
    `${JSON.stringify({
      scope: "disposable-browser-asset-response-loss",
      registryReadWithheld: true,
      recoveredRead: true,
      confirmationScoped: true,
      posts: requestCount,
      exactReplay,
      malformedReceiptRefused,
      abandonRefreshRequired: true,
      newHistoryEntries: 1,
    })}\n`,
  );
  console.log(
    "PASS interrupted registry read, scoped confirmation, malformed receipt refusal and exact queue replay",
  );
  const summary = page.getByRole("region", { name: "Latest assessment requests" });
  await summary.getByRole("button", { name: "In progress 1" }).click();
  await summary.getByRole("button", { name: "Completed 0" }).click();
  await page.getByText("No matching assets.").waitFor();
  await summary.getByRole("button", { name: "All assets 1" }).click();
  await page.getByText("queued", { exact: true }).waitFor();
  await page.screenshot({ path: `${out}/assets.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await click("Refresh assets");
  await page.getByText("queued", { exact: true }).waitFor();
  await page.screenshot({ path: `${out}/assets-mobile.png`, fullPage: true });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Commit the real server revocation, then deliberately lose its response.
  // No bearer, body or response is retained in the trace.
  let revocationCommitted = false;
  await page.route(
    "**/v1/session",
    async (route) => {
      assert.equal(route.request().method(), "DELETE");
      const response = await forward(route);
      revocationCommitted = response.status() === 200;
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await click("Sign out");
  await page.getByLabel("Workspace").waitFor();
  await page.getByText("Signed out here. Server revocation could not be confirmed.").waitFor();
  assert.ok(revocationCommitted);
  assert.equal(await button("Sign out").count(), 0);
  assert(
    await page.evaluate(() => [localStorage.length, sessionStorage.length].every((n) => n === 0)),
  );
  // Revoke a separate real administrator bearer while its UI is active.
  // The capture stays in memory; the only retained evidence is the tested outcome.
  async function proveExternalRevocation(malformed) {
    let activeToken;
    const captureLogin = async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await forward(route);
      assert.equal(response.status(), 200);
      activeToken = (await responseJson(response)).token;
      assert.ok(typeof activeToken === "string");
      await route.fulfill({ response });
    };
    await page.route("**/v1/session", captureLogin);
    try {
      await signIn(username, password);
      await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
    } finally {
      await page.unroute("**/v1/session", captureLogin);
    }
    const revoked = await safeCall(
      () =>
        page.request.delete(`${base}/session`, {
          headers: { Authorization: `Bearer ${activeToken}` },
          maxRedirects: 0,
        }),
      "External synthetic revocation failed",
    );
    assert.equal(revoked.status(), 200);
    activeToken = undefined;
    const sessionUrl = `${base}/session`;
    const cleanup = page.waitForResponse(
      (response) => response.url() === sessionUrl && response.request().method() === "DELETE",
    );
    let intermediaryObserved = false;
    const pattern = "**/v1/admin/access";
    const malformedError = async (route) => {
      const response = await forward(route);
      assert.equal(response.status(), 401);
      intermediaryObserved = true;
      await route.fulfill({
        status: response.status(),
        contentType: "text/plain",
        body: "synthetic malformed intermediary response",
      });
    };
    if (malformed) await page.route(pattern, malformedError);
    try {
      await button("Refresh", page.locator("main > header")).click();
      await page.getByText("Your session expired. Sign in again.", { exact: true }).waitFor();
      assert.equal((await cleanup).status(), 401);
      assert.equal(intermediaryObserved, malformed);
    } finally {
      if (malformed) await page.unroute(pattern, malformedError);
    }
    assert.equal(await button("Sign out").count(), 0);
    assert.equal(await page.getByText(/Server revocation could not be confirmed/).count(), 0);
    assert(
      await page.evaluate(() => [localStorage.length, sessionStorage.length].every((n) => n === 0)),
    );
  }
  await proveExternalRevocation(false);
  await proveExternalRevocation(true);
  console.log("PASS actual external session revocation evicts the active administration UI");
  await writeFile(
    `${out}/browser-session.json`,
    JSON.stringify({
      scope: "disposable-browser-logout-response-loss",
      actualServerRevocation: true,
      warningVisible: true,
      clientStateCleared: true,
      externalRevocation: true,
      revokedSessionEvicted: true,
      expectedUnauthorizedCleanup: true,
      malformedUnauthorizedEvicted: true,
    }) + "\n",
  );
  console.log("PASS lost revocation response, visible warning and no retained client session");
  console.log(
    "PASS asset search, read-only controls, confirmed submission and persistent queued history",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    `${out}/editor-retry.json`,
    JSON.stringify({
      scope: "disposable-browser-admin-response-loss",
      cases: editorRetry,
      duplicateCorrection: true,
      credentialNotRedisclosed: true,
      staleVersionRefused: true,
    }) + "\n",
  );
  await finishCoverage?.(out, "access", browser.version());
  console.log(
    "PASS browser",
    browser.version(),
    "admin role, permission update, team membership and removal, scoped grants, credential issuance and revocation, narrow viewport, logout and non-admin denial",
  );
} finally {
  await browser.close();
}
