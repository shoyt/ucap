import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const spec = JSON.parse(
  await readFile(new URL("../../contracts/openapi.json", import.meta.url), "utf8"),
);
const names = new Set();
function render(schema) {
  if (schema.$ref) {
    const name = schema.$ref.split("/").at(-1);
    assert.equal(schema.$ref, `#/components/schemas/${name}`);
    names.add(name);
    return name;
  }
  if (schema.oneOf) return schema.oneOf.map(render).join(" | ");
  if ("const" in schema) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (Array.isArray(schema.type))
    return schema.type.map((type) => render({ ...schema, type })).join(" | ");
  switch (schema.type) {
    case "integer":
      return "number";
    case "null":
    case "boolean":
    case "string":
    case "number":
      return schema.type;
    case "array":
      return `Array<${render(schema.items)}>`;
    case "object":
      assert.equal(schema.additionalProperties, false);
      return (
        "{" +
        Object.entries(schema.properties)
          .map(
            ([key, value]) =>
              JSON.stringify(key) +
              (schema.required?.includes(key) ? "" : "?") +
              ":" +
              render(value),
          )
          .join("; ") +
        "}"
      );
    default:
      throw Error("Unsupported SDK transport schema");
  }
}
const routes = [
  ["post", "session", "login", "Session", "Login"],
  ["delete", "session", "logout", "Status"],
  ["get", "assets", "assetRegistry", "AssetRegistry"],
  ["get", "assets/{assetId}", "asset", "Asset"],
  ["post", "assets", "register", "ResourceId", "Registration"],
  ["post", "assets/{assetId}/assessments", "start", "ResourceId"],
  ["post", "assets/{assetId}/ci-events", "submitCiEvent", "ResourceId", "CiEvent"],
  ["get", "assets/{assetId}/ci-events/{eventId}", "getCiEvent", "CiEventStatus"],
  ["get", "assessments/{assessmentId}", "assessment", "Assessment"],
  ["post", "assessments/{assessmentId}/cancel", "cancel", "Status", "Cancel"],
  ["get", "evidence/{evidenceId}", "evidence", "Evidence"],
];
for (const [verb, path, id, output, input] of routes) {
  const route = spec.paths[`/v1/${path}`][verb];
  assert.equal(route.operationId, id);
  assert.equal(render(route.responses["200"].content["application/json"].schema), output);
  assert.equal(
    route.requestBody && render(route.requestBody.content["application/json"].schema),
    input,
  );
  assert.equal(
    route.parameters.some(
      (p) => p.name === "Idempotency-Key" && p.required && p.schema.format === "uuid",
    ),
    ["register", "start", "submitCiEvent"].includes(id),
  );
}
let source = `// Generated from UCAP OpenAPI ${spec.info.version}\n`;
for (const name of names)
  source += `export type ${name} = ${render(spec.components.schemas[name])};\n`;
source += `
export type Options = {baseUrl:string;timeoutMs?:number};
export type Mutation = {key?:string;signal?:AbortSignal};
export type CiGate = {eventId:string;assessmentId:string;status:Assessment["status"];gate:"pass"|"blocked";evidenceId?:string;reason?:string};
export class UcapError extends Error {
  constructor(status:number,code:string,correlationId?:string);
  readonly status:number;
  readonly code:string;
  readonly correlationId?:string;
}
export class Ucap {
  constructor(options: Options & {token:string});
  static login(options:Options,credentials:Login,signal?:AbortSignal):Promise<Ucap>;
  logout(signal?:AbortSignal):Promise<Status>;
  register(input:Registration,options?:Mutation):Promise<ResourceId>;
  start(assetId:string,options?:Mutation):Promise<ResourceId>;
  assets(signal?:AbortSignal):Promise<AssetRegistry>;
  asset(assetId:string,signal?:AbortSignal):Promise<Asset>;
  submitCiEvent(assetId:string,event:CiEvent,signal?:AbortSignal):Promise<ResourceId>;
  ciEvent(assetId:string,eventId:string,signal?:AbortSignal):Promise<CiEventStatus>;
  ciGate(assetId:string,event:CiEvent,options?:{timeoutMs?:number;signal?:AbortSignal}):Promise<CiGate>;
  assessment(id:string,signal?:AbortSignal):Promise<Assessment>;
  wait(id:string,options?:{timeoutMs?:number;signal?:AbortSignal}):Promise<Assessment>;
  cancel(id:string,version:Cancel["version"],signal?:AbortSignal):Promise<Status>;
  evidence(id:string,signal?:AbortSignal):Promise<Evidence>;
}
`;
const output = new URL("./dist/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL("index.d.mts", output), source);
