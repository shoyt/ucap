import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
export const profile = "fixture@1.0.0";
const fixtures: unknown = JSON.parse(readFileSync("contracts/fixtures.json", "utf8"));
const repositories: unknown = JSON.parse(readFileSync("contracts/repository-sources.json", "utf8"));
export type GitSource = {
  repositoryId: string;
  commit: string;
  commitSha256: string;
  tree: string;
  contentDigest: string;
};
function isGitSource(value: unknown): value is GitSource {
  return (
    record(value, ["repositoryId", "commit", "commitSha256", "tree", "contentDigest"]) &&
    value.repositoryId === "ucap.synthetic.git.good.v1" &&
    typeof value.commit === "string" &&
    /^[a-f0-9]{40}$/.test(value.commit) &&
    typeof value.tree === "string" &&
    /^[a-f0-9]{40}$/.test(value.tree) &&
    typeof value.commitSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(value.commitSha256) &&
    typeof value.contentDigest === "string" &&
    /^[a-f0-9]{64}$/.test(value.contentDigest)
  );
}
export function sourceFor(fixture: string): GitSource | undefined {
  if (fixture !== "git-good" && fixture !== "git-bad") return;
  if (!record(repositories, ["git-good", "git-bad"]) || !isGitSource(repositories[fixture]))
    throw Error("INVALID_SOURCE");
  return { ...repositories[fixture] };
}
export function sourcePin(source: GitSource) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        source.repositoryId,
        source.commit,
        source.commitSha256,
        source.tree,
        source.contentDigest,
      ]),
    )
    .digest("hex");
}
export function validSourceBinding(fixture: string, digest: string, source: unknown) {
  const approved = sourceFor(fixture);
  return approved
    ? isGitSource(source) && sourcePin(source) === digest && sourcePin(approved) === digest
    : source === undefined;
}
export function snapshot(fixture: string): string | undefined {
  if (
    !fixtures ||
    typeof fixtures !== "object" ||
    Array.isArray(fixtures) ||
    !Object.hasOwn(fixtures, fixture)
  )
    return;
  const digest: unknown = Reflect.get(fixtures, fixture);
  if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) return;
  const source = sourceFor(fixture);
  if (source && sourcePin(source) !== digest) return;
  return digest;
}
export const procedures = ["container-user", "lock-consistency"] as const;
export const aiProfile = "ai-static@1.0.0";
export function profileFor(fixture: string) {
  return fixture === "ai-good" || fixture === "ai-bad" ? aiProfile : profile;
}
const aiProcedures = ["agent-tools", "skill-permissions", "mcp-transport"] as const;
type Procedure = (typeof procedures)[number] | (typeof aiProcedures)[number];
function requiredProcedures(selected: string): readonly Procedure[] {
  if (selected === profile) return procedures;
  if (selected === aiProfile) return aiProcedures;
  throw Error("INVALID_PROFILE");
}
type Outcome = "verified" | "failed" | "unsupported" | "insufficient";
export type Observation = { procedure: Procedure; outcome: Outcome; detail: string };
export type Evaluation = { version: 1; observations: Observation[] };
function record(input: unknown, keys: string[]): input is Record<string, unknown> {
  return (
    !!input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).length === keys.length &&
    keys.every((k) => Object.hasOwn(input, k))
  );
}
export function validateResult(
  value: unknown,
  selected: string = profile,
): asserts value is Evaluation {
  const required = requiredProcedures(selected);
  const invalid = new Error("INVALID_RESULT");
  if (
    !record(value, ["version", "observations"]) ||
    value.version !== 1 ||
    !Array.isArray(value.observations) ||
    value.observations.length !== required.length
  )
    throw invalid;
  const remaining = new Set<string>(required);
  for (const item of value.observations) {
    if (
      !record(item, ["procedure", "outcome", "detail"]) ||
      typeof item.procedure !== "string" ||
      !remaining.delete(item.procedure) ||
      typeof item.outcome !== "string" ||
      !["verified", "failed", "unsupported", "insufficient"].includes(item.outcome) ||
      typeof item.detail !== "string" ||
      !/^[ -~]{1,512}$/.test(item.detail) ||
      !item.detail.trim()
    )
      throw invalid;
  }
}
export type Rule = {
  procedure: Procedure;
  controlId: string;
  weight: number;
  mandatory: boolean;
  critical: boolean;
  requirement: string;
  relatedTask: string;
  limitation: string;
};
export async function rules(pool: Pool, selected: string = profile) {
  return (
    await pool.query<Rule>(
      `SELECT procedure_id AS procedure,control_id AS "controlId",weight,mandatory,critical,requirement,
 framework_id||'@'||version||':'||original_id AS "relatedTask",limitation
 FROM profile_rules WHERE profile=$1 ORDER BY control_id`,
      [selected],
    )
  ).rows;
}
export type Decision = {
  controlId: string;
  state: Outcome | "unassessed" | "stale" | "notApplicable" | "unknown";
  approval?: { by: string; reason: string; assessmentId: string };
};
// Only a trusted policy supplies this context. Evaluation output cannot set approvals.
type ApplicabilityAuthority = {
  assessmentId: string;
  assessor: string;
  approvers: ReadonlySet<string>;
};
export function calculate(
  scope: Rule[],
  decisions: Decision[],
  authority?: ApplicabilityAuthority,
) {
  const inputs = new Map(decisions.map((d) => [d.controlId, d]));
  if (
    inputs.size !== decisions.length ||
    new Set(scope.map((r) => r.controlId)).size !== scope.length
  )
    throw Error("DUPLICATE_CONTROL");
  let verified = 0,
    conclusive = 0,
    total = 0;
  const blockers: string[] = [];
  for (const rule of scope) {
    const { controlId, weight } = rule;
    if (!Number.isSafeInteger(weight) || weight < 1 || !Number.isSafeInteger(total + weight))
      throw Error("INVALID_WEIGHT");
    const decision = inputs.get(controlId);
    inputs.delete(controlId);
    const state = decision?.state ?? "unassessed";
    if (
      state === "notApplicable" &&
      decision?.approval?.by.trim() &&
      decision.approval.reason.trim() &&
      authority &&
      authority.assessmentId === decision.approval.assessmentId &&
      authority.assessor !== decision.approval.by &&
      authority.approvers.has(decision.approval.by)
    )
      continue;
    total += weight;
    if (state === "verified") verified += weight;
    if (state === "verified" || state === "failed") conclusive += weight;
    if ((rule.mandatory && state !== "verified") || (rule.critical && state === "failed"))
      blockers.push(controlId);
  }
  if (inputs.size) throw Error("UNKNOWN_CONTROL");
  return {
    method: "weighted@1.0.0",
    score: !total
      ? null
      : verified === total
        ? 10
        : Math.min(9.9, Math.round((100 * verified) / total) / 10),
    coverage: total ? conclusive / total : null,
    weights: { verified, conclusive, total },
    gate: total && blockers.length === 0 ? "pass" : "blocked",
    blockers,
  };
}
export function evaluate(
  scope: Rule[],
  result: Evaluation,
  stale: boolean,
  selected: string = profile,
) {
  const required = requiredProcedures(selected);
  validateResult(result, selected);
  if (
    scope.length !== required.length ||
    required.some((p) => !scope.some((r) => r.procedure === p))
  )
    throw Error("INVALID_PROFILE");
  const findings = scope.map((rule) => {
    const observation = result.observations.find((o) => o.procedure === rule.procedure);
    if (!observation) throw Error("MISSING_OBSERVATION");
    return { ...rule, state: stale ? ("stale" as const) : observation.outcome };
  });
  return { ...calculate(scope, findings), findings };
}

// Recompute applicability on read. Historical observations stay intact.
export function evaluateSnapshot(
  scope: Rule[],
  result: Evaluation,
  expired: boolean,
  manifest: { fixture: string; snapshotDigest: string },
) {
  const current = snapshot(manifest.fixture);
  return evaluate(
    scope,
    result,
    expired || !current || current !== manifest.snapshotDigest,
    profileFor(manifest.fixture),
  );
}
