import { IdentityError } from "./credentials.js";

const MAX_CREDENTIAL_BYTES = 4096;

// Both callers accept only a flat username/password object. Native parsing
// checks grammar, then scanning complete string tokens detects duplicate keys
// including escapes. Do not reinterpret colons inside quoted password text.
export async function readCredentialInput(input: AsyncIterable<Buffer>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > MAX_CREDENTIAL_BYTES) throw new IdentityError(400, "INVALID_REQUEST");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  try {
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(source);
    const keys = new Set<string>();
    for (const token of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"/g)) {
      if (!/^[ \t\r\n]*:/.test(source.slice((token.index ?? 0) + token[0].length))) continue;
      const key: string = JSON.parse(token[0]);
      if (keys.has(key)) throw Error("Ambiguous credential member");
      keys.add(key);
    }
    return value;
  } catch {
    throw new IdentityError(400, "INVALID_REQUEST");
  } finally {
    bytes.fill(0);
  }
}
