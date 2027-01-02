import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { startBrowserCoverage } from "./browser-coverage.mjs";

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
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const finishCoverage = await startBrowserCoverage(page, base);
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  const button = (name) => page.getByRole("button", { name });
  const sign = button("Approve assessment");
  const enterPassword = async () => {
    try {
      await page.getByLabel("Password").fill(password);
    } catch {
      throw Error("Synthetic review password entry failed");
    }
  };
  await page.goto(new URL(base).origin);
  await page.getByLabel("Workspace").selectOption("review");
  await page.getByLabel("Username").fill(username);
  await enterPassword();
  await button("Sign in").click();
  await page.getByRole("heading", { name: "Assessment review", exact: true }).waitFor();
  const list = page.getByRole("group", { name: "Completed assessments" });
  const choose = async (name) => {
    await list.getByRole("button", { name: new RegExp(`^${name}\\b`) }).click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
  };
  await choose("bad");
  assert.equal(await list.getByRole("button").count(), 4);
  await page.getByText("Gate blocked").waitFor();
  assert.equal(await sign.count(), 0);
  const critical = page.getByRole("region", { name: "Decisions for LOCAL-01" });
  await critical.getByText(/Critical finding/).waitFor();
  assert.equal(await critical.getByRole("button", { name: "Accept risk" }).count(), 0);
  const decisions = page.getByRole("region", { name: "Decisions for LOCAL-02" });
  const decide = async (action, ticket, reason) => {
    await decisions.getByRole("button", { name: action, exact: true }).click();
    await decisions.getByLabel("Ticket", { exact: true }).fill(ticket);
    await decisions.getByLabel("Justification").fill(reason);
    await decisions.getByRole("button", { name: "Confirm decision" }).click();
  };
  await decisions.getByRole("button", { name: "Accept risk", exact: true }).click();
  await decisions.getByLabel("Ticket", { exact: true }).fill("RISK-80");
  await decisions.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await decisions.getByLabel("Ticket", { exact: true }).count(), 0);
  // Lose a response after the actual server commits the first decision.
  // The retry must reach the real API with the exact original intent, not
  // a new key or a changed version; its receipt must refer to the same row.
  const governancePattern = "**/v1/assessments/*/findings/LOCAL-02/governance";
  let calls = 0;
  let first;
  let committed = false;
  let exact = false;
  let replayed = false;
  let routeFailure = false;
  const loseDecision = async (route) => {
    try {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      calls++;
      const raw = request.postData();
      const key = request.headers()["idempotency-key"];
      assert.ok(typeof raw === "string" && typeof key === "string");
      const response = await route.fetch({ maxRedirects: 0 });
      assert.ok(response.status() === 200);
      const receipt = await response.json();
      if (calls === 1) {
        assert.ok(receipt.replayed === false && typeof receipt.id === "string");
        assert.ok(Number.isSafeInteger(receipt.version));
        first = { raw, key, id: receipt.id, version: receipt.version };
        committed = true;
        return route.abort("connectionreset");
      }
      exact = calls === 2 && first.raw === raw && first.key === key;
      replayed =
        receipt.replayed === true && receipt.id === first.id && receipt.version === first.version;
      assert.ok(exact && replayed);
      return route.fulfill({ response });
    } catch {
      routeFailure = true;
      return route.abort("failed").catch(() => undefined);
    }
  };
  await page.route(governancePattern, loseDecision);
  try {
    await decide("Accept risk", "RISK-81", "Isolated fixture with restricted synthetic inputs.");
    await decisions.getByText(/previous outcome is uncertain/).waitFor();
    assert.ok(await decisions.getByLabel("Ticket", { exact: true }).isDisabled());
    assert.ok(await decisions.getByLabel("Justification").isDisabled());
    assert.ok(await decisions.getByLabel("Expires in days").isDisabled());
    assert.equal(await decisions.getByRole("button", { name: "Confirm decision" }).count(), 0);
    await decisions.getByRole("button", { name: "Retry same decision" }).click();
    await decisions.getByText("Recorded · Accept risk").waitFor();
    assert.ok(calls === 2 && committed && exact && replayed && !routeFailure);
  } finally {
    await page.unroute(governancePattern, loseDecision);
  }
  await decisions.getByText("Risk · active", { exact: true }).waitFor();
  // A different decision is acknowledged, then its status read is lost.
  // Refresh must discover the committed change without sending another POST.
  let closePosts = 0;
  let closeCommitted = false;
  let interruptedRead = false;
  const loseRead = async (route) => {
    try {
      if (route.request().method() === "POST") {
        closePosts++;
        const response = await route.fetch({ maxRedirects: 0 });
        const receipt = await response.json();
        assert.ok(response.status() === 200 && receipt.replayed === false);
        closeCommitted = true;
        return route.fulfill({ response });
      }
      if (closeCommitted && !interruptedRead) {
        interruptedRead = true;
        return route.abort("connectionreset");
      }
      return route.continue();
    } catch {
      routeFailure = true;
      return route.abort("failed").catch(() => undefined);
    }
  };
  await page.route(governancePattern, loseRead);
  try {
    await decide(
      "Close remediation",
      "FIX-42",
      "Reviewed the synthetic change and supporting ticket.",
    );
    await page.getByText(/Decision recorded. Refresh reviews before continuing/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Retry same decision" }).count(), 0);
    await button("Refresh reviews").click();
    await decisions.getByText("Remediation · closed", { exact: true }).waitFor();
    assert.ok(closePosts === 1 && closeCommitted && interruptedRead && !routeFailure);
  } finally {
    await page.unroute(governancePattern, loseRead);
  }
  await decisions.getByText("Decision history (6)").click();
  await decisions.getByText("RISK-81 · Accept risk").waitFor();
  assert.equal(await decisions.getByText("RISK-81 · Accept risk", { exact: true }).count(), 1);
  await decisions.getByText("FIX-42 · Close remediation", { exact: true }).waitFor();
  assert.equal(await decisions.getByText("FIX-42 · Close remediation", { exact: true }).count(), 1);
  await page.getByText("Gate blocked").waitFor();
  await writeFile(
    `${out}/governance-retry.json`,
    `${JSON.stringify({
      scope: "disposable-browser-governance-response-loss",
      calls,
      committed,
      exact,
      replayed,
      closePosts,
      closeCommitted,
      interruptedRead,
      uniqueHistory: true,
      gateUnchanged: true,
    })}\n`,
  );
  await page.screenshot({ path: `${out}/governance.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${out}/governance-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1360, height: 900 });
  console.log(
    "PASS browser critical restriction, risk acceptance, independent closure, decision history and narrow layout",
  );
  await choose("ai-bad");
  await page
    .getByRole("region", { name: "AI assurance" })
    .getByText(/Behavior unassessed/)
    .waitFor();
  await page.getByText("Gate blocked").waitFor();
  assert.equal(await sign.count(), 0);
  for (const id of ["AI-01", "AI-02", "AI-03"]) await page.getByText(`Observation · ${id}`).click();
  for (const text of [
    "agent.json /tools",
    "skill.json /permissions",
    "mcp.json /bind all interfaces",
  ])
    await page.getByText(text).waitFor();
  await page.screenshot({ path: `${out}/ai-static.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${out}/ai-static-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1360, height: 900 });
  console.log("PASS static AI controls, evidence provenance and blocked gate on both layouts");
  await choose("good");
  await page.getByText(/Signed off · QA-123/).waitFor();
  await page.getByText("Gate blocked").waitFor();
  assert.equal(await sign.count(), 0);
  await choose("ucap");
  await page.getByText("Gate pass").waitFor();
  await page.getByText("Observation · LOCAL-01").click();
  await page.getByText(/Dockerfile line/).waitFor();
  await page.getByText("Evidence source").click();
  await page.getByText(/Snapshot SHA-256/).waitFor();
  await page.screenshot({ path: `${out}/review.png`, fullPage: true });
  // Deliver the real approval to the server, lose its response, then
  // deliberately present a mismatched receipt on the first actual replay.
  // The final actual replay must recover the original immutable receipt.
  const approvalPattern = "**/v1/assessments/*/approval";
  let approvalPosts = 0;
  let originalApproval;
  let approvalCommitted = false;
  let approvalExact = true;
  let approvedReceipts = true;
  let mismatchedDelivered = false;
  const receiveApproval = async (route) => {
    try {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      approvalPosts++;
      const raw = request.postData();
      const key = request.headers()["idempotency-key"];
      assert.ok(typeof raw === "string" && typeof key === "string");
      const body = JSON.parse(raw);
      assert.ok(
        Object.keys(body).sort().join(",") === "ticket,version" &&
          body.ticket === "QA-456" &&
          Number.isSafeInteger(body.version),
      );
      const response = await route.fetch({ maxRedirects: 0 });
      assert.ok(response.status() === 200);
      const record = await response.json();
      assert.ok(
        record.assessmentId === new URL(request.url()).pathname.split("/")[3] &&
          typeof record.evidenceId === "string" &&
          record.ticket === body.ticket &&
          record.jobVersion === body.version &&
          typeof record.approvedAt === "string",
      );
      const receipt = JSON.stringify(record);
      if (approvalPosts === 1) {
        originalApproval = { raw, key, receipt };
        approvalCommitted = true;
        return route.abort("connectionreset");
      }
      approvalExact &&= raw === originalApproval.raw && key === originalApproval.key;
      approvedReceipts &&= receipt === originalApproval.receipt;
      assert.ok(approvalExact && approvedReceipts);
      if (approvalPosts === 2) {
        mismatchedDelivered = true;
        return route.fulfill({ status: 200, json: { ...record, ticket: "QA-999" } });
      }
      assert.ok(approvalPosts === 3);
      return route.fulfill({ response });
    } catch {
      routeFailure = true;
      return route.abort("failed").catch(() => undefined);
    }
  };
  const retryApproval = page.getByRole("button", { name: "Retry same approval", exact: true });
  await page.route(approvalPattern, receiveApproval);
  try {
    await page.getByLabel("Review ticket").fill("QA-456");
    await sign.click();
    await page.getByText(/previous outcome is uncertain/).waitFor();
    assert.ok(approvalCommitted && (await page.getByLabel("Review ticket").isDisabled()));
    assert.equal(await sign.count(), 0);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/approval"),
      ),
      retryApproval.click(),
    ]);
    await retryApproval.waitFor();
    assert.ok(mismatchedDelivered && approvalPosts === 2);
    assert.equal(await page.getByText(/Signed off · QA-(456|999)/).count(), 0);
    assert.ok(await page.getByLabel("Review ticket").isDisabled());
    await retryApproval.click();
    await page.getByText(/Signed off · QA-456/).waitFor();
    assert.ok(approvalPosts === 3 && approvalExact && approvedReceipts && !routeFailure);
    assert.equal(await retryApproval.count(), 0);
  } finally {
    await page.unroute(approvalPattern, receiveApproval);
  }
  await page.route("**/v1/reviews", (route) => route.abort("connectionreset"), { times: 1 });
  await button("Refresh reviews").click();
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(await sign.count(), 0);
  await button("Refresh reviews").click();
  await list.getByRole("button", { name: /^ucap.*Signed off/ }).waitFor();
  await page.getByText(/Signed off · QA-456/).waitFor();
  assert.equal(await sign.count(), 0);
  await writeFile(
    `${out}/approval-retry.json`,
    `${JSON.stringify({
      scope: "disposable-browser-approval-response-loss",
      posts: approvalPosts,
      committed: approvalCommitted,
      exactRetries: approvalExact,
      originalReceipts: approvedReceipts,
      mismatchedReceiptRefused: mismatchedDelivered,
      frozenTicket: true,
      recoveredRead: true,
    })}\n`,
  );
  await button("Toggle color theme").click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: `${out}/review-mobile.png`, fullPage: true });
  await button("Sign out").click();
  await page.getByLabel("Workspace").waitFor();
  await page.getByLabel("Workspace").selectOption("assets");
  await page.getByLabel("Username").fill(username);
  await enterPassword();
  await button("Sign in").click();
  await page.getByLabel("Search assets").fill("ucap");
  // Keep a bounded trace of asserted steps. No DOM, request bodies or session headers.
  const steps = [];
  const began = performance.now();
  const mark = (step) => steps.push({ step, ms: Math.round(performance.now() - began) });
  await page.getByLabel("Search assets").press("Shift+Tab");
  assert(await page.evaluate(() => document.activeElement?.matches("button:focus-visible")));
  await button("Completed 1").press("Enter");
  const inspect = button("Inspect findings");
  await page.route("**/v1/evidence/*", (route) => route.abort("connectionreset"), { times: 1 });
  await inspect.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Assessment evidence" });
  await dialog.getByText(/verification was interrupted/).waitFor();
  assert.equal(await dialog.getByText("Gate pass").count(), 0);
  mark("interrupted-read-withheld-result");
  await page.screenshot({ path: `${out}/lineage-error.png`, animations: "disabled" });
  await dialog.getByRole("button", { name: "Retry" }).press("Enter");
  await dialog.getByText("Gate pass").waitFor();
  await dialog.getByText(/Signed off · QA-456/).waitFor();
  assert.equal(await sign.count(), 0);
  mark("retry-verified-gate-and-approval");
  await dialog.getByText("Evidence source", { exact: true }).press("Enter");
  await dialog.getByText(/Evaluator image · sha256:/).waitFor();
  await dialog.getByText(/Collection authorization · /).waitFor();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await dialog.getByText(/Snapshot SHA-256/).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/lineage-mobile.png`, animations: "disabled" });
  await page.setViewportSize({ width: 1360, height: 900 });
  await dialog.getByText("Observation · LOCAL-01").click();
  await page.screenshot({ path: `${out}/lineage.png`, animations: "disabled" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(await inspect.evaluate((el) => document.activeElement === el));
  mark("escape-restored-focus");
  await writeFile(
    `${out}/inspection-trace.json`,
    JSON.stringify({ browser: browser.version(), steps }, null, 2),
  );
  console.log("PASS interrupted evidence withheld, keyboard retry verified, Escape restored focus");
  await button("Sign out").click();
  await page.getByLabel("Workspace").waitFor();
  console.log(
    "PASS registry opens verified findings, approval and evidence lineage without approval controls",
  );
  assert.deepEqual(errors, []);
  await finishCoverage?.(out, "system", browser.version());
  console.log(
    "PASS review browser",
    browser.version(),
    "scoped list, blocked and stale reports, observation, ticketed approval, refresh, narrow layout and logout",
  );
} finally {
  await browser.close();
}
