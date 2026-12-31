import assert from "node:assert/strict";
import fs from "node:fs";

const read = (file) => fs.readFileSync(file, "utf8").trim();

// A missing runtime guarantee is a dispatch failure, never a control result.
function checkIsolation() {
  assert.equal(process.getuid(), 65532);
  assert.equal(process.getgid(), 65532);
  assert.deepEqual(fs.readdirSync("/sys/class/net"), ["lo"]);
  const status = read("/proc/self/status");
  assert.match(status, /^CapEff:\s+0+$/m);
  assert.match(status, /^NoNewPrivs:\s+1$/m);
  assert.match(status, /^Seccomp:\s+2$/m);
  for (const [file, expected] of [
    ["cpu.max", "50000 100000"],
    ["memory.max", "268435456"],
    ["memory.swap.max", "0"],
    ["pids.max", "64"],
  ])
    assert.equal(read(`/sys/fs/cgroup/${file}`), expected);
  const mounts = read("/proc/self/mountinfo")
    .split("\n")
    .map((line) => line.split(" "));
  for (const path of ["/", "/snapshot"]) {
    assert(mounts.some((row) => row[4] === path && row[5].split(",").includes("ro")));
  }
  const mount = mounts.find((row) => row[4] === "/out");
  for (const flag of ["rw", "noexec", "nosuid", "nodev"])
    assert(mount[5].split(",").includes(flag));
  const temp = fs.statfsSync("/out");
  assert.equal(temp.blocks * temp.bsize, 65536);
}

function input(name) {
  const path = `/snapshot/${name}`;
  if (!fs.existsSync(path)) return null;
  const info = fs.lstatSync(path);
  assert(info.isFile() && info.size <= 1048576 && info.nlink === 1);
  return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(path));
}

const result = (outcome, detail) => ({ outcome, detail });
const unsupported = (reason) => result("unsupported", reason);

function containerUser() {
  const file = input("Dockerfile");
  if (file === null) return result("insufficient", "No Dockerfile in the authorized snapshot.");
  const rows = file.split("\n");
  if (rows.length > 4096 || /[^\t\n -~]|\\|<<|^\s*#\s*(syntax|escape|check)\s*=/im.test(file))
    return unsupported("Unsupported Dockerfile syntax or complexity.");
  let seenFrom = false;
  let user;
  for (const [number, row] of rows.entries()) {
    const line = row.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.length > 4096) return unsupported("Dockerfile instruction exceeds 4096 bytes.");
    const instruction =
      /^(FROM|USER|ARG|WORKDIR|ADD|COPY|ENV|RUN|CMD|ENTRYPOINT|EXPOSE|LABEL|VOLUME|HEALTHCHECK|STOPSIGNAL|SHELL)\s+(.+)$/i.exec(
        line,
      );
    if (!instruction) return unsupported("Unknown or malformed Dockerfile instruction.");
    const name = instruction[1].toUpperCase();
    const arg = instruction[2];
    if (name === "FROM") {
      if (!/^[a-z0-9._/:@-]+(?:\s+AS\s+[\w.-]+)?$/i.test(arg))
        return unsupported("Unsupported FROM expression.");
      seenFrom = true;
      user = undefined;
    } else if (!seenFrom && name !== "ARG") {
      return unsupported("Instruction before first FROM.");
    } else if (name === "USER") {
      user = { raw: arg, line: number + 1 };
    }
  }
  if (!user)
    return result("insufficient", "No explicit final-stage USER. Inherited identity unknown.");
  const match = /^(root|0|[1-9]\d{0,9})(?::(?:0|[1-9]\d{0,9}))?$/.exec(user.raw);
  if (!match || Number(match[1]) > 2147483647)
    return unsupported(`Unsupported final-stage USER on line ${user.line}.`);
  return result(
    ["0", "root"].includes(match[1]) ? "failed" : "verified",
    "Dockerfile line " +
      user.line +
      " declares final-stage USER " +
      user.raw +
      ". Effective runtime identity untested.",
  );
}

function object(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

// Reject duplicate object keys (including escaped equivalents) before JSON.parse
// can silently overwrite them. Native parsing remains responsible for grammar.
function boundedJson(source) {
  const stack = [];
  let tokens = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "[" || ch === "{") {
      if (stack.length >= 32 || ++tokens > 50000) throw Error();
      stack.push(new Set());
    } else if (ch === "]" || ch === "}") stack.pop();
    else if (ch === '"') {
      const start = i;
      if (++tokens > 50000) throw Error();
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === "\\") i++;
      }
      const end = i + 1;
      while (/\s/.test(source[i + 1])) i++;
      if (source[i + 1] === ":") {
        const key = JSON.parse(source.slice(start, end));
        const keys = stack.at(-1);
        if (!keys || keys.has(key)) throw Error();
        keys.add(key);
      }
    }
  }
  return JSON.parse(source);
}

function lockConsistency() {
  const pkg = input("package.json");
  const lock = input("package-lock.json");
  if (pkg === null || lock === null)
    return result("insufficient", "Both package.json and package-lock.json are required.");
  let manifest, registry;
  try {
    manifest = boundedJson(pkg);
    registry = boundedJson(lock);
  } catch {
    return unsupported("Malformed, ambiguous or over-complex JSON.");
  }
  if (
    !object(manifest) ||
    registry?.lockfileVersion !== 3 ||
    !object(registry.packages) ||
    !object(registry.packages[""])
  )
    return unsupported("Expected npm lockfile version 3 with root package metadata.");
  const groups = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
  const root = registry.packages[""];
  let checked = 0;
  for (const group of groups) {
    const a = Object.hasOwn(manifest, group) ? manifest[group] : {};
    const b = Object.hasOwn(root, group) ? root[group] : {};
    if (!object(a) || !object(b)) return unsupported("Invalid dependency map.");
    const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    if (names.length > 1024) return unsupported("Too many direct dependencies.");
    for (const name of names) {
      if (name.length > 214 || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name))
        return unsupported("Unsupported direct dependency name.");
      const label = `${group}.${name}`;
      if (!Object.hasOwn(a, name) || !Object.hasOwn(b, name))
        return result("failed", `${label} occurs in only one root dependency map.`);
      const version = a[name];
      if (
        typeof version !== "string" ||
        !/^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/.test(version)
      )
        return unsupported(`${label} is not an exact supported release pin.`);
      if (version !== b[name])
        return result(
          "failed",
          `${label} root declaration differs in lockfile. Manifest pin ${version}.`,
        );
      const entry = registry.packages[`node_modules/${name}`];
      if (entry?.link) return unsupported(`${label} resolves through a link.`);
      if (entry?.version !== version)
        return result(
          "failed",
          `${label} has no matching locked node_modules entry for ${version}.`,
        );
      checked++;
    }
  }
  if (!checked) return result("insufficient", "No direct root pins to compare.");
  return result(
    "verified",
    checked +
      " exact root dependency pins match both lockfile v3 root metadata and node_modules entries. Workspaces and transitive dependencies untested.",
  );
}

checkIsolation();
const observations = [
  { procedure: "container-user", ...containerUser() },
  { procedure: "lock-consistency", ...lockConsistency() },
];
const output = JSON.stringify({ version: 1, observations });
fs.writeFileSync("/out/result.json", output, { flag: "wx", mode: 0o600 });
process.stdout.write(output);
