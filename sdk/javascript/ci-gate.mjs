// CI adapter for an already signed event. Never reads a private signing key.
import { Ucap, UcapError } from "./index.mjs";

const [baseUrl, assetId, reconcile, ...extra] = process.argv.slice(2);
try {
  if (!baseUrl || !assetId || extra.length || (reconcile && reconcile !== "--reconcile"))
    throw Error("INVALID_ARGUMENT");
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8192) throw Error("LIMIT");
    chunks.push(chunk);
  }
  const { token, event } = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
  const client = new Ucap({ baseUrl, token });
  if (!reconcile) await client.submitCiEvent(assetId, event);
  const result = await client.ciGate(assetId, event);
  console.log(JSON.stringify(result));
  process.exitCode = result.gate === "pass" ? 0 : 1;
} catch (error) {
  console.log(
    JSON.stringify({
      gate: "blocked",
      code: error instanceof UcapError ? error.code : "CI_UNAVAILABLE",
    }),
  );
  process.exitCode = 2;
}
