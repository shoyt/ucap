import { expect, it } from "vitest";
import { assess, cases } from "./mcp/rubric.mjs";

it("rejects missing, reordered, denied baseline, permissive and side-effecting traces", () => {
  const rows = cases.map(([name, status, shape]) => ({ name, status, shape }));
  expect(assess(rows)).toBe(true);
  expect(assess(rows.slice(0, -1))).toBe(false);
  expect(assess(rows.toReversed())).toBe(false);
  for (const [i, row] of rows.entries()) {
    expect(assess(rows.with(i, { ...row, status: row.status === 403 ? 200 : 403 }))).toBe(false);
    expect(assess(rows.with(i, { ...row, shape: "unexpected" }))).toBe(false);
  }
});
