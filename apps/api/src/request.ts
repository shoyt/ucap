import type { Request } from "express";
import { Problem } from "./resources.js";

const MAX_BODY = 8192;
const MAX_DEPTH = 32;

export function checkRequestHeaders(req: Pick<Request, "url" | "headersDistinct">) {
  if (
    req.url.includes("?") ||
    [
      "authorization",
      "idempotency-key",
      "content-type",
      "content-length",
      "transfer-encoding",
    ].some((name) => (req.headersDistinct[name]?.length ?? 0) > 1)
  )
    throw new Problem(400, "BAD_REQUEST");
}

// Native JSON.parse validates grammar. This bounded, non-recursive pass prevents
// its last-value-wins behavior from making authorization and request intent
// ambiguous. Decoding each key also catches escaped equivalents.
function unambiguousJson(source: string): unknown {
  const objects: Set<string>[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{" || ch === "[") {
      if (objects.length >= MAX_DEPTH) throw Error("JSON depth");
      objects.push(new Set());
    } else if (ch === "}" || ch === "]") {
      objects.pop();
    } else if (ch === '"') {
      const start = i;
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === "\\") i++;
      }
      const end = i + 1;
      while (/[ \t\r\n]/.test(source[i + 1] ?? "")) i++;
      if (source[i + 1] === ":") {
        const key: string = JSON.parse(source.slice(start, end));
        const keys = objects.at(-1);
        if (!keys || keys.has(key)) throw Error("JSON duplicate key");
        keys.add(key);
      }
    }
  }
  return JSON.parse(source);
}

export async function readBody(
  req: Pick<Request, "headers"> & AsyncIterable<Buffer>,
  hasBody: boolean,
): Promise<unknown> {
  if (!hasBody) {
    if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0)
      throw new Problem(400, "BODY_UNEXPECTED");
    return;
  }
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw new Problem(415, "JSON_REQUIRED");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) throw new Problem(413, "LIMIT");
    chunks.push(chunk);
  }
  try {
    return unambiguousJson(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new Problem(400, "BAD_JSON");
  }
}
