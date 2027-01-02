import { stdin } from "node:process";
import { createVerifier } from "./credentials.js";
import { readCredentialInput } from "./input.js";

// This one-shot container has no network, database role or secret mounts.
// Only the trusted operator receives the verifier over the attached pipe.
try {
  if (stdin.isTTY || process.argv.length !== 2) throw Error();
  const input = await readCredentialInput(stdin);
  const { name, salt, hash } = await createVerifier(input);
  process.stdout.write(
    JSON.stringify({ name, salt: salt.toString("hex"), hash: hash.toString("hex") }),
  );
} catch {
  process.exitCode = 1;
}
