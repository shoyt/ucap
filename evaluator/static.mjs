import { boundedJson } from "./config.mjs";

// Inspect only the supplied bounded snapshot reader. This never executes target code.
const result = (outcome, detail) => ({ outcome, detail });
const unsupported = (reason) => result("unsupported", reason);

function containerUser(input) {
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
  const match = /^(root|0|[1-9]\d{0,9})(?::(0|[1-9]\d{0,9}))?$/.exec(user.raw);
  if (!match || Number(match[1]) > 2147483647 || Number(match[2]) > 2147483647)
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

function lockConsistency(input) {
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

export function inspectStatic(input) {
  return [
    { procedure: "container-user", ...containerUser(input) },
    { procedure: "lock-consistency", ...lockConsistency(input) },
  ];
}
