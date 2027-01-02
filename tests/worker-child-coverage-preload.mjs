// Verification-only preload embedded in the disposable Compose override.
// In-process inspector, no listening socket and no capture of runtime values.
const ROOT = "/opt/ucap";
const OUT = "/tmp/ucap-child-v8";
const entrypoint = process.argv[1];
const allowed = /^(?:claim|finish|heartbeat|runner-status|health)\.js$/;
const prefix = `${ROOT}/apps/worker/dist/`;
if (entrypoint?.startsWith(prefix) && allowed.test(entrypoint.slice(prefix.length))) {
  const { Session } = await import("node:inspector/promises");
  const { mkdirSync, lstatSync, writeFileSync, renameSync } = await import("node:fs");
  const { randomUUID } = await import("node:crypto");
  const { pathToFileURL } = await import("node:url");
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  process.once("beforeExit", async (exitCode) => {
    try {
      const { result } = await session.post("Profiler.takePreciseCoverage");
      const urlPrefix = `${pathToFileURL(ROOT).href}/`;
      const retained = result
        .filter(
          (script) =>
            script.url.startsWith(urlPrefix) &&
            /^(?:apps\/(?:api|worker)|packages\/[a-z-]+)\/dist\/[a-zA-Z0-9_-]+\.js$/.test(
              script.url.slice(urlPrefix.length),
            ),
        )
        .map(({ url, functions }) => ({ url, functions }));
      if (!retained.some((script) => script.url === pathToFileURL(entrypoint).href))
        throw Error("Missing child source");
      const id = randomUUID();
      const payload = JSON.stringify({
        id,
        entrypoint: entrypoint.slice(ROOT.length + 1),
        exitCode,
        result: retained,
      });
      if (Buffer.byteLength(payload) > 262144) throw Error("Child capture bound");
      mkdirSync(OUT, { mode: 0o700, recursive: true });
      const dir = lstatSync(OUT);
      if (!dir.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o777) !== 0o700)
        throw Error("Unsafe child coverage directory");
      const pending = `${OUT}/${id}.pending`;
      writeFileSync(pending, payload, { flag: "wx", mode: 0o600 });
      renameSync(pending, `${OUT}/${id}.json`);
    } catch {
      // No underlying exception, commands, arguments or data in diagnostics.
      console.error("Disposable child coverage capture refused");
      process.exitCode = 1;
    } finally {
      session.disconnect();
    }
  });
}
