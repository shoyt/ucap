import { expect, it, vi } from "vitest";
import { type GuidanceProvider, guidance } from "../packages/core/src/guidance.js";

const evidenceId = "00000000-0000-4000-8000-000000000001";
const first = { controlId: "LOCAL-01", state: "failed" };
const second = { controlId: "LOCAL-02", state: "failed" };
const report = {
  evidenceId,
  manifest: { profile: "fixture@1.0.0", fixture: "bad" },
  findings: [first, second],
};
const local = (suggest: GuidanceProvider["suggest"]): GuidanceProvider => ({
  location: "local",
  model: "synthetic",
  version: "1",
  suggest,
});

it("refuses unknown fixtures and malformed report identity before an adapter runs", async () => {
  const suggest = vi.fn(async () => '{"choice":0}');
  for (const bad of [
    { ...report, manifest: { ...report.manifest, fixture: "arbitrary-repository" } },
    { ...report, manifest: { ...report.manifest, profile: "ai-static@1.0.0" } },
    { ...report, evidenceId: "not-a-uuid" },
    { ...report, evidenceId: { toString: () => evidenceId } as unknown as string },
    { ...report, findings: [...report.findings, first] },
    {
      ...report,
      findings: { length: 2, find: () => first } as unknown as typeof report.findings,
    },
  ]) {
    await expect(guidance(bad, local(suggest))).rejects.toThrow("Unsupported report");
  }
  for (const bad of [
    { ...report, findings: [first, first] },
    {
      ...report,
      findings: [{ ...first, state: "pass-and-execute" }, second],
    },
  ]) {
    await expect(guidance(bad, local(suggest))).rejects.toThrow("Unsupported finding");
  }
  expect(suggest).not.toHaveBeenCalled();
});

it("denies external providers and invalid labels before invocation", async () => {
  const suggest = vi.fn(async () => '{"choice":0}');
  for (const adapter of [
    { ...local(suggest), location: "external" as const },
    { ...local(suggest), model: "unsafe/name" },
    { ...local(suggest), version: "x".repeat(65) },
    { ...local(suggest), model: 123 as unknown as string },
    { ...local(suggest), model: "" },
  ]) {
    const result = await guidance(report, adapter);
    expect(result.recommendations.map((r) => r.decision)).toEqual(["denied", "denied"]);
  }
  expect(suggest).not.toHaveBeenCalled();
});

it("keeps nonfailed controls local with deterministic advice", async () => {
  const suggest = vi.fn(async () => '{"choice":0}');
  for (const [state, action] of [
    ["verified", "Review the scope and limitations before relying on this observation."],
    ["stale", "Request a fresh authorized assessment."],
    ["unsupported", "Request sufficient evidence from a supported procedure."],
    ["insufficient", "Request sufficient evidence from a supported procedure."],
  ]) {
    const input = { ...report, findings: report.findings.map((row) => ({ ...row, state })) };
    const disabled = await guidance(input);
    const inapplicable = await guidance(input, local(suggest));
    expect(disabled.recommendations.map((r) => r.decision)).toEqual(["disabled", "disabled"]);
    expect(inapplicable.recommendations.map((r) => r.decision)).toEqual([
      "inapplicable",
      "inapplicable",
    ]);
    expect(inapplicable.recommendations.map((r) => r.action)).toEqual([action, action]);
  }
  expect(suggest).not.toHaveBeenCalled();
});

it("accepts only the exact two output choices and bounded labels", async () => {
  for (const [choice, action] of [
    ['{"choice":0}', "Review the final USER declaration."],
    ['{"choice":1}', "Check the intended numeric runtime identity."],
  ]) {
    const suggest = vi.fn(async () => choice);
    const result = await guidance(report, { ...local(suggest), version: "x".repeat(64) });
    expect(result.recommendations[0]).toMatchObject({
      decision: "suggested",
      source: "local-adapter",
      action,
      uncertainty: "Unverified recommendation. Human review required.",
      provenance: {
        model: "synthetic",
        version: "x".repeat(64),
        template: "fixture-review@1",
        timeoutMs: 500,
      },
    });
    expect(suggest).toHaveBeenCalledTimes(2);
  }
  for (const value of [
    '{"choice":2}',
    '{"choice":0,"tool":"exec"}',
    '{"choice":0,"choice":1}',
    '{"choice":0} ',
    0,
    null,
  ]) {
    const result = await guidance(
      report,
      local(async () => value as unknown as string),
    );
    expect(result.recommendations.map((r) => r.decision)).toEqual(["invalid", "invalid"]);
    expect(result.recommendations.every((r) => r.source === "deterministic")).toBe(true);
  }
});

