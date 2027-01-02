// The verification runner owns a fresh process group for each mutant.
// No child output is retained, and a hung worker cannot outlive the test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

// Cancellation is shared across the small, isolated target-worker pool. Every
// registered process group is refused before the coordinator exits.
const active = new Set();
function cancelAll() {
  for (const refuse of active) refuse();
  process.exit(1);
}
function register(refuse) {
  if (active.size === 0) {
    process.on("SIGINT", cancelAll);
    process.on("SIGTERM", cancelAll);
  }
  active.add(refuse);
}
function unregister(refuse) {
  active.delete(refuse);
  if (active.size === 0) {
    process.removeListener("SIGINT", cancelAll);
    process.removeListener("SIGTERM", cancelAll);
  }
}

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
    const timer = setTimeout(refuse, timeout);
    register(refuse);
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
      unregister(refuse);
      // A descendant could close its inherited pipes while continuing to run.
      // A surviving group after the direct child exits is never a valid result.
      if (!refused && child.pid) {
        try {
          process.kill(-child.pid, 0);
          refuse();
        } catch (error) {
          if (error?.code !== "ESRCH") refuse();
        }
      }
      // Refused runs never count as behavioral detections.
      resolve({ status, signal, refused });
    });
  });
}
