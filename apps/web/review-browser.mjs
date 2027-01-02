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
    await decisions.getByText(`Recorded · ${action}`).waitFor();
  };
  await decisions.getByRole("button", { name: "Accept risk", exact: true }).click();
  await decisions.getByLabel("Ticket", { exact: true }).fill("RISK-80");
  await decisions.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await decisions.getByLabel("Ticket", { exact: true }).count(), 0);
  await decide("Accept risk", "RISK-81", "Isolated fixture with restricted synthetic inputs.");
  await decisions.getByText("Risk · active", { exact: true }).waitFor();
  await decide(
    "Close remediation",
    "FIX-42",
    "Reviewed the synthetic change and supporting ticket.",
  );
  await decisions.getByText("Remediation · closed", { exact: true }).waitFor();
  await decisions.getByText("Decision history (6)").click();
  await decisions.getByText("RISK-81 · Accept risk").waitFor();
  await page.getByText("Gate blocked").waitFor();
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
  await page.getByLabel("Review ticket").fill("QA-456");
  await sign.click();
  await page.getByText(/Signed off · QA-456/).waitFor();
  await page.route("**/v1/reviews", (route) => route.abort("connectionreset"), { times: 1 });
  await button("Refresh reviews").click();
  await page.getByText(/Connection interrupted/).waitFor();
  assert.equal(await list.count(), 0);
  assert.equal(await sign.count(), 0);
  await button("Refresh reviews").click();
  await list.getByRole("button", { name: /^ucap.*Signed off/ }).waitFor();
  await page.getByText(/Signed off · QA-456/).waitFor();
  assert.equal(await sign.count(), 0);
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
