import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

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
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  const button = (name, root = page) => root.getByRole("button", { name, exact: true });
  const row = (name) => page.getByRole("row").filter({ hasText: name });
  const dialog = page.getByRole("dialog");
  const click = async (name) => button(name).click();
  async function save() {
    await click("Save changes");
    await dialog.waitFor({ state: "hidden" });
    await page.locator("article[aria-busy=false]").waitFor();
  }
  async function signIn(name, pw) {
    await page.getByLabel("Username", { exact: true }).fill(name);
    await page.getByLabel("Password", { exact: true }).fill(pw);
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
  await click("Users");
  await click("Create user");
  const pw = randomBytes(24).toString("hex");
  await page.getByLabel("Username", { exact: true }).fill("audit-user");
  await page.getByLabel("Initial password").fill(pw);
  await click("Add grant");
  await dialog.getByRole("combobox", { name: "Role" }).selectOption({ label: "Auditors" });
  await save();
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
  assert(
    await page.evaluate(() => [localStorage.length, sessionStorage.length].every((x) => x === 0)),
  );
  await click("Sign out");
  await signIn("audit-user", pw);
  await page.getByText(/Only an authorized local administrator/).waitFor();
  await page.getByLabel("Workspace").selectOption("review");
  await signIn("audit-user", pw);
  await page.getByText("No completed assessments in your review scope.").waitFor();
  await click("Sign out");
  await page.getByLabel("Workspace").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS browser",
    browser.version(),
    "admin role, permission update, team membership and removal, scoped grants, credential issuance and revocation, narrow viewport, logout and non-admin denial",
  );
} finally {
  await browser.close();
}
