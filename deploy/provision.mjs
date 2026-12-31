import { randomBytes } from "node:crypto";
import { existsSync, statSync, writeFileSync } from "node:fs";

const paths = ["db", "api", "worker", "bootstrap"].map((name) => `/run/${name}/password`);
const key = "/run/keys/local.1.key";
const present = [...paths, key].filter((path) => existsSync(path));
if (present.length && present.length !== 5)
  throw Error("Incomplete secret set. Restore original volumes.");
if (!present.length) {
  for (const path of paths)
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o444 });
  writeFileSync(key, randomBytes(32), { flag: "wx", mode: 0o400 });
}
for (const path of [...paths, key])
  if (statSync(path).size !== (path === key ? 32 : 64)) throw Error("Invalid secret size");
