#!/usr/bin/env python3
"""Collect a bounded, source-identified V8 snapshot from disposable services.

This is raw process evidence, not a source or release coverage percentage.
Never copy environment, logs, arbitrary tmpfs files, or third-party source.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
CONTAINER = "/opt/ucap/"
COMPOSE = "compose.yaml:tests/runtime-coverage.compose.yaml"
PROJECT = re.compile(r"ucap-(ci|access)-[0-9a-f-]{36}")
COVERAGE_FILE = re.compile(r"coverage-[0-9]+-[0-9]+-[0-9]+\.json")
MAX_BYTES = 16 * 1024 * 1024

CHILD_ENTRIES = {f"apps/worker/dist/{name}.js" for name in ("claim", "finish", "heartbeat", "runner-status", "health")}
CHILD_ID = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
CHILD_PRELOAD = "tests/worker-child-coverage-preload.mjs"
CHILD_DRAIN = "tests/worker-child-coverage-drain.mjs"
CHILD_OVERRIDE = "tests/runtime-coverage.compose.yaml"


class CoverageError(ValueError):
    """Only fixed, non-secret diagnostic messages are permitted."""


def require(condition, message):
    if not condition:
        raise CoverageError(message)


def expected_scripts(root):
    result = {}
    for base in ("apps/api", "apps/worker", "packages"):
        for path in sorted((root / base).glob("**/dist/*.js")):
            # Do not traverse any nested dependency build directories.
            relative = path.relative_to(root).as_posix()
            if not re.fullmatch(r"(?:apps/(?:api|worker)|packages/[a-z-]+)/(?:dist)/[a-zA-Z0-9_-]+\.js", relative):
                continue
            require(path.is_file() and not path.is_symlink(), "Unexpected build path")
            data = path.read_bytes()
            result[relative] = (hashlib.sha256(data).hexdigest(), len(data.decode("utf-8").encode("utf-16-le")) // 2)
    require(result, "No compiled service scripts")
    return result


def normalize(raw, expected, prefix="file:///opt/ucap/"):
    """Retain only V8 execution ranges for exact first-party compiled scripts."""
    require(type(raw) is dict and isinstance(raw.get("result"), list), "Malformed V8 coverage")
    records = {}
    for script in raw["result"]:
        url = script.get("url", "")
        if not isinstance(url, str) or not url.startswith(prefix):
            continue
        relative = url[len(prefix):]
        if relative not in expected:
            continue
        require(relative not in records, "Duplicate first-party script")
        limit = expected[relative][1]
        functions = []
        require(isinstance(script.get("functions"), list), "Malformed V8 functions")
        for function in script["functions"]:
            ranges = []
            require(type(function.get("isBlockCoverage")) is bool and isinstance(function.get("ranges"), list)
                    and bool(function["ranges"]), "Malformed V8 function")
            for entry in function["ranges"]:
                start, end, count = (entry.get(key) for key in ("startOffset", "endOffset", "count"))
                require(all(type(n) is int for n in (start, end, count))
                        and 0 <= start < end <= limit and count >= 0, "Invalid V8 range")
                ranges.append({"startOffset": start, "endOffset": end, "count": count})
            # Retain names only as emitted by source code, not evaluated dynamic code.
            name = function.get("functionName")
            require(isinstance(name, str) and len(name) <= 512, "Malformed V8 function name")
            functions.append({"functionName": name, "isBlockCoverage": function["isBlockCoverage"],
                              "ranges": ranges})
        records[relative] = {"sha256": expected[relative][0], "functions": functions}
    return records


def command(*args):
    return subprocess.check_output(("docker", "compose", *args), cwd=ROOT, timeout=30)


def capture(service, expected, first):
    # All paths are taken from the trusted local build inventory, not V8 URLs.
    paths = [CONTAINER + p for p in expected]
    proof = command("exec", "-T", service, "sha256sum", *paths).decode("ascii").splitlines()
    actual = {}
    for line in proof:
        digest, path = line.split(None, 1)
        require(path.startswith(CONTAINER) and path[len(CONTAINER):] not in actual, "Unexpected image inventory")
        actual[path[len(CONTAINER):]] = digest
    require(actual == {p: value[0] for p, value in expected.items()}, "Image build differs from local build")
    # The opt-in data-URL preload flushes on SIGUSR2. No process port, mount
    # or signal handler is added to the normal deployment.
    command("kill", "-s", "SIGUSR2", service)
    files = []
    for _ in range(20):
        time.sleep(.5)
        names = command("exec", "-T", service, "sh", "-c",
                        "for p in /tmp/ucap-v8/coverage-*.json; do [ ! -f \"$p\" ] || basename \"$p\"; done")
        files = names.decode("ascii").splitlines()
        if files:
            break
    require(len(files) == 1 and COVERAGE_FILE.fullmatch(files[0]), "Expected one live process snapshot")
    path = "/tmp/ucap-v8/" + files[0]
    size = int(command("exec", "-T", service, "wc", "-c", path).decode().split()[0])
    require(0 < size <= MAX_BYTES, "Excessive V8 snapshot")
    blob = command("exec", "-T", service, "cat", path)
    require(len(blob) == size, "Incomplete V8 snapshot")
    records = normalize(json.loads(blob), expected)
    command("exec", "-T", service, "rm", "--", path)
    entry = f"apps/{service}/dist/main.js"
    require(entry in records and (not first or any(r["count"] > 0 for fn in records[entry]["functions"]
                                     for r in fn["ranges"])), "Missing live service entrypoint coverage")
    return {"entrypoint": entry, "scripts": records, "observedScripts": len(records)}


def child_materials(root):
    files = {path: (root / path).read_bytes() for path in (CHILD_PRELOAD, CHILD_DRAIN, CHILD_OVERRIDE)}
    directive = "--import=data:text/javascript," + quote(files[CHILD_PRELOAD].decode("utf8"), safe="")
    require(files[CHILD_OVERRIDE].decode("utf8").count(f'NODE_OPTIONS: "{directive}"') == 1,
            "Child preload does not match exact Compose override")
    return {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}


def normalize_children(blob, expected, prefix="file:///opt/ucap/"):
    require(isinstance(blob, bytes) and len(blob) <= MAX_BYTES, "Excessive child trace batch")
    groups = {}
    seen = set()
    rows = blob.splitlines()
    require(len(rows) <= 1024, "Excessive child trace count")
    for row in rows:
        require(0 < len(row) <= 262144, "Excessive child trace record")
        data = json.loads(row)
        require(set(data) == {"id", "entrypoint", "exitCode", "result"}
                and isinstance(data["id"], str) and CHILD_ID.fullmatch(data["id"])
                and data["id"] not in seen and data["entrypoint"] in CHILD_ENTRIES
                and type(data["exitCode"]) is int and 0 <= data["exitCode"] <= 255,
                "Malformed child process identity")
        seen.add(data["id"])
        scripts = normalize(data, expected, prefix)
        require(len(scripts) == len(data["result"]) and data["entrypoint"] in scripts
                and any(r["count"] > 0 for fn in scripts[data["entrypoint"]]["functions"] for r in fn["ranges"]),
                "Missing or unexpected child process source")
        record = {"entrypoint": data["entrypoint"], "exitCode": data["exitCode"], "scripts": scripts}
        key = json.dumps(record, sort_keys=True, separators=(",", ":"))
        groups.setdefault(key, {**record, "captures": []})["captures"].append(data["id"])
    # Only byte-identical normalized range data is grouped. All actual capture
    # identities remain, and no counts are combined or synthesized here.
    for record in groups.values():
        record["captures"].sort()
    return {"captureCount": len(seen), "groups": sorted(groups.values(), key=lambda item: item["captures"][0])}


def capture_children(expected):
    materials = child_materials(ROOT)
    blob = command("exec", "-T", "worker", "node", "--input-type=module", "-e",
                   (ROOT / CHILD_DRAIN).read_text())
    return {"materials": materials, **normalize_children(blob, expected)}


def main(output, phase):
    project = os.environ.get("COMPOSE_PROJECT_NAME", "")
    require(PROJECT.fullmatch(project) and os.environ.get("COMPOSE_FILE") == COMPOSE
            and os.environ.get("UCAP_PORT") == "0", "Refusing non-disposable project")
    require(phase in ("before-rotation", "before-restore", "final"), "Invalid collection phase")
    expected = expected_scripts(ROOT)
    services = {name: capture(name, expected, phase == "before-rotation") for name in ("api", "worker")}
    children = capture_children(expected)
    output.write_text(json.dumps({"scope": "disposable-real-process-raw-v8",
                                  "qualifies": False, "phase": phase,
                                  "compiledInventory": {p: value[0] for p, value in expected.items()},
                                  "compiledLengths": {p: value[1] for p, value in expected.items()},
                                  "services": services, "children": children}, indent=2) + "\n")
    print("PASS bounded exact-build process coverage captured for API and worker;"
          f" {children['captureCount']} completed worker child processes")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: runtime_coverage.py OUTPUT PHASE")
    try:
        main(Path(sys.argv[1]), sys.argv[2])
    except CoverageError as error:
        sys.exit(f"Disposable runtime coverage: {error}")
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(f"Disposable runtime coverage could not be verified ({type(error).__name__})")
