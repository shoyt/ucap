"""Bounded API-to-evidence measurement on a new, disposable rootless project."""
import concurrent.futures
import json
import math
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from ucap import api

# Two lanes, three minutes, at most 40 starts per minute. Preserve HTTP rate limits.
LANES, BATCHES, PERIOD = 2, 60, 3


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(*args, data=None, timeout=90):
    return subprocess.run(args, cwd=ROOT, input=data or "", check=True, text=True,
                          stdout=subprocess.PIPE, timeout=timeout).stdout.strip()


def compose(*args, **kwargs):
    return run("docker", "compose", *args, **kwargs)


def sample():
    sql = """SELECT json_build_object('databaseBytes',pg_database_size(current_database()),
      'connections',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()),
      'completed',(SELECT count(*) FROM jobs WHERE status='completed'),
      'reports',(SELECT count(*) FROM reports),
      'verified',(SELECT count(*) FROM evidence_objects WHERE state='verified'),
      'pending',(SELECT count(*) FROM jobs WHERE status IN ('queued','running')),
      'deadJobRows',(SELECT n_dead_tup FROM pg_stat_user_tables WHERE relname='jobs'))"""
    return json.loads(compose("exec", "-T", "db", "psql", "-XAtq", "-U", "postgres",
                              "-d", "ucap", "-v", "ON_ERROR_STOP=1", "-c", sql))


def resources(service):
    base = "/sys/fs/cgroup/"
    fields = ["memory.peak", "memory.max", "cpu.max", "pids.max"]
    values = compose("exec", "-T", service, "cat", *[base + f for f in fields])
    limits = dict(zip(fields, values.splitlines(), strict=True))
    require(limits["memory.max"] == "536870912" and limits["cpu.max"] == "100000 100000"
            and limits["pids.max"] == "96", "Unexpected service limits")
    return limits


def measure(token):
    def register(fixture):
        return api("POST", "assets", token, {"name": fixture, "fixture": fixture,
                   "authorizeReadOnly": True}, uuid.uuid4())["id"]

    assets = {name: register(name) for name in ("good", "contradictory")}
    pins = json.loads((ROOT / "contracts/fixtures.json").read_text())
    image = (ROOT / ".local/evaluator.id").read_text().strip()

    def submit(name):
        return api("POST", f"assets/{assets[name]}/assessments", token, key=uuid.uuid4())["id"]

    def dispatch(_):
        require(run("bash", "scripts/assess.sh", timeout=160) == "Assessment submitted",
                "Dispatcher did not complete an assessment")

    def read(pair):
        name, job = pair
        result = api("GET", f"assessments/{job}", token)
        require(result["status"] == "completed", "Incomplete job")
        report = result["report"]
        evidence = api("GET", "evidence/" + report["evidenceId"], token)
        manifest = report["manifest"]
        require(manifest == evidence["manifest"] and manifest["fixture"] == name
                and manifest["snapshotDigest"] == pins[name] and manifest["imageId"] == image,
                "Unbound evidence")
        require(report["gate"] == ("pass" if name == "good" else "blocked")
                and len(evidence["result"]["observations"]) == 2, "Unexpected gate or evidence")
        return report["evidenceId"]

    samples = [sample()]
    batches, reports, objects = [], set(), set()
    with concurrent.futures.ThreadPoolExecutor(LANES) as pool:
        start = time.monotonic()
        for i in range(BATCHES):
            then = time.monotonic()
            jobs = list(pool.map(submit, assets))
            accepted = time.monotonic()
            list(pool.map(dispatch, jobs))
            ids = list(pool.map(read, zip(assets, jobs)))
            done = time.monotonic()
            batches.append({"admissionMs": round(1000 * (accepted - then), 2),
                            "throughEvidenceMs": round(1000 * (done - then), 2)})
            reports.update(jobs)
            objects.update(ids)
            if (i + 1) % 10 == 0:
                samples.append(sample())
            if i + 1 < BATCHES:
                time.sleep(max(0, PERIOD - (time.monotonic() - then)))
    elapsed = done - start
    total = LANES * BATCHES
    require(len(reports) == len(objects) == total and samples[-1]["pending"] == 0 and
            all(samples[-1][k] == total for k in ("completed", "verified", "reports")),
            "Unexpected history or unfinished jobs")
    times = sorted(b["throughEvidenceMs"] for b in batches)
    return dict(profile="paired-static-v1", revision=run("git", "rev-parse", "HEAD"),
                evaluator=image, lanes=LANES, minimumBatchIntervalSeconds=PERIOD,
                completed=total, elapsedSeconds=round(elapsed, 3),
                assessmentsPerSecond=round(total / elapsed, 3),
                pairP50Ms=times[math.ceil(.50 * BATCHES) - 1],
                pairP95Ms=times[math.ceil(.95 * BATCHES) - 1],
                databaseSamples=samples, batches=batches,
                services={s: resources(s) for s in ("worker", "db", "api")})


def main():
    require(os.getuid() != 0 and run("docker", "context", "show") == "rootless"
            and "name=rootless" in run("docker", "info", "--format", "{{json .SecurityOptions}}"),
            "Rootless Docker required")
    project = f"ucap-load-{uuid.uuid4()}"
    os.environ.update(COMPOSE_PROJECT_NAME=project, UCAP_PORT="0",
                      COMPOSE_FILE=str(ROOT / "compose.yaml"))
    require(not compose("ps", "-aq") and not run("docker", "volume", "ls", "-q",
            "--filter", f"name={project}_"), "Expected a fresh project")
    try:
        run(sys.executable, "-I", "-B", "scripts/prepare-project.py", "--prepare", timeout=150)
        compose("up", "-d", "--wait", "db")
        compose("exec", "-T", "db", "bash", "/migrations/migrate.sh")
        compose("up", "-d", "--no-deps", "--wait", "worker", "api")
        address = compose("port", "api", "3000")
        require(re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}", address), "Unexpected API address")
        os.environ["UCAP_PORT"] = address.split(":")[1]
        credentials = {"username": "load-operator", "password": secrets.token_hex(24)}
        compose("run", "--rm", "--no-deps", "-T", "bootstrap", data=json.dumps(credentials))
        token = api("POST", "session", body=credentials)["token"]
        try:
            result = measure(token)
        finally:
            api("DELETE", "session", token)
    finally:
        compose("down", "--volumes", "--timeout", "8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
