// Fixed verification-only process, invoked against the disposable worker.
// Drain only complete, privately-owned first-party trace files, never logs.
import assert from "node:assert/strict";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from "node:fs";

const OUT = "/tmp/ucap-child-v8";
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
try {
  if (existsSync(OUT)) {
    const dir = lstatSync(OUT);
    assert(dir.isDirectory() && dir.uid === process.getuid?.() && (dir.mode & 0o777) === 0o700);
    const names = readdirSync(OUT).sort();
    assert(names.length <= 1024);
    let bytes = 0;
    for (const name of names) {
      const [id, suffix, extra] = name.split(".");
      assert(idPattern.test(id) && extra === undefined && ["pending", "json"].includes(suffix));
      const path = `${OUT}/${name}`;
      if (suffix === "pending") {
        // Atomic writers can be in flight; a stranded partial file is a failure.
        let info;
        try {
          info = lstatSync(path);
        } catch (error) {
          if (error?.code === "ENOENT") continue; // Renamed during directory listing.
          throw error;
        }
        assert(
          info.isFile() && info.uid === process.getuid?.() && Date.now() - info.mtimeMs < 10000,
        );
        continue;
      }
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      let raw;
      try {
        const info = fstatSync(fd);
        assert(
          info.isFile() &&
            info.uid === process.getuid?.() &&
            info.nlink === 1 &&
            (info.mode & 0o777) === 0o600 &&
            info.size > 0 &&
            info.size <= 262144,
        );
        bytes += info.size + 1;
        assert(bytes <= 16 * 1024 * 1024);
        raw = readFileSync(fd, "utf8");
        assert(Buffer.byteLength(raw) === info.size && JSON.parse(raw).id === id);
      } finally {
        closeSync(fd);
      }
      process.stdout.write(`${raw}\n`);
      unlinkSync(path);
    }
  }
} catch {
  console.error("Disposable child coverage drain refused");
  process.exitCode = 1;
}
