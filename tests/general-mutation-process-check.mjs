// Independent actual process controls, not mutant detections.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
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
  // A close event is not enough: a descendant may close its inherited pipes.
  const detachedMarker = join(root, "late-without-pipes");
  const detachedReady = join(root, "ready-without-pipes");
  const detached = [
    'const fs = require("node:fs")',
    `fs.writeFileSync(${JSON.stringify(detachedReady)}, "ready")`,
    `setTimeout(() => fs.writeFileSync(${JSON.stringify(detachedMarker)}, "late"), 2000)`,
  ].join(";");
  const detachedParent = [
    'const fs = require("node:fs")',
    `const child = require("node:child_process").spawn(process.execPath, ${JSON.stringify(["-e", detached])}, {stdio:"ignore"})`,
    "child.unref()",
    `const poll = setInterval(() => { if (fs.existsSync(${JSON.stringify(detachedReady)})) { clearInterval(poll); process.exit(0) } }, 20)`,
  ].join(";");
  assert.equal((await run(detachedParent, { timeout: 4000 })).refused, true);
  assert.equal(existsSync(detachedReady), true);
  const [ordinary, overflow] = await Promise.all([
    run("setTimeout(() => process.exit(0), 300)", { timeout: 3000 }),
    run("process.stdout.write('x'.repeat(4096))"),
  ]);
  assert.deepEqual(ordinary, { status: 0, signal: null, refused: false });
  assert.equal(overflow.refused, true, "An independent refusal must not affect another group");

  // Signal the actual coordinator only after both independent workers are
  // running. Its cancellation handler must kill both detached process groups.
  const ready = [join(root, "ready-a"), join(root, "ready-b")];
  const markers = [join(root, "late-a"), join(root, "late-b")];
  const workers = ready.map((path, index) =>
    [
      'const fs = require("node:fs")',
      `fs.writeFileSync(${JSON.stringify(path)}, "ready")`,
      `setTimeout(() => fs.writeFileSync(${JSON.stringify(markers[index])}, "late"), 4000)`,
    ].join(";"),
  );
  const coordinator = [
    `import { runBounded } from ${JSON.stringify(new URL("./general-mutation-process.mjs", import.meta.url).href)}`,
    `const options = ${JSON.stringify({ ...options, timeout: 8000 })}`,
    `await Promise.all(${JSON.stringify(workers)}.map(code => runBounded(process.execPath, ["-e", code], options)))`,
  ].join(";\n");
  const supervisor = spawn(process.execPath, ["--input-type=module", "-e", coordinator], {
    cwd: root,
    env: options.env,
    stdio: "ignore",
  });
  const closed = once(supervisor, "close");
  try {
    const deadline = Date.now() + 5000;
    while (!ready.every(existsSync) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(ready.every(existsSync), "Both independent groups must have started");
    assert.equal(supervisor.kill("SIGTERM"), true);
    assert.deepEqual(await closed, [1, null]);
    await new Promise((resolve) => setTimeout(resolve, 4100));
    assert.ok(
      markers.every((path) => !existsSync(path)),
      "Signal left a running worker",
    );
    assert.equal(existsSync(detachedMarker), false, "Closed pipes left a running worker");
  } finally {
    if (supervisor.exitCode === null && supervisor.signalCode === null) {
      supervisor.kill("SIGTERM");
      await closed;
    }
  }
  console.log("PASS bounded mutant process status, output limit, timeout and descendant cleanup");
  console.log(
    "PASS concurrent group independence, closed-pipe refusal and coordinator cancellation",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
