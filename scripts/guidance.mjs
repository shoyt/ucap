// Read the assessment response from the operator's local pipeline. No provider is configured.
import { guidance } from "@ucap/core";

try {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 65536) throw Error("Report too large");
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const assessment = input.assessment ?? input;
  if (assessment.status !== "completed" || !assessment.report) throw Error("No completed report");
  console.log(JSON.stringify(await guidance(assessment.report)));
} catch {
  console.error("Expected a completed fixture report on stdin.");
  process.exitCode = 1;
}
