// Reject duplicate object keys (including escaped equivalents) before JSON.parse
// can silently overwrite them. Native parsing remains responsible for grammar.
export function boundedJson(source) {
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
