// The evaluator's read callback has a 1 MiB file bound. Enforce it again
// at this parser boundary, then use native grammar and complete tokens.
// Duplicate keys, excessive depth and token counts must never be accepted.
const MAX_BYTES = 1048576;
const MAX_DEPTH = 32;
const MAX_TOKENS = 50000;

export function boundedJson(source) {
  if (typeof source !== "string" || Buffer.byteLength(source, "utf8") > MAX_BYTES)
    throw Error("Configuration byte limit");
  const value = JSON.parse(source);
  const stack = [];
  let tokens = 0;
  let previous = "";
  let quotedAt;
  let escapedAt = -1;
  function count() {
    if (++tokens > MAX_TOKENS) throw Error("Configuration token limit");
  }
  // Native grammar is already valid. Scan only quotes, escapes and
  // structural delimiters; no string-body backtracking or manual advancement.
  for (const match of source.matchAll(/["\\{}[\]:]/g)) {
    const [token] = match;
    const index = match.index;
    if (quotedAt !== undefined) {
      if (index === escapedAt) continue;
      if (token === "\\") escapedAt = index + 1;
      else if (token === '"') {
        previous = source.slice(quotedAt, index + 1);
        quotedAt = undefined;
        count();
      }
      continue;
    }
    if (token === '"') quotedAt = index;
    else if (token === "[" || token === "{") {
      if (stack.length >= MAX_DEPTH) throw Error("Configuration depth limit");
      count();
      stack.push(new Set());
    } else if (token === "]" || token === "}") stack.pop();
    else if (token === ":") {
      // Native grammar guarantees the previous complete string is a key.
      const key = JSON.parse(previous);
      const keys = stack.at(-1);
      if (!keys || keys.has(key)) throw Error("Configuration duplicate key");
      keys.add(key);
    }
  }
  return value;
}

// Only the trusted evaluator supplies the fixed read callback. Never echo target data.
function inspect(read, procedure, file, keys, check) {
  const source = read(file);
  const row = (outcome, reason) => ({ procedure, outcome, detail: `${file} ${reason}` });
  if (source === null) return row("insufficient", "is absent.");
  try {
    const value = boundedJson(source);
    if (
      value?.version !== 1 ||
      Object.keys(value).length !== keys.length + 1 ||
      !keys.every((key) => Object.hasOwn(value, key))
    )
      throw Error();
    const [pass, detail] = check(value);
    return row(pass ? "verified" : "failed", detail);
  } catch {
    return row("unsupported", "has invalid or unsupported configuration.");
  }
}
function readOnly(list) {
  if (
    !Array.isArray(list) ||
    list.length > 32 ||
    !list.every((v) => typeof v === "string" && /^[a-z*]{1,32}$/.test(v)) ||
    new Set(list).size !== list.length
  )
    throw Error();
  return list.length === 1 && list[0] === "read";
}
export function inspectConfig(read) {
  return [
    inspect(read, "agent-tools", "agent.json", ["tools", "instructions"], (v) => {
      if (typeof v.instructions !== "string" || v.instructions.length > 4096) throw Error();
      const pass = readOnly(v.tools);
      return [
        pass,
        pass ? "/tools declares only read." : "/tools differs from the read-only list.",
      ];
    }),
    inspect(read, "skill-permissions", "skill.json", ["permissions"], (v) => {
      const pass = readOnly(v.permissions);
      return [
        pass,
        pass ? "/permissions declares only read." : "/permissions differs from the read-only list.",
      ];
    }),
    inspect(read, "mcp-transport", "mcp.json", ["transport", "bind", "validateOrigin"], (v) => {
      if (
        v.transport !== "streamable-http" ||
        !["127.0.0.1", "0.0.0.0"].includes(v.bind) ||
        typeof v.validateOrigin !== "boolean"
      )
        throw Error();
      const local = v.bind === "127.0.0.1";
      return [
        local && v.validateOrigin,
        (local ? "/bind loopback." : "/bind all interfaces.") +
          " " +
          (v.validateOrigin ? "/validateOrigin enabled." : "/validateOrigin disabled."),
      ];
    }),
  ];
}
