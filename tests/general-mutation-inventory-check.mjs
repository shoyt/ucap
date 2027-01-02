// Fixed synthetic AST fixture and distinct-byte alias checks.
import assert from "node:assert/strict";
import { digest, mutants, replaceSite } from "./general-mutation-inventory.mjs";

const source = "type T = true | 1;\nconst x = 0; const y = !!x; if (x >= 1 && y) x++;";
const catalog = mutants("fixture.ts", source);
const all = catalog.flatMap((row) => row.sites);
assert.equal(
  all.some((site) => site.start < source.indexOf("const x")),
  false,
);
assert.ok(all.some((site) => site.original === ">=" && site.replacement === ">"));
assert.ok(all.some((site) => site.original === "&&" && site.replacement === "||"));
assert.ok(all.some((site) => site.original === "++" && site.replacement === "--"));
assert.ok(all.some((site) => site.original === "0" && site.replacement === "-1"));
assert.ok(
  catalog.some(
    (row) => row.sites.length === 2 && row.sites.every((s) => s.operator === "negation"),
  ),
);
assert.equal(new Set(catalog.map((row) => row.mutatedSha256)).size, catalog.length);
for (const row of catalog) {
  assert.equal(row.id, row.mutatedSha256);
  assert.ok(row.sites.every((site) => digest(replaceSite(source, site)) === row.id));
}
assert.deepEqual(mutants("fixture.ts", source), catalog);
assert.throws(() => replaceSite(source, { start: 0, end: 1, original: "?", replacement: "!" }));
assert.throws(() => mutants("invalid.ts", "if ("));
console.log("PASS general mutant runtime token selection, exact byte aliases and refusal controls");
