import fs from "node:fs";
import { expect, it } from "vitest";
import { inspectStatic } from "../evaluator/static.mjs";

const get = (files) => inspectStatic((name) => files[name] ?? null);
const user = (Dockerfile) => get({ Dockerfile })[0];
const lock = (manifest, registry) =>
  get({
    "package.json": JSON.stringify(manifest),
    "package-lock.json": JSON.stringify(registry),
  })[1];

it.each([
  ["good", ["verified", "verified"]],
  ["bad", ["failed", "failed"]],
  ["contradictory", ["failed", "failed"]],
  ["incomplete", ["insufficient", "insufficient"]],
  ["unsupported", ["unsupported", "unsupported"]],
])(
  "evaluates pinned %s fixture through the same production static procedures",
  (fixture, outcomes) => {
    const rows = inspectStatic((name) => {
      const path = new URL(`./fixtures/${fixture}/${name}`, import.meta.url);
      return fs.existsSync(path) ? fs.readFileSync(path, "utf8") : null;
    });
    expect(rows.map((r) => r.procedure)).toEqual(["container-user", "lock-consistency"]);
    expect(rows.map((r) => r.outcome)).toEqual(outcomes);
  },
);

it.each([
  [null, "insufficient"],
  ["FROM scratch\n", "insufficient"],
  ["FROM scratch\nUSER 1\nFROM scratch", "insufficient"],
  [
    "ARG BASE=unused\n# comment\n\nfrom scratch AS base\nuser 0\nFROM scratch\nUSER 2147483647:2147483647",
    "verified",
  ],
  ["FROM scratch\nUSER root:0", "failed"],
  ["FROM scratch\nUSER 1:0", "verified"],
  ["FROM scratch\nUSER 1\nUSER 0", "failed"],
  ["FROM scratch\nUSER 2147483648", "unsupported"],
  ["FROM scratch\nUSER 2147483648:0", "unsupported"],
  ["FROM scratch\nUSER 1:2147483648", "unsupported"],
  ["FROM scratch\nUSER 00", "unsupported"],
  ["FROM scratch\nUSER nobody", "unsupported"],
  ["FROM scratch\nUSER 1:root", "unsupported"],
  [`FROM scratch\nUSER \${UID}`, "unsupported"],
  ["FROM --platform=linux/amd64 scratch\nUSER 1", "unsupported"],
  ["USER 1\nFROM scratch\nUSER 1", "unsupported"],
  ["FROM scratch\nUNKNOWN value\nUSER 1", "unsupported"],
  ["FROM scratch\nUSER\nUSER 1", "unsupported"],
  ["# syntax=docker/dockerfile:1\nFROM scratch\nUSER 1", "unsupported"],
  ["FROM scratch\nRUN echo <<EOF\nUSER 1", "unsupported"],
  ["FROM scratch\nRUN echo \\\nUSER 1", "unsupported"],
  ["FROM scratch\n# café\nUSER 1", "unsupported"],
  [`FROM scratch\n${"#\n".repeat(4095)}USER 1`, "unsupported"],
  [`FROM scratch\n${"#\n".repeat(4096)}USER 1`, "unsupported"],
  [`FROM scratch\nRUN ${"x".repeat(4093)}\nUSER 1`, "unsupported"],
])("does not overclaim explicit final-stage identity (case %#)", (source, outcome) => {
  expect(user(source).outcome).toBe(outcome);
});

function valid(group = "dependencies", name = "@scope/sample", version = "1.2.3") {
  return [
    { [group]: { [name]: version } },
    {
      lockfileVersion: 3,
      packages: {
        "": { [group]: { [name]: version } },
        [`node_modules/${name}`]: { version },
      },
    },
  ];
}

it.each(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])(
  "compares both root maps and actual lock entry for %s",
  (group) => {
    const [manifest, registry] = valid(group);
    expect(lock(manifest, registry).outcome).toBe("verified");
    delete registry.packages["node_modules/@scope/sample"];
    expect(lock(manifest, registry).outcome).toBe("failed");
  },
);

