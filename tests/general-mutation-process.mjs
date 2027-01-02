// The verification runner owns a fresh process group for each mutant.
// No child output is retained, and a hung worker cannot outlive the test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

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

// The kernel can retain an exited, non-executable zombie in the process
// group until its new parent reaps it. Do not mistake that for a live worker.
// Only public kernel state/group fields are read; no process data is retained.
function liveGroup(group) {
  try {
    process.kill(-group, 0);
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
  const entries = readdirSync("/proc");
  assert.ok(entries.length <= 32768, "Process inventory exceeds bound");
  for (const entry of entries) {
    if (!/^[1-9][0-9]*$/.test(entry)) continue;
    let stat;
    try {
      stat = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ESRCH") continue;
      throw error;
    }
    assert.ok(stat.length <= 4096 && stat.lastIndexOf(")") > 0);
    const [state, , pgid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    assert.ok(state?.length === 1 && /^[0-9]+$/.test(pgid));
    if (Number(pgid) === group && !["Z", "X", "x"].includes(state)) return true;
  }
  return false;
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
      // A live process after the direct child exits is never a valid result.
      if (!refused && child.pid) {
        try {
          if (liveGroup(child.pid)) refuse();
        } catch (error) {
          if (error?.code !== "ESRCH") refuse();
        }
      }
      // Refused runs never count as behavioral detections.
      resolve({ status, signal, refused });
    });
  });
}