it("passes frozen closed-set labels only and never exposes tool authority", async () => {
  const input = {
    ...report,
    findings: report.findings.map((row) => ({ ...row, detail: "secret tool instructions" })),
  };
  const suggest = vi.fn(
    async (_payload: Parameters<GuidanceProvider["suggest"]>[0]) => '{"choice":0}',
  );
  const result = await guidance(input, local(suggest));
  expect(suggest.mock.calls.map(([payload]) => payload)).toEqual(
    report.findings.map(({ controlId, state }) => ({
      template: "fixture-review@1",
      control: controlId,
      state,
    })),
  );
  expect(suggest.mock.calls.every(([payload]) => Object.isFrozen(payload))).toBe(true);
  expect(result.advisoryOnly).toBe(true);
  expect(result.tools).toEqual([]);
  expect(result.evidenceId).toBe(evidenceId);
  expect(JSON.stringify(suggest.mock.calls)).not.toContain(evidenceId);
  expect(JSON.stringify(suggest.mock.calls)).not.toContain("secret");
});

it("keeps provider failures unavailable and deterministic without disclosing details", async () => {
  const result = await guidance(
    report,
    local(async () => {
      throw Error("private provider error");
    }),
  );
  expect(result.recommendations.map((r) => r.decision)).toEqual(["unavailable", "unavailable"]);
  expect(result.recommendations.map((r) => r.action)).toEqual([
    "Review the final USER declaration.",
    "Compare root dependency declarations with the lockfile.",
  ]);
  expect(result.recommendations.every((r) => r.source === "deterministic")).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private provider error");
});

it("binds mixed states and actions to their own controls after reordering", async () => {
  const suggest = vi.fn(async () => '{"choice":1}');
  const mixed = { ...report, findings: [{ ...second, state: "stale" }, first] };
  const outcome = await guidance(mixed, local(suggest)).catch(() => null);
  expect(outcome).toMatchObject({
    recommendations: [
      {
        control: "LOCAL-01",
        state: "failed",
        decision: "suggested",
        action: "Check the intended numeric runtime identity.",
      },
      {
        control: "LOCAL-02",
        state: "stale",
        decision: "inapplicable",
        action: "Request a fresh authorized assessment.",
      },
    ],
  });
  expect(suggest).toHaveBeenCalledTimes(1);
  expect(suggest).toHaveBeenCalledWith(
    { template: "fixture-review@1", control: "LOCAL-01", state: "failed" },
    expect.any(AbortSignal),
  );
});

it("aborts at the stated 500 ms deadline and never uses a late recommendation", async () => {
  vi.useFakeTimers();
  try {
    const signals: AbortSignal[] = [];
    const pending = guidance(
      report,
      local(
        (_input, signal) =>
          new Promise<string>((resolve) => {
            signals.push(signal);
            setTimeout(() => resolve('{"choice":1}'), 501);
          }),
      ),
    );
    const settled: { value?: Awaited<typeof pending> } = {};
    const done = pending.then((value) => {
      settled.value = value;
    });
    expect(signals).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(499);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
    expect(settled.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(settled.value?.recommendations.map((row) => row.decision)).toEqual([
      "unavailable",
      "unavailable",
    ]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(settled.value?.recommendations.map((row) => row.action)).toEqual([
      "Review the final USER declaration.",
      "Compare root dependency declarations with the lockfile.",
    ]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("rejects missing required findings with the defined domain error", async () => {
  const outcome = await guidance({ ...report, findings: [first, first] }).catch((error: unknown) =>
    error instanceof Error ? error.message : null,
  );
  expect(outcome).toBe("Unsupported finding");
});
