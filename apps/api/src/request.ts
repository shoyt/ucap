import type { Request } from "express";
import { Problem } from "./problem.js";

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
    ].some((name) => {
      const length = req.headersDistinct[name]?.length;
      return length !== undefined && length > 1;
    })
  )
    throw new Problem(400, "BAD_REQUEST");
}

// Validate bounded JSON grammar first, then inspect complete string and
// structural tokens without hand-managed offsets or recursive descent.
// The parsed value is returned only after duplicate-key and depth checks.
function unambiguousJson(source: string): unknown {
  const value: unknown = JSON.parse(source);
  const objects: Set<string>[] = [];
  let previous = "";
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\]:]/g)) {
    if (token === "{" || token === "[") {
      if (objects.length >= MAX_DEPTH) throw Error("JSON depth");
      objects.push(new Set());
    } else if (token === "}" || token === "]") {
      objects.pop();
    } else if (token === ":") {
      // Valid JSON grammar guarantees that the previous complete token is
      // the quoted member name; colons within string tokens are not matched.
      const key: string = JSON.parse(previous);
      const keys = objects.at(-1);
      if (!keys || keys.has(key)) throw Error("JSON duplicate key");
      keys.add(key);
    }
    previous = token;
  }
  return value;
}

export async function readBody(
  req: Pick<Request, "headers"> & AsyncIterable<Buffer>,
  hasBody: boolean,
): Promise<unknown> {
  if (!hasBody) {
    const length = req.headers["content-length"];
    if (
      req.headers["transfer-encoding"] !== undefined ||
      (length !== undefined && !/^0+$/.test(length))
    )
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
