// Real Chromium against the exact static build on an ephemeral loopback port.
// No server data, login, credentials, Docker access, or synthetic assessment.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { startBrowserCoverage } from "../apps/web/browser-coverage.mjs";

const dist = new URL("../apps/web/dist/", import.meta.url);
const names = await readdir(new URL("./assets/", dist));
let change = false;
const server = createServer(async (req, res) => {
  try {
    const file =
      req.url === "/" ? "index.html" : names.find((name) => req.url === `/assets/${name}`);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    const bytes = await readFile(new URL(file === "index.html" ? file : `assets/${file}`, dist));
    res.setHeader(
      "Content-Type",
      file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html",
    );
    res.end(
      change && file.endsWith(".js")
        ? Buffer.concat([bytes, Buffer.from("\n// changed\n")])
        : bytes,
    );
  } catch {
    res.writeHead(500).end();
  }
});
await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
const folder = await mkdtemp(join(tmpdir(), "ucap-chromium-"));
let browser;
try {
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  browser = await chromium.launch(
    process.env.UCAP_CHROMIUM
      ? { executablePath: process.env.UCAP_CHROMIUM, headless: true }
      : { channel: "chrome", headless: true },
  );
  const page = await browser.newPage();
  assert.equal(await startBrowserCoverage(page, base, false), undefined);
  await assert.rejects(() => startBrowserCoverage(page, "http://example.com/v1", true));
  const finish = await startBrowserCoverage(page, base, true);
  await page.goto(new URL(base).origin);
  await page.getByLabel("Workspace").waitFor();
  await finish(folder, "system", browser.version());
  const report = JSON.parse(await readFile(join(folder, "browser-coverage-system.json"), "utf8"));
  assert.ok(Object.keys(report.scripts).length > 0);
  for (const script of Object.values(report.scripts)) {
    assert.deepEqual(Object.keys(script).sort(), ["functions", "length", "sha256"]);
    assert.ok(script.functions.some((fn) => fn.ranges.some((range) => range.count === 0)));
  }
  await page.close();
  change = true;
  const altered = await browser.newPage();
  const reject = await startBrowserCoverage(altered, base, true);
  await altered.goto(new URL(base).origin);
  await altered.getByLabel("Workspace").waitFor();
  await assert.rejects(() => reject(folder, "access", browser.version()), /bundle differs/);
  console.log(
    "PASS real Chromium exact static build ranges; altered bundle and external host denied",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(folder, { recursive: true, force: true });
}
