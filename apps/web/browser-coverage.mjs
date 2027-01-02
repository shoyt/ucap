// Disposable-browser-only raw V8 evidence. Never retain script text, URLs,
// anonymous scripts, DOM, coverage of injected test expressions, or credentials.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const assets = fileURLToPath(new URL("./dist/assets/", import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function startBrowserCoverage(
  page,
  base,
  enabled = process.env.UCAP_RUNTIME_COVERAGE === "1",
) {
  if (!enabled) return;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  const origin = new URL(base).origin;
  const names = (await readdir(assets)).filter((name) => /^[a-zA-Z0-9_-]+\.js$/.test(name)).sort();
  assert.ok(names.length > 0 && names.length <= 32);
  const expected = new Map();
  for (const name of names) {
    const bytes = await readFile(join(assets, name));
    assert.ok(bytes.length <= 8 * 1024 * 1024);
    expected.set(name, { sha256: digest(bytes), length: bytes.toString("utf8").length });
  }
  await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
  return async (out, suite, browserVersion) => {
    assert.ok(["system", "access"].includes(suite));
    const raw = await page.coverage.stopJSCoverage();
    const scripts = {};
    let ranges = 0;
    for (const script of raw) {
      const name = [...expected.keys()].find((name) => script.url === `${origin}/assets/${name}`);
      if (!name) continue;
      const build = expected.get(name);
      assert.ok(!scripts[name] && typeof script.source === "string");
      assert.equal(
        digest(Buffer.from(script.source, "utf8")),
        build.sha256,
        "Browser bundle differs from local build",
      );
      const functions = script.functions.map((fn) => {
        assert.ok(typeof fn.functionName === "string" && fn.functionName.length <= 512);
        assert.ok(typeof fn.isBlockCoverage === "boolean" && fn.ranges.length > 0);
        return {
          functionName: fn.functionName,
          isBlockCoverage: fn.isBlockCoverage,
          ranges: fn.ranges.map(({ startOffset, endOffset, count }) => {
            assert.ok(++ranges <= 250_000);
            assert.ok([startOffset, endOffset, count].every(Number.isSafeInteger));
            assert.ok(
              startOffset >= 0 &&
                startOffset < endOffset &&
                endOffset <= build.length &&
                count >= 0,
            );
            return { startOffset, endOffset, count };
          }),
        };
      });
      assert.ok(functions.some((fn) => fn.ranges.some((range) => range.count > 0)));
      scripts[name] = { sha256: build.sha256, length: build.length, functions };
    }
    assert.deepEqual(Object.keys(scripts).sort(), names, "Missing exact browser bundle coverage");
    await writeFile(
      join(out, `browser-coverage-${suite}.json`),
      JSON.stringify({
        scope: "disposable-chromium-raw-v8",
        qualifies: false,
        suite,
        browserVersion,
        bundleInventory: Object.fromEntries(
          [...expected].map(([name, build]) => [name, build.sha256]),
        ),
        scripts,
      }) + "\n",
    );
  };
}
