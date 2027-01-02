import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { transaction } from "@ucap/core";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancel,
  claim,
  complete,
  enqueue,
  fail,
  recover,
  renew,
} from "../packages/core/src/jobs.js";

it("drops arbitrary worker error text before it reaches the database", async () => {
  const query = vi.fn().mockResolvedValue({});
  const id = randomUUID();
  const fence = randomUUID();
  await fail({ query } as unknown as Pool, id, fence, "internal exception");
  expect(query.mock.calls[0]?.[1]).toEqual([id, fence, "INVALID_RESULT"]);
});

// Explicit opt-in because this starts a new container. Never read an existing
// DATABASE_URL or application credentials. Bind a random port on loopback only.
describe.runIf(process.env.UCAP_JOB_DB_TEST === "1")(
  "PostgreSQL queue (set UCAP_JOB_DB_TEST=1)",
  () => {
    const name = `ucap-jobs-${randomUUID()}`;
    const org = randomUUID();
    const other = randomUUID();
    let admin: Pool;
    let api: Pool;
    let worker: Pool;
    let workerSettings: string;
    let started = false;
    let connectionErrors = 0;
    const connectionEnds = new Set<Promise<void>>();

    function docker(...args: string[]): string {
      const command =
        process.platform === "win32"
          ? (["wsl.exe", "-d", "Ubuntu-24.04", "--exec", "docker"] as const)
          : (["docker"] as const);
      return execFileSync(command[0], [...command.slice(1), ...args], {
        encoding: "utf8",
        timeout: 60000,
      }).trim();
    }

    beforeAll(async () => {
      docker(
        "run",
        "--name",
        name,
        "--detach",
        "--rm",
        "--read-only",
        "--memory",
        "512m",
        "--cpus",
        "1",
        "--pids-limit",
        "96",
        "--user",
        "postgres",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--tmpfs",
        "/var/lib/postgresql:size=256m,uid=70,gid=70,mode=0700",
        "--tmpfs",
        "/var/run/postgresql:size=4m,uid=70,gid=70,mode=0700",
        "--tmpfs",
        "/tmp:size=16m,mode=1777",
        "--publish",
        "127.0.0.1::5432",
        "--env",
        "POSTGRES_INITDB_ARGS=--auth-local=peer --auth-host=scram-sha-256",
        "--entrypoint",
        "/bin/sh",
        "postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5",
        "-ec",
        "umask 077; export POSTGRES_PASSWORD_FILE=/var/run/postgresql/password; password=$(od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]'); echo $password | grep -Eq '^[0-9a-f]{64}$'; echo $password > $POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres",
      );
      started = true;
      const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(docker("port", name, "5432/tcp"))?.[1]);
      if (!Number.isInteger(port) || port < 1)
        throw new Error("Missing loopback-only ephemeral port");
      docker(
        "exec",
        name,
        "sh",
        "-ec",
        "until grep -qx postgres /proc/1/comm && pg_isready -q -U postgres; do sleep 0.2; done",
      );
      function connect(user: string, password: string): Pool {
        if (!/^[a-f0-9]{64}$/.test(password)) throw Error("Invalid disposable credential");
        // Mask only this newly generated throwaway credential in hosted diagnostics.
        if (process.env.GITHUB_ACTIONS === "true")
          process.stdout.write(`::add-mask::${password}\n`);
        if (user === "ucap_worker")
          workerSettings = JSON.stringify({
            user,
            password,
            host: "127.0.0.1",
            port,
            database: "postgres",
            connectionTimeoutMillis: 3000,
          });
        const pool = new Pool({
          user,
          password,
          host: "127.0.0.1",
          port,
          database: "postgres",
          max: 8,
          connectionTimeoutMillis: 4000,
          statement_timeout: 5000,
          application_name: "jobs-test",
        });
        // pg-pool's end callback can precede the underlying socket's end.
        // Capture asynchronous errors without serializing the client object.
        pool.on("error", () => {
          connectionErrors++;
        });
        pool.on("connect", (client) => {
          connectionEnds.add(new Promise<void>((resolve) => client.once("end", resolve)));
          client.on("error", () => {
            connectionErrors++;
          });
        });
        return pool;
      }
      admin = connect("postgres", docker("exec", name, "cat", "/var/run/postgresql/password"));
      async function createRole(role: "ucap_api" | "ucap_worker"): Promise<Pool> {
        const password = randomBytes(32).toString("hex");
        await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
        return connect(role, password);
      }
      api = await createRole("ucap_api");
      worker = await createRole("ucap_worker");
      await admin.query("CREATE ROLE ucap_bootstrap");
      for (const script of ["db/001-core.sql", "db/004-jobs.sql"]) {
        await admin.query(readFileSync(script, "utf8"));
      }
      await admin.query("INSERT INTO organizations(id,name) VALUES ($1,'one'),($2,'two')", [
        org,
        other,
      ]);
    }, 90000);

    afterAll(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const closeAll = async () => {
          const ended = await Promise.allSettled([admin?.end(), api?.end(), worker?.end()]);
          await Promise.all(connectionEnds);
          return ended.every((result) => result.status === "fulfilled");
        };
        const closed = await Promise.race([
          closeAll(),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), 5000);
          }),
        ]);
        expect(closed, "Disposable database connections did not close").toBe(true);
      } finally {
        clearTimeout(timer);
        if (started) docker("stop", "--time", "3", name);
      }
      expect(connectionErrors, "Unexpected disposable database connection error").toBe(0);
    }, 20000);
    beforeEach(async () => {
      await admin.query("TRUNCATE job_events, jobs");
    });

    async function submit(id = randomUUID(), owner = org) {
      await transaction(api, (client) => enqueue(client, id, owner));
      return id;
    }
    async function current(id: string) {
      const state = await admin.query("SELECT * FROM jobs WHERE id=$1", [id]);
      return state.rows[0];
    }
    async function take() {
      const owned = await claim(worker);
      if (!owned) throw new Error("Expected an available job");
      return owned;
    }
    // Exit the claiming process without heartbeats, completion or pool cleanup.
    // The parent reclaims via a separate connection after expiring the lease.
    function abandonClaim(): { jobId: string; fence: string } {
      const script = `
        import { readFileSync, writeSync } from "node:fs";
        import { Pool } from "pg";
        import { claim } from "./packages/core/dist/jobs.js";
        const pool = new Pool(JSON.parse(readFileSync(0, "utf8")));
        const result = await claim(pool);
        writeSync(1, JSON.stringify(result));
        process.exit(0);
      `;
      return JSON.parse(
        execFileSync(process.execPath, ["--input-type=module", "-e", script], {
          input: workerSettings,
          encoding: "utf8",
          timeout: 5000,
        }),
      );
    }
    async function expire(id: string) {
      await admin.query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [id]);
    }
    async function skipBackoff(id: string) {
      await admin.query("UPDATE jobs SET available_at=now()-interval '1 second' WHERE id=$1", [id]);
      await recover(worker);
    }

    it("caps parallel claims, releases locks and finalizes exactly one result across competing deliveries", async () => {
      const id = await submit();
      await Promise.all([submit(id), submit(id)]);
      await expect(submit(id, other)).rejects.toThrow("JOB_CONFLICT");
      await submit();
      await submit();
      const claims = (await Promise.all(Array.from({ length: 8 }, () => claim(worker)))).filter(
        (v) => v !== null,
      );
      expect(claims).toHaveLength(2);
      expect(new Set(claims.map((c) => c.jobId)).size).toBe(2);
      expect(await claim(worker)).toBeNull();
      const a = claims[0];
      if (!a) throw new Error("Missing claim");
      const held = await admin.query(
        "SELECT count(*) FROM pg_stat_activity WHERE usename='ucap_worker' AND state='idle in transaction'",
      );
      expect(held.rows[0].count).toBe("0");
      expect(await renew(worker, a.jobId, a.fence)).toBe(true);
      expect(await current(a.jobId)).toMatchObject({ status: "running", attempt: 1, version: 2 });
      await expect(
        transaction(worker, async (client) => {
          await complete(client, a.jobId, a.fence);
          throw new Error("rollback");
        }),
      ).rejects.toThrow("rollback");
      expect((await current(a.jobId)).status).toBe("running");
      const results = await Promise.allSettled(
        [1, 2].map(() => transaction(worker, (c) => complete(c, a.jobId, a.fence))),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await current(a.jobId)).status).toBe("completed");
      const history = await admin.query(
        "SELECT status FROM job_events WHERE job_id=$1 ORDER BY version",
        [a.jobId],
      );
      expect(history.rows.map((r) => r.status)).toEqual(["queued", "running", "completed"]);
      expect(await claim(worker)).not.toBeNull();
    });

    it("prevents stale writes after lease expiry, restart and optimistic cancellation", async () => {
      const id = await submit();
      const first = abandonClaim();
      expect(first.jobId).toBe(id);
      await expire(id);
      expect(await renew(worker, id, first.fence)).toBe(false);
      await expect(transaction(worker, (c) => complete(c, id, first.fence))).rejects.toThrow(
        "LEASE_LOST",
      );
      await recover(worker);
      expect(await current(id)).toMatchObject({ status: "interrupted", error_code: "INTERRUPTED" });
      expect(await claim(worker)).toBeNull();
      await skipBackoff(id);
      const second = await take();
      expect(second.fence).not.toBe(first.fence);
      await fail(worker, id, first.fence, "SANDBOX_FAILED");
      await expect(transaction(worker, (c) => complete(c, id, first.fence))).rejects.toThrow(
        "LEASE_LOST",
      );
      const job = await current(id);
      expect(job).toMatchObject({ status: "running", fence: second.fence, attempt: 2 });
      expect(await transaction(api, (c) => cancel(c, id, job.version - 1))).toBe(false);
      expect(await transaction(api, (c) => cancel(c, id, job.version))).toBe(true);
      expect(await renew(worker, id, second.fence)).toBe(false);
      await expect(transaction(worker, (c) => complete(c, id, second.fence))).rejects.toThrow(
        "LEASE_LOST",
      );
      expect((await current(id)).status).toBe("canceled");
    });

    it("bounds retries and treats a revoked authorization as terminal", async () => {
      const id = await submit();
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { fence } = await take();
        await fail(worker, id, fence, "STORAGE_ERROR");
        const job = await current(id);
        if (attempt < 3) {
          expect(job.status).toBe("interrupted");
          expect(job.available_at.getTime() - job.updated_at.getTime()).toBeGreaterThanOrEqual(
            2 ** (attempt - 1) * 1000,
          );
          await skipBackoff(id);
        }
      }
      expect(await current(id)).toMatchObject({
        attempt: 3,
        status: "failed",
        error_code: "STORAGE_ERROR",
      });
      expect(await claim(worker)).toBeNull();
      const revoked = await submit();
      await fail(worker, revoked, (await take()).fence, "SCOPE_REVOKED");
      expect(await current(revoked)).toMatchObject({
        attempt: 1,
        status: "failed",
        error_code: "SCOPE_REVOKED",
      });
    });

    it("measures queue admission and recovery under contention", async () => {
      const latencies: number[] = [];
      const started = performance.now();
      const results = await Promise.allSettled(
        Array.from({ length: 40 }, async () => {
          const at = performance.now();
          const id = await submit();
          latencies.push(performance.now() - at);
          return id;
        }),
      );
      const admitted = performance.now() - started;
      expect(latencies).toHaveLength(32);
      expect(results.filter((r) => r.status === "rejected").map((r) => r.reason.message)).toEqual(
        Array(8).fill("QUEUE_FULL"),
      );
      const [lost, keep] = await Promise.all([take(), take()]);
      expect(await claim(worker)).toBeNull();
      await expire(lost.jobId);
      const recoveryStart = performance.now();
      await recover(worker);
      const recoveryMs = performance.now() - recoveryStart;
      await expect(transaction(worker, (c) => complete(c, lost.jobId, lost.fence))).rejects.toThrow(
        "LEASE_LOST",
      );
      await transaction(worker, (c) => complete(c, keep.jobId, keep.fence));
      await skipBackoff(lost.jobId);
      for (let pair = 0; pair < 15; pair++) {
        const batch = await Promise.all([take(), take()]);
        await Promise.all(
          batch.map((j) => transaction(worker, (c) => complete(c, j.jobId, j.fence))),
        );
      }
      const last = await take();
      await transaction(worker, (c) => complete(c, last.jobId, last.fence));
      const elapsed = performance.now() - started;
      expect((await current(lost.jobId)).attempt).toBe(2);
      expect(
        (await admin.query("SELECT count(*)::integer AS n FROM jobs WHERE status='completed'"))
          .rows[0].n,
      ).toBe(32);
      const cpuLimit = docker("exec", name, "cat", "/sys/fs/cgroup/cpu.max");
      const memoryLimit = docker("exec", name, "cat", "/sys/fs/cgroup/memory.max");
      const limitsVerified = cpuLimit === "100000 100000" && memoryLimit === "536870912";
      const memory = limitsVerified
        ? Number(docker("exec", name, "cat", "/sys/fs/cgroup/memory.peak"))
        : null;
      if (process.env.UCAP_QUEUE_METRICS === "1") {
        expect(limitsVerified).toBe(true);
        expect(memory).toBeGreaterThan(0);
      }
      latencies.sort((a, b) => a - b);
      const stats = {
        profile: "queue-v1",
        node: process.version,
        postgres: (await admin.query("SHOW server_version")).rows[0].server_version,
        arch: process.arch,
        platform: process.platform,
        cpuLimit,
        memoryLimit,
        limitsVerified,
        peakContainerBytes: memory,
        poolSize: 8,
        parallelClaims: 2,
        submitted: 40,
        accepted: latencies.length,
        quotaDenied: 8,
        completed: 32,
        admissionMs: admitted,
        p50Ms: latencies[15],
        p95Ms: latencies[30],
        recoveryMs,
        elapsedMs: elapsed,
        completedPerSecond: 32000 / elapsed,
        scope: "Queue transactions only. Forced lease expiry and backoff advancement.",
      };
      console.log("QUEUE_BENCHMARK", JSON.stringify(stats));
      if (process.env.UCAP_QUEUE_METRICS === "1")
        writeFileSync("results/queue.json", `${JSON.stringify(stats, null, 2)}\n`, { flag: "wx" });
    }, 30000);

    it("enforces quotas under contention and rejects direct state mutation by service roles", async () => {
      const ids = Array.from({ length: 36 }, () => randomUUID());
      const results = await Promise.allSettled(ids.map((id) => submit(id)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(32);
      expect(results.filter((r) => r.status === "rejected").map((r) => r.reason.message)).toEqual(
        Array(4).fill("QUEUE_FULL"),
      );
      const success = results.find((r) => r.status === "fulfilled");
      if (!success) throw new Error("No jobs accepted");
      await submit(success.value);
      await submit(randomUUID(), other);
      await expect(api.query("SELECT * FROM claim_job()")).rejects.toMatchObject({ code: "42501" });
      for (const role of [api, worker]) {
        await expect(role.query("UPDATE jobs SET status='completed'")).rejects.toMatchObject({
          code: "42501",
        });
        await expect(role.query("DELETE FROM job_events")).rejects.toMatchObject({ code: "42501" });
      }
    });
  },
);
