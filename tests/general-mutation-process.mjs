// The verification runner owns a fresh process group for each mutant.
// No child output is retained, and a hung worker cannot outlive the test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

export function runBounded(command, args, { cwd, env, timeout, outputLimit }) {
  assert.equal(process.platform, "linux", "Disposable Linux mutation host required");
  assert.ok(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 30000);
  assert.ok(Number.isSafeInteger(outputLimit) && outputLimit > 0 && outputLimit <= 1024 * 1024);
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let refused = false;
    let bytes = 0;
    const killGroup = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error?.code !== "ESRCH") refused = true;
      }
    };
    const refuse = () => {
      if (refused) return;
      refused = true;
      killGroup();
    };
    const cancel = () => {
      refuse();
      process.exit(1);
    };
    const timer = setTimeout(refuse, timeout);
    process.once("SIGINT", cancel);
    process.once("SIGTERM", cancel);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > outputLimit) refuse();
      });
      stream.on("error", refuse);
    }
    child.on("error", refuse);
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      process.removeListener("SIGINT", cancel);
      process.removeListener("SIGTERM", cancel);
      // After normal exit, no inherited pipes remain. Refused runs have
      // already killed the group and never count as behavioral detections.
      resolve({ status, signal, refused });
    });
  });
}
