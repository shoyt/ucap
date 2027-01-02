// Independent actual process controls, not mutant detections.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBounded } from "./general-mutation-process.mjs";

const root = mkdtempSync(join(tmpdir(), "ucap-mutant-process-"));
try {
  const options = {
    cwd: root,
    env: { HOME: root, PATH: process.env.PATH, LANG: "C.UTF-8" },
    timeout: 1000,
    outputLimit: 1024,
  };
  const run = (code, extra = {}) =>
    runBounded(process.execPath, ["-e", code], { ...options, ...extra });
  assert.deepEqual(await run("process.exit(0)"), { status: 0, signal: null, refused: false });
  assert.deepEqual(await run("process.exit(1)"), { status: 1, signal: null, refused: false });
  assert.equal((await run("process.stdout.write('x'.repeat(4096))")).refused, true);
  const marker = join(root, "late-worker");
  const started = join(root, "started-worker");
  const late = [
    'const fs = require("node:fs")',
    `fs.writeFileSync(${JSON.stringify(started)}, "started")`,
    `setTimeout(() => fs.writeFileSync(${JSON.stringify(marker)}, "late"), 2200)`,
  ].join(";");
  const childArgs = JSON.stringify(["-e", late]);
  const parent = [
    `require("node:child_process").spawn(process.execPath, ${childArgs}, {stdio:"inherit"})`,
    "setInterval(()=>{},1000)",
  ].join(";");
  assert.equal((await run(parent, { timeout: 1500 })).refused, true);
  assert.equal(existsSync(started), true, "Descendant startup was not exercised");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(existsSync(marker), false, "Timed-out process group left a running child");
  console.log("PASS bounded mutant process status, output limit, timeout and descendant cleanup");
} finally {
  rmSync(root, { recursive: true, force: true });
}