it.each([
  [[], "unsupported"],
  [null, "unsupported"],
  [{ dependencies: [] }, "unsupported"],
  [{ dependencies: null }, "unsupported"],
  [{ dependencies: { extra: "1.0.0" } }, "failed"],
  [{}, "failed"],
])("rejects absent, non-object or mismatching manifest map (case %#)", (manifest, outcome) => {
  expect(lock(manifest, valid()[1]).outcome).toBe(outcome);
});
it.each(
  [
    null,
    [],
    { lockfileVersion: 2, packages: {} },
    { lockfileVersion: 3, packages: [] },
    { lockfileVersion: 3, packages: { "": [] } },
    { lockfileVersion: 3, packages: { "": { dependencies: null } } },
  ].map((registry) => ({ registry })),
)("does not accept unsupported lock structure (case %#)", ({ registry }) => {
  expect(lock(valid()[0], registry).outcome).toBe("unsupported");
});
it.each(["^1.2.3", "1.2.3-beta", "file:../source", "01.2.3", "latest", 123])(
  "does not attest unsupported pin %s",
  (version) => {
    expect(lock(...valid("dependencies", "sample", version)).outcome).toBe("unsupported");
  },
);
it.each(["../sample", "UPPERCASE", "x".repeat(215)])(
  "rejects unsupported names (case %#)",
  (name) => {
    expect(lock(...valid("dependencies", name)).outcome).toBe("unsupported");
  },
);
it("distinguishes root mismatch, link, version mismatch, and no direct pins", () => {
  const [manifest, registry] = valid();
  registry.packages[""].dependencies["@scope/sample"] = "2.0.0";
  expect(lock(manifest, registry).detail).toContain("root declaration differs");
  registry.packages[""].dependencies["@scope/sample"] = "1.2.3";
  registry.packages["node_modules/@scope/sample"].link = true;
  expect(lock(manifest, registry).outcome).toBe("unsupported");
  delete registry.packages["node_modules/@scope/sample"].link;
  registry.packages["node_modules/@scope/sample"].version = "2.0.0";
  expect(lock(manifest, registry).detail).toContain("no matching locked");
  expect(lock({}, { lockfileVersion: 3, packages: { "": {} } }).outcome).toBe("insufficient");
});
it("bounds dependency count", () => {
  const dependencies = Object.fromEntries(
    Array.from({ length: 1025 }, (_, n) => [`p${n}`, "1.0.0"]),
  );
  expect(
    lock({ dependencies }, { lockfileVersion: 3, packages: { "": { dependencies } } }).detail,
  ).toContain("Too many direct dependencies");
});
it.each(["{", '{"a":1,"a":2}', '{"a":1,"\\u0061":2}', "[".repeat(33) + "]".repeat(33)])(
  "never attests ambiguous or over-complex JSON (case %#)",
  (source) => {
    expect(get({ "package.json": source, "package-lock.json": "{}" })[1].outcome).toBe(
      "unsupported",
    );
    expect(get({ "package.json": "{}", "package-lock.json": source })[1].outcome).toBe(
      "unsupported",
    );
  },
);
it("propagates snapshot IO failure instead of creating an assessment result", () => {
  expect(() =>
    inspectStatic(() => {
      throw Error("snapshot IO failed");
    }),
  ).toThrow("snapshot IO failed");
});

it("includes precisely the required evaluator sources in the isolated build context", () => {
  const recipe = fs.readFileSync(new URL("../evaluator/Dockerfile", import.meta.url), "utf8");
  const ignore = fs.readFileSync(new URL("../evaluator/.dockerignore", import.meta.url), "utf8");
  const copied = recipe
    .split("\n")
    .find((line) => line.startsWith("COPY "))
    .split(/\s+/)
    .slice(1, -1);
  expect(copied.sort()).toEqual(["config.mjs", "evaluate.mjs", "static.mjs"]);
  expect(ignore.trim().split("\n").sort()).toEqual(["**", ...copied.map((p) => `!${p}`)].sort());
});

it("preserves exact Dockerfile boundaries and reports the final stage line only", () => {
  expect(user(`FROM scratch\nRUN ${"x".repeat(4092)}\nUSER 1`)).toEqual({
    procedure: "container-user",
    outcome: "verified",
    detail: "Dockerfile line 3 declares final-stage USER 1. Effective runtime identity untested.",
  });
  expect(user(`${"#\n".repeat(4094)}FROM scratch\nUSER 1`).outcome).toBe("verified");
  expect(user("FROM scratch\nUSER 0").outcome).toBe("failed");
  expect(user("FROM scratch\nUSER root").outcome).toBe("failed");
  expect(user("FROM scratch\nUSER 2147483647:2147483647").outcome).toBe("verified");
  expect(user("ARG BASE=scratch\nFROM scratch\nUSER 1").outcome).toBe("verified");
});

it("accepts the exact supported direct dependency limits and rejects over-limit pins", () => {
  expect(lock(...valid("dependencies", "a".repeat(214), "999999999.0.0")).outcome).toBe("verified");
  expect(lock(...valid("dependencies", "a", "1000000000.0.0")).outcome).toBe("unsupported");
  const dependencies = Object.fromEntries(
    Array.from({ length: 1024 }, (_, i) => [`p${i}`, "1.0.0"]),
  );
  const packages = Object.fromEntries(
    Object.keys(dependencies).map((name) => [`node_modules/${name}`, { version: "1.0.0" }]),
  );
  expect(
    lock({ dependencies }, { lockfileVersion: 3, packages: { "": { dependencies }, ...packages } }),
  ).toMatchObject({
    outcome: "verified",
    detail:
      "1024 exact root dependency pins match both lockfile v3 root metadata and node_modules entries. Workspaces and transitive dependencies untested.",
  });
});
