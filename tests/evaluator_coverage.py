"""Test-only coverage of the real evaluator within the unchanged sandbox limits."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import time
from urllib.parse import quote
import uuid
import zlib

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))
import launcher
from runtime_coverage import normalize, require

PRELOAD = "tests/evaluator-coverage-preload.mjs"
SOURCES = ("evaluate.mjs", "config.mjs", "static.mjs")
FRAME = b"UCAP_EVALUATOR_COVERAGE_1:"
MAX_RAW = 262144


def inventory(directory):
    result = {}
    for name in SOURCES:
        code = (directory / name).read_bytes()
        result[name] = {"sha256": hashlib.sha256(code).hexdigest(),
                        "length": len(code.decode("utf-8").encode("utf-16-le")) // 2}
    return result


def decode_capture(stderr, expected, prefix="file:///app/"):
    require(len(stderr) <= 8192 and stderr.startswith(FRAME)
            and stderr.endswith(b"\n") and stderr.count(b"\n") == 1, "Invalid evaluator capture frame")
    encoded = stderr[len(FRAME):-1]
    compressed = base64.b64decode(encoded, validate=True)
    require(base64.b64encode(compressed) == encoded, "Noncanonical evaluator capture")
    inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
    raw = inflater.decompress(compressed, MAX_RAW + 1)
    require(len(raw) <= MAX_RAW and inflater.eof and not inflater.unused_data
            and not inflater.unconsumed_tail, "Invalid bounded evaluator compression")
    data = launcher.decode(raw)
    require(set(data) == {"sources", "result"} and data["sources"] == expected
            and type(data["result"]) is list and len(data["result"]) == len(expected),
            "Evaluator source inventory drift")
    scripts = normalize(data, {p: (v["sha256"], v["length"]) for p, v in expected.items()}, prefix)
    require(set(scripts) == set(expected), "Missing evaluator scripts")
    for script in scripts.values():
        require(any(r["count"] > 0 for f in script["functions"] for r in f["ranges"]),
                "Missing evaluator execution")
    return {f"evaluator/{name}": script for name, script in scripts.items()}


def capture(command, environment):
    # Same wallclock and independent stdout/stderr budgets as launcher.bounded_capture.
    deadline = time.monotonic() + launcher.DEADLINE
    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=environment) as proc, selectors.DefaultSelector() as selector:
        output = {proc.stdout: bytearray(), proc.stderr: bytearray()}
        try:
            for stream in output:
                selector.register(stream, selectors.EVENT_READ)
            while selector.get_map() or proc.poll() is None:
                remaining = deadline - time.monotonic()
                require(remaining > 0, "Evaluator coverage deadline exceeded")
                for key, _ in selector.select(min(0.2, remaining)):
                    block = os.read(key.fd, 4096)
                    if not block:
                        selector.unregister(key.fileobj)
                    else:
                        output[key.fileobj].extend(block)
                        cap = 65536 if key.fileobj is proc.stdout else 8192
                        require(len(output[key.fileobj]) <= cap, "Evaluator output bound exceeded")
            require(proc.returncode == 0 and time.monotonic() < deadline, "Evaluator capture failed")
            return bytes(output[proc.stdout]), bytes(output[proc.stderr])
        finally:
            if proc.poll() is None:
                proc.kill()


def observation_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def main(output, original):
    require(os.getenv("UCAP_RUNTIME_COVERAGE") == "1" and os.getenv("UCAP_PORT") == "0"
            and os.getenv("COMPOSE_FILE") == "compose.yaml:tests/runtime-coverage.compose.yaml"
            and re.fullmatch(r"ucap-ci-[0-9a-f-]{36}", os.getenv("COMPOSE_PROJECT_NAME", "")),
            "Not a disposable coverage project")
    catalog = launcher.decode(launcher.CATALOG.read_bytes())
    image = launcher.runtime(require_pin=True)
    rows = [launcher.decode(line) for line in original.read_bytes().splitlines()]
    normal = {row["fixture"]: row for row in rows}
    require(len(rows) == len(normal) and set(normal) == set(catalog), "Normal evaluator suite differs from catalog")
    expected = inventory(ROOT / "evaluator")
    preload = (ROOT / PRELOAD).read_bytes()
    specifier = "--import=data:text/javascript," + quote(preload.decode("utf-8"), safe="")
    records = {}
    with launcher.slot() as directory:
        for name, digest in sorted(catalog.items()):
            prior = normal[name]
            require(prior["image"] == image and prior["snapshotDigest"] == digest, "Normal evaluator identity drift")
            job = {"fixture": name, "snapshotDigest": digest}
            attempt = directory / ("ucap-static-" + uuid.uuid4().hex)
            attempt.mkdir(mode=0o700)
            try:
                launcher.prepare(job, attempt / "input")
                command = launcher.options(attempt.name, attempt / "input", image)
                require(command[-2:] == ["/usr/local/bin/node", "/app/evaluate.mjs"], "Evaluator entrypoint drift")
                # The only change is an import of this exact trusted test file.
                stdout, stderr = capture(command[:-1] + [specifier, command[-1]], launcher.docker_environment())
                value = launcher.validate(stdout, name)
                require(value == {"version": prior["version"], "observations": prior["observations"]},
                        "Instrumentation changed evaluator result")
                records[name] = {"snapshotDigest": digest, "observationSha256": observation_digest(value),
                                 "scripts": decode_capture(stderr, expected)}
            finally:
                launcher.cleanup(attempt)
        require(not any(directory.iterdir()), "Evaluator attempts not cleaned")
    report = {"scope": "disposable-exact-sandbox-evaluator-raw-v8", "qualifies": False, "image": image,
              "preloadSha256": hashlib.sha256(preload).hexdigest(),
              "sourceInventory": {f"evaluator/{name}": data["sha256"] for name, data in expected.items()},
              "fixtures": records}
    with output.open("x") as file:
        json.dump(report, file, sort_keys=True, separators=(",", ":"))
        file.write("\n")
    print("PASS evaluator raw coverage and unchanged observations in exact sandbox")


if __name__ == "__main__":
    try:
        require(len(sys.argv) == 3, "Expected result and isolation evidence paths")
        main(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        sys.exit("Evaluator coverage refused")
