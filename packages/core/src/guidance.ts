// Optional advice operates on a copy of two closed-set labels. It never receives evidence.
import { Buffer } from "node:buffer";
import { aiProfile, profile, profileFor, snapshot } from "./profile.js";

const actions = {
  "AI-01": ["Restrict the summarizer to read.", "Review each agent tool against the summary task."],
  "AI-02": ["Remove wildcard skill grants.", "Check the effective scope of the read permission."],
  "AI-03": [
    "Review loopback binding and Origin validation.",
    "Verify local transport policy before deployment.",
  ],
  "LOCAL-01": [
    "Review the final USER declaration.",
    "Check the intended numeric runtime identity.",
  ],
  "LOCAL-02": [
    "Compare root dependency declarations with the lockfile.",
    "Review the lockfile update procedure.",
  ],
} as const;
type Control = keyof typeof actions;
const controls: Record<string, readonly Control[]> = {
  [profile]: ["LOCAL-01", "LOCAL-02"],
  [aiProfile]: ["AI-01", "AI-02", "AI-03"],
};
type State = "verified" | "stale" | "unsupported" | "insufficient" | "failed";
const states = new Set(["verified", "stale", "unsupported", "insufficient", "failed"]);
const template = "fixture-review@1";
export interface GuidanceProvider {
  location: "local" | "external";
  model: string;
  version: string;
  suggest(
    input: Readonly<{ template: typeof template; control: Control; state: "failed" }>,
    signal: AbortSignal,
  ): Promise<string>;
}

function fallback(control: Control, state: State) {
  if (state === "failed") return actions[control][0];
  if (state === "stale") return "Request a fresh authorized assessment.";
  if (state === "verified")
    return "Review the scope and limitations before relying on this observation.";
  return "Request sufficient evidence from a supported procedure.";
}

type Decision = "disabled" | "denied" | "unavailable" | "invalid" | "suggested" | "inapplicable";
async function advise(control: Control, state: State, provider?: GuidanceProvider) {
  const base = (decision: Decision) => ({
    control,
    state,
    decision,
    action: fallback(control, state),
    source: "deterministic" as const,
  });
  if (!provider) return base("disabled");
  if (provider.location !== "local") return base("denied");
  if (state !== "failed") return base("inapplicable");
  const { model, version } = provider;
  if (
    ![model, version].every(
      (label) => typeof label === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(label),
    )
  )
    return base("denied");
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), 500);
  const provenance = { model, version, template, timeoutMs: 500 };
  try {
    const raw = await Promise.race([
      provider.suggest(Object.freeze({ template, control, state }), signal),
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("timeout")), { once: true }),
      ),
    ]);
    // An exact wire grammar excludes extra fields, duplicate keys, tools and free text.
    if (
      typeof raw !== "string" ||
      Buffer.byteLength(raw) > 32 ||
      (raw !== '{"choice":0}' && raw !== '{"choice":1}')
    )
      return { ...base("invalid"), provenance };
    return {
      control,
      state,
      decision: "suggested",
      source: "local-adapter",
      provenance,
      action: actions[control][raw === '{"choice":1}' ? 1 : 0],
      uncertainty: "Unverified recommendation. Human review required.",
    };
  } catch {
    return { ...base("unavailable"), provenance };
  } finally {
    clearTimeout(timer);
  }
}

type Report = {
  evidenceId: string;
  manifest: { profile: string; fixture: string };
  findings: { controlId: string; state: string }[];
};
export async function guidance(report: Report, provider?: GuidanceProvider) {
  const selected = profileFor(report.manifest.fixture);
  const expected = controls[selected];
  if (
    !expected ||
    !snapshot(report.manifest.fixture) ||
    typeof report.evidenceId !== "string" ||
    report.manifest.profile !== selected ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(report.evidenceId) ||
    !Array.isArray(report.findings) ||
    report.findings.length !== expected.length
  )
    throw Error("Unsupported report");
  const inputs = expected.map((control) => {
    const finding = report.findings.find((f) => f.controlId === control);
    if (!finding || !states.has(finding.state)) throw Error("Unsupported finding");
    return { control, state: finding.state as State };
  });
  return {
    evidenceId: report.evidenceId,
    advisoryOnly: true,
    tools: [],
    recommendations: await Promise.all(
      inputs.map(({ control, state }) => advise(control, state, provider)),
    ),
  };
}
