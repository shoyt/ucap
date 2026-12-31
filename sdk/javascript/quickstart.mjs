// Disposable CI only. Read a local login from stdin. Never include credentials in argv.

import { randomUUID } from "node:crypto";
import { Ucap, UcapError } from "@ucap/client";

const [, , baseUrl, operation, id, key] = process.argv;
async function run() {
  const credentials = JSON.parse(await new Response(process.stdin).text());
  const client = await Ucap.login({ baseUrl }, credentials);
  try {
    if (operation === "submit" && id === "--authorize-read-only") {
      const [register, start] = key?.split(",") ?? [randomUUID(), randomUUID()];
      if (!register || !start || register === start) throw Error("Invalid request IDs");
      console.error(`Registration and start request IDs ${register},${start}`);
      const asset = await client.register(
        { name: "SDK smoke", fixture: "good", authorizeReadOnly: true },
        { key: register },
      );
      const job = await client.start(asset.id, { key: start });
      console.log(JSON.stringify({ assetId: asset.id, assessmentId: job.id }));
    } else if (operation === "gate" && id) {
      const job = await client.wait(id);
      if (job.status !== "completed" || !job.report) throw Error("No completed assessment");
      const evidence = await client.evidence(job.report.evidenceId);
      const passed =
        job.report.gate === "pass" &&
        job.assessmentId === id &&
        evidence.evidenceId === job.report.evidenceId &&
        evidence.manifest.assessmentId === id &&
        evidence.manifest.assetId === job.assetId &&
        evidence.manifest.snapshotDigest === job.report.manifest.snapshotDigest;
      console.log(
        JSON.stringify({ assessmentId: id, passed, findings: job.report.findings.length }),
      );
      if (!passed) process.exitCode = 1;
    } else throw Error("Expected submit or gate");
  } finally {
    await client.logout();
  }
}
run().catch((e) => {
  console.error(
    e instanceof UcapError
      ? `UCAP ${e.status} ${e.code} ${e.correlationId ?? ""}`
      : "UCAP check incomplete",
  );
  process.exitCode = 2;
});
