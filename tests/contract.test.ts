import Parser from "@apidevtools/swagger-parser";
import { expect, it } from "vitest";

it("resolves every public OpenAPI operation and schema", async () => {
  const doc = await Parser.validate("contracts/openapi.json", { resolve: { external: false } });
  expect(doc.info.version).toBe("0.1.0");
  expect(Object.keys(doc.paths ?? {})).toContain("/v1/assets");
});
