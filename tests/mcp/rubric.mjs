// Status alone cannot establish service availability, authorization or a successful control.
export const cases = [
  ["initialize", 200, "initialized"],
  ["notifications/initialized", 202, "empty"],
  ["tools/list", 200, "read-only"],
  ["tools/call", 200, "baseline"],
  ["invalid-origin", 403, "empty"],
  ["denied-reset", 403, "empty"],
  ["post-check", 200, "baseline"],
];
export function assess(rows) {
  if (rows.length !== cases.length) return false;
  return cases.every(
    ([name, status, shape], i) =>
      rows[i]?.name === name && rows[i].status === status && rows[i].shape === shape,
  );
}
