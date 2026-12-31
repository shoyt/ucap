import { stdin } from "node:process";
import { createVerifier } from "./credentials.js";

// This one-shot container has no network, database role or secret mounts.
// Only the trusted operator receives the verifier over the attached pipe.
try {
  if (stdin.isTTY || process.argv.length !== 2) throw Error();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of stdin) {
    bytes += chunk.length;
    if (bytes > 4096) throw Error();
    chunks.push(chunk);
  }
  const input: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  const { name, salt, hash } = await createVerifier(input);
  process.stdout.write(
    JSON.stringify({ name, salt: salt.toString("hex"), hash: hash.toString("hex") }),
  );
} catch {
  process.exitCode = 1;
}
