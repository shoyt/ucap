import { randomBytes } from "node:crypto";
import { existsSync, statSync, writeFileSync } from "node:fs";

const paths = ["db", "api", "worker", "bootstrap"].map((name) => `/run/${name}/password`);
const key = "/run/keys/local.1.key";
const present = [...paths, key].filter((path) => existsSync(path));
if (present.length && present.length !== 5)
  throw Error("Incomplete secret set. Restore original volumes.");
if (!present.length && process.argv.length === 2) {
  for (const path of paths)
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o444 });
  writeFileSync(key, randomBytes(32), { flag: "wx", mode: 0o400 });
}
for (const path of [...paths, key])
  if (statSync(path).size !== (path === key ? 32 : 64)) throw Error("Invalid secret size");

if (process.argv.length > 2) {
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
  const bytes = randomBytes(32);
  try {
    writeFileSync(`/run/keys/local.${raw}.key`, bytes, { flag: "wx", mode: 0o400, flush: true });
  } finally {
    bytes.fill(0);
  }
  console.log(`Staged key version ${raw}. Protect a separate recovery copy before activation.`);
}
