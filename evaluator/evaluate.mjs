import assert from "node:assert/strict";
import fs from "node:fs";
import { inspectConfig } from "./config.mjs";
import { inspectStatic } from "./static.mjs";

const read = (file) => fs.readFileSync(file, "utf8").trim();

// A missing runtime guarantee is a dispatch failure, never a control result.
function checkIsolation() {
  assert.equal(process.getuid(), 65532);
  assert.equal(process.getgid(), 65532);
  assert.deepEqual(fs.readdirSync("/sys/class/net"), ["lo"]);
  const status = read("/proc/self/status");
  assert.match(status, /^CapEff:\s+0+$/m);
  assert.match(status, /^NoNewPrivs:\s+1$/m);
  assert.match(status, /^Seccomp:\s+2$/m);
  for (const [file, expected] of [
    ["cpu.max", "50000 100000"],
    ["memory.max", "268435456"],
    ["memory.swap.max", "0"],
    ["pids.max", "64"],
  ])
    assert.equal(read(`/sys/fs/cgroup/${file}`), expected);
  const mounts = read("/proc/self/mountinfo")
    .split("\n")
    .map((line) => line.split(" "));
  for (const path of ["/", "/snapshot"]) {
    assert(mounts.some((row) => row[4] === path && row[5].split(",").includes("ro")));
  }
  const mount = mounts.find((row) => row[4] === "/out");
  for (const flag of ["rw", "noexec", "nosuid", "nodev"])
    assert(mount[5].split(",").includes(flag));
  const temp = fs.statfsSync("/out");
  assert.equal(temp.blocks * temp.bsize, 65536);
}

function input(name) {
  const path = `/snapshot/${name}`;
  if (!fs.existsSync(path)) return null;
  const info = fs.lstatSync(path);
  assert(info.isFile() && info.size <= 1048576 && info.nlink === 1);
  return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(path));
}

checkIsolation();
const observations = fs.existsSync("/snapshot/agent.json")
  ? inspectConfig(input)
  : inspectStatic(input);
const output = JSON.stringify({ version: 1, observations });
fs.writeFileSync("/out/result.json", output, { flag: "wx", mode: 0o600 });
process.stdout.write(output);
