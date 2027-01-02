import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";

const paths = ["db", "api", "worker", "bootstrap"].map((name) => `/run/${name}/password`);
const key = "/run/keys/local.1.key";
const required = [...paths, key];

function writeSecret(path, hex) {
  const bytes = randomBytes(32);
  try {
    writeFileSync(path, hex ? bytes.toString("hex") : bytes, {
      flag: "wx",
      mode: hex ? 0o444 : 0o400,
      flush: true,
    });
  } finally {
    bytes.fill(0);
  }
}

function verifyFile(info, hex) {
  if (
    !info?.isFile() ||
    info.nlink !== 1 ||
    (info.mode & 0o7777) !== (hex ? 0o444 : 0o400) ||
    info.size !== (hex ? 64 : 32)
  ) {
    throw Error("Invalid secret file. Restore original volumes.");
  }
}

function verifySecret(path, hex) {
  verifyFile(lstatSync(path, { throwIfNoEntry: false }), hex);
  if (!hex) return;

  // Never follow a replacement symlink or read an unbounded password file.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const bytes = Buffer.alloc(65);
  try {
    verifyFile(fstatSync(fd), true);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    if (
      count !== 64 ||
      !bytes
        .subarray(0, count)
        .every((byte) => (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102))
    ) {
      throw Error("Invalid password material. Restore original volumes.");
    }
  } finally {
    bytes.fill(0);
    closeSync(fd);
  }
}

const present = required.filter((path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined);
if (present.length && present.length !== required.length)
  throw Error("Incomplete secret set. Restore original volumes.");
const initializing = process.argv.length === 3 && process.argv[2] === "initialize";
if (!present.length) {
  if (!initializing) throw Error("Uninitialized secret set. Run the guarded installer.");
  for (const path of paths) writeSecret(path, true);
  writeSecret(key, false);
} else if (initializing) {
  throw Error("Secret set already initialized.");
}
for (const path of required) verifySecret(path, path !== key);

if (process.argv.length > 2 && !initializing) {
  const [, , command, raw] = process.argv;
  if (
    command !== "stage" ||
    !raw ||
    !/^[1-9][0-9]{0,9}$/.test(raw) ||
    Number(raw) < 2 ||
    Number(raw) > 2147483647 ||
    process.argv.length !== 4
  )
    throw Error("Expected stage and a new key version");
  writeSecret(`/run/keys/local.${raw}.key`, false);
  console.log(`Staged key version ${raw}. Protect a separate recovery copy before activation.`);
}
