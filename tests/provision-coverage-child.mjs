// Fixed test-only program for a separate, disposable five-volume Compose project.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = "deploy/provision.mjs";
const url = `file:///opt/ucap/${source}`;
const passwords = ["db", "api", "worker", "bootstrap"].map((name) => `/run/${name}/password`);
const key = "/run/keys/local.1.key";
const second = "/run/keys/local.2.key";
const max = "/run/keys/local.2147483647.key";
const initial = [...passwords, key];
const all = [...initial, second, max];
const cases = {};
const sha = () => createHash("sha256").update(readFileSync(source)).digest("hex");
const material = sha();
let activeScenario = "preflight";
let phase = "setup";

function snapshot() {
  return Object.fromEntries(
    all.filter((path) => existsSync(path)).map((path) => [path, readFileSync(path)]),
  );
}

function clear(records) {
  for (const bytes of Object.values(records)) bytes.fill(0);
}

function unchanged(before) {
  const after = snapshot();
  try {
    assert.deepEqual(after, before);
  } finally {
    clear(after);
  }
}

function inspect(path, size, mode) {
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.nlink === 1);
  assert.equal(info.size, size);
  assert.equal(info.mode & 0o7777, mode);
}

function run(label, args, exitCode, observation, message) {
  activeScenario = label;
  phase = "spawn";
  assert.ok(!Object.hasOwn(cases, label));
  const directory = mkdtempSync(join(tmpdir(), "ucap-provision-v8-"));
  try {
    const result = spawnSync(process.execPath, [source, ...args], {
      cwd: "/opt/ucap",
      env: { ...process.env, NODE_V8_COVERAGE: directory },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15000,
      maxBuffer: 65536,
    });
    phase = "exit";
    assert.ok(!result.error && !result.signal && result.status === exitCode);
    phase = "outcome";
    if (exitCode === 0) {
      assert.equal(result.stderr.length, 0);
      assert.equal(result.stdout.toString("utf8"), message);
    } else {
      assert.equal(result.stdout.length, 0);
      assert.ok(result.stderr.toString("utf8").includes(message));
    }
    result.stdout.fill(0);
    result.stderr.fill(0);
    phase = "coverage";
    const paths = readdirSync(directory);
    assert.ok(paths.length === 1 && /^coverage-[0-9]+-[0-9]+-[0-9]+\.json$/.test(paths[0]));
    const file = join(directory, paths[0]);
    const info = lstatSync(file);
    assert.ok(info.isFile() && info.size > 0 && info.size <= 16 * 1024 * 1024);
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const scripts = raw.result.filter((script) => script.url === url);
    assert.equal(scripts.length, 1);
    assert.equal(sha(), material);
    cases[label] = {
      exitCode,
      observation,
      result: scripts.map(({ url, functions }) => ({ url, functions })),
    };
    phase = "postcondition";
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function replacing(path, install, verify) {
  const held = `${path}.ucap-provision-held`;
  assert.ok(!lstatSync(held, { throwIfNoEntry: false }));
  renameSync(path, held);
  try {
    install();
    verify();
  } finally {
    rmSync(path, { recursive: true, force: true });
    renameSync(held, path);
  }
}

function deniedUnchanged(label, args, observation, message) {
  const before = snapshot();
  try {
    run(label, args, 1, observation, message);
    unchanged(before);
  } finally {
    clear(before);
  }
}

try {
  assert.equal(process.cwd(), "/opt/ucap");
  // A preexisting secret, staging key or other file means this is not our empty fixture.
  for (const path of ["/run/db", "/run/api", "/run/worker", "/run/bootstrap", "/run/keys"]) {
    assert.deepEqual(readdirSync(path), []);
  }
  deniedUnchanged(
    "stage-uninitialized",
    ["stage", "2"],
    "uninitialized-denied",
    "Uninitialized secret set",
  );
  deniedUnchanged("validate-uninitialized", [], "uninitialized-denied", "Uninitialized secret set");
  run("create", ["initialize"], 0, "created", "");
  for (const path of passwords) inspect(path, 64, 0o444);
  inspect(key, 32, 0o400);
  const before = snapshot();
  try {
    for (const path of passwords) {
      assert.match(before[path].toString("ascii"), /^[0-9a-f]{64}$/);
      for (const other of passwords) {
        if (path !== other) assert.ok(!before[path].equals(before[other]));
      }
    }
    run("repeat", [], 0, "preserved", "");
    unchanged(before);
    run(
      "stage",
      ["stage", "2"],
      0,
      "staged",
      "Staged key version 2. Protect a separate recovery copy before activation.\n",
    );
    inspect(second, 32, 0o400);
    const staged = snapshot();
    try {
      for (const path of initial) assert.deepEqual(staged[path], before[path]);
      assert.ok(!staged[second].equals(staged[key]));
    } finally {
      clear(staged);
    }
  } finally {
    clear(before);
  }
  deniedUnchanged(
    "initialize-repeat",
    ["initialize"],
    "initialize-denied",
    "Secret set already initialized",
  );
  deniedUnchanged("stage-duplicate", ["stage", "2"], "overwrite-denied", "EEXIST");
  for (const [label, args] of [
    ["stage-missing-version", ["stage"]],
    ["stage-leading-zero", ["stage", "02"]],
    ["stage-too-low", ["stage", "1"]],
    ["stage-too-high", ["stage", "2147483648"]],
    ["stage-extra-argument", ["stage", "3", "extra"]],
    ["stage-unknown-command", ["other", "3"]],
  ]) {
    deniedUnchanged(label, args, "invalid-stage-denied", "Expected stage and a new key version");
  }
  run(
    "stage-max",
    ["stage", "2147483647"],
    0,
    "staged",
    "Staged key version 2147483647. Protect a separate recovery copy before activation.\n",
  );
  inspect(max, 32, 0o400);

  const stable = snapshot();
  try {
    for (const [index, name] of ["db", "api", "worker", "bootstrap", "key"].entries()) {
      replacing(
        initial[index],
        () => {},
        () => {
          deniedUnchanged(`missing-${name}`, [], "partial-denied", "Incomplete secret set");
          assert.ok(!lstatSync(initial[index], { throwIfNoEntry: false }));
        },
      );
    }
    const invalid = "Invalid secret file";
    replacing(
      passwords[0],
      () => writeFileSync(passwords[0], "a", { flag: "wx", mode: 0o444 }),
      () => {
        deniedUnchanged("password-size", [], "invalid-file-denied", invalid);
      },
    );
    replacing(
      passwords[0],
      () => writeFileSync(passwords[0], "x".repeat(64), { flag: "wx", mode: 0o444 }),
      () => {
        deniedUnchanged(
          "password-content",
          [],
          "invalid-password-denied",
          "Invalid password material",
        );
      },
    );
    replacing(
      key,
      () => writeFileSync(key, Buffer.alloc(31), { flag: "wx", mode: 0o400 }),
      () => {
        deniedUnchanged("key-size", [], "invalid-file-denied", invalid);
      },
    );
    replacing(
      passwords[0],
      () => symlinkSync("password.ucap-provision-held", passwords[0]),
      () => {
        run("password-symlink", [], 1, "invalid-file-denied", invalid);
        assert.ok(lstatSync(passwords[0]).isSymbolicLink());
      },
    );
    replacing(
      passwords[0],
      () => symlinkSync("absent", passwords[0]),
      () => {
        run("password-dangling-symlink", [], 1, "invalid-file-denied", invalid);
        assert.ok(lstatSync(passwords[0]).isSymbolicLink());
      },
    );
    replacing(
      passwords[0],
      () => mkdirSync(passwords[0], { mode: 0o700 }),
      () => {
        run("password-directory", [], 1, "invalid-file-denied", invalid);
        assert.ok(lstatSync(passwords[0]).isDirectory());
      },
    );
    replacing(
      passwords[0],
      () => linkSync(`${passwords[0]}.ucap-provision-held`, passwords[0]),
      () => {
        deniedUnchanged("password-hardlink", [], "invalid-file-denied", invalid);
        assert.equal(lstatSync(passwords[0]).nlink, 2);
      },
    );
    chmodSync(key, 0o600);
    try {
      deniedUnchanged("key-mode", [], "invalid-file-denied", invalid);
      assert.equal(lstatSync(key).mode & 0o7777, 0o600);
    } finally {
      chmodSync(key, 0o400);
    }
    deniedUnchanged("final-repeat", [], "preserved", "");
    unchanged(stable);
  } finally {
    clear(stable);
  }
  const report = JSON.stringify({ sourceSha256: material, cases });
  assert.ok(Buffer.byteLength(report) <= 1024 * 1024);
  process.stdout.write(report);
} catch {
  // Only fixed fixture labels and fixed stages; no exception, stdout/stderr or
  // secret values are exported, even if an assertion inspected secret bytes.
  process.stdout.write(JSON.stringify({ failure: activeScenario, phase }));
  process.exitCode = 2;
}
