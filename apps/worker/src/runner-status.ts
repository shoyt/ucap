import { constants } from "node:fs";
import { access, realpath, stat, statfs } from "node:fs/promises";
import { createPool } from "@ucap/core";
import { MountedKeys } from "@ucap/evidence";

const pool = createPool();
try {
  const buffers: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 1024) throw Error("INVALID_STATUS");
    buffers.push(chunk);
  }
  const message = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(buffers)),
  );
  if (
    !message ||
    Object.keys(message).length !== 2 ||
    typeof message.id !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(message.id) ||
    !["ready", "busy", "unavailable", "stopped"].includes(message.state)
  )
    throw Error("INVALID_STATUS");
  const { id, state } = message;
  if (state === "stopped") {
    await pool.query("DELETE FROM runner_status WHERE id=$1", [id]);
  } else {
    if (state !== "unavailable") {
      // This is a non-destructive dependency probe, not a synthetic assessment.
      // Reject unavailable active key or exhausted storage before accepting work.
      const { rows } = await pool.query<{ version: number }>(
        "SELECT version FROM evidence_key_versions WHERE active AND uses<1048576",
      );
      const [active] = rows;
      if (rows.length !== 1 || !active) throw Error("KEY_UNAVAILABLE");
      const key = await new MountedKeys("/run/keys").get(active.version);
      key.fill(0);
      const root = await realpath("/evidence");
      const info = await stat(root);
      if (
        root !== "/evidence" ||
        !info.isDirectory() ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o777) !== 0o700
      )
        throw Error("STORAGE_UNAVAILABLE");
      await access(root, constants.W_OK | constants.X_OK);
      const capacity = await statfs(root);
      if (capacity.bavail * capacity.bsize < 16777216) throw Error("STORAGE_UNAVAILABLE");
    }
    await pool.query(
      "INSERT INTO runner_status(id,state) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET state=excluded.state,seen_at=clock_timestamp()",
      [id, state],
    );
    await pool.query("DELETE FROM runner_status WHERE seen_at<now()-interval '1 hour'");
  }
  console.log(JSON.stringify({ status: "ok" }));
} catch {
  process.exitCode = 1;
} finally {
  await pool.end();
}
