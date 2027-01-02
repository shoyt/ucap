"""Structural source/service trace refusal controls; no actual service execution."""
import base64
import copy
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
import uuid

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "scripts"))
from verify_results import check_service_decision_trace, diagnostic_instrument


def sha(data):
    return hashlib.sha256(data).hexdigest()


def serialize(value):
    return (json.dumps(value, separators=(",", ":")) + "\n").encode()


paths = ["apps/api/src/main.ts", "apps/worker/src/main.ts",
         "apps/worker/src/claim.ts", "apps/worker/src/finish.ts"]
catalog = json.loads((root / "contracts/fixtures.json").read_text())
probe = (root / "tests/service-decision-preload.mjs").read_bytes()
instrumenter = (root / "tests/decision-inventory.mjs").read_text()
start = instrumenter.index("export function instrument(") + len("export ")
end = instrumenter.index("\n\nexport function inventory(", start)
suffix = ("\ninstall((" + instrumenter[start:end] + "));\n").encode()
node = re.search(r"^FROM node:([0-9.]+)-alpine@", (root / "deploy/Dockerfile").read_text(), re.M)

inventory = {"files": {}, "edgeCount": 8, "instrumentableEdges": 8}
compiler = json.loads((root / "package.json").read_text())["devDependencies"]["typescript"]
options = json.loads((root / "tsconfig.base.json").read_text())["compilerOptions"]
options.update(composite=False, declaration=False, noCheck=True, rootDir=".", outDir="out")
manifest = {"scope": "test-only-service-decision-build", "qualifies": False,
            "inventorySha256": "", "probeSha256": sha(probe),
            "instrumenterSha256": sha(instrumenter.encode()), "nodeVersion": "v" + node[1],
            "compilerVersion": compiler, "compilerOptions": options, "codeSha256": "",
            "reproducible": True, "files": {}}
ordinary, compiled, dispositions = {}, {}, {}
for path in paths:
    source = (root / path).read_text()
    dist = path.replace("/src/", "/dist/").removesuffix(".ts") + ".js"
    # Deliberately fabricated catalog anchor for structural verification only.
    decision = {"id": "if:0:1", "mode": "boolean", "edges": ["false", "true"],
                "anchorStart": 0, "anchorEnd": 1}
    length = len(source.encode("utf-16-le")) // 2
    inventory["files"][path] = {"sha256": sha(source.encode()), "length": length, "decisions": [decision]}
    ordinary[dist] = "a" * 64
    compiled[dist] = "synthetic structure control; not compiled application code"
    info = {"dist": dist, "sourceSha256": sha(source.encode()), "sourceLength": length,
            "ordinarySha256": ordinary[dist],
            "instrumentedSourceSha256": sha(diagnostic_instrument(source, path, [decision]).encode()),
            "compiledSha256": sha(compiled[dist].encode()), "decisions": [decision]}
    manifest["files"][path] = info
    dispositions[path] = {key: info[key] for key in
                          ("sourceSha256", "ordinarySha256", "instrumentedSourceSha256", "compiledSha256")}

inventory_raw = serialize(inventory)
manifest["inventorySha256"] = sha(inventory_raw)


def observations(path):
    return [{"path": path, "id": "if:0:1", "counts": {"false": 0, "true": 1}}]


def process(role, path, kind):
    return {"scope": "disposable-probe-service", "qualifies": False, "manifestSha256": "",
            "id": str(uuid.uuid4()), "role": role, "entrypoint": manifest["files"][path]["dist"],
            "kind": kind, "exitCode": None if kind == "snapshot" else 0,
            "loaded": {path: dispositions[path]}, "rows": observations(path)}


trace = {"scope": "separate-disposable-instrumented-service-execution", "qualifies": False,
         "manifestSha256": "", "overrideSha256": "",
         "ciProbeSha256": sha((root / "tests/service-decision-ci.mjs").read_bytes()),
         "images": {"application": "sha256:" + "b" * 64, "evaluator": "sha256:" + "c" * 64},
         "onlyProbeEnvironmentChanged": True, "fixtureGates": {name: "pass" for name in catalog},
         "replay": True, "versionCancellation": True, "revoked": True,
         "operationChecks": {name: True for name in ("scopedDiscovery", "independentApproval",
                            "governanceGatePreserved", "teamLeaseRevoked",
                            "credentialReplayAndRotation", "accountRevocation",
                            "signedCiLineage", "signedCiReplay", "signedCiRevocation")},
         "services": {"api": [process("api", paths[0], "snapshot")],
                      "worker": [process("worker", paths[1], "snapshot")] +
                      [process("worker", path, "exit") for path in paths[2:] for _ in catalog]}}

with tempfile.TemporaryDirectory() as directory:
    folder = Path(directory)

    def write(name, value):
        (folder / name).write_bytes(serialize(value))

    (folder / "decision-inventory.json").write_bytes(inventory_raw)
    for name in catalog:
        write(f"{name}.json", {"assessment": {"report": {"gate": "pass"}}})
    write("decision-trace.json", {"suites": [{"trace": observations(paths[0])}]})
    for suite in ("access", "system"):
        write(f"decision-browser-{suite}.json", {"rows": observations(paths[0])})

    def validate(fault=None):
        build, code, run = copy.deepcopy(manifest), copy.deepcopy(compiled), copy.deepcopy(trace)
        runtime = {"compiledInventory": copy.deepcopy(ordinary)}
        if fault == "wrong-source":
            build["files"][paths[0]]["sourceSha256"] = "0" * 64
        if fault == "wrong-ordinary":
            runtime["compiledInventory"][manifest["files"][paths[0]]["dist"]] = "0" * 64
        if fault == "wrong-insertion":
            build["files"][paths[0]]["instrumentedSourceSha256"] = "0" * 64
        if fault == "wrong-compiled":
            code[manifest["files"][paths[0]]["dist"]] += "changed"
        if fault == "extra-compiled":
            code["unexpected.js"] = "unexpected"
        if fault == "omitted-module":
            del build["files"][paths[1]]
        if fault == "wrong-probe":
            build["probeSha256"] = "0" * 64
        code_raw = serialize(code)
        build["codeSha256"] = sha(code_raw)
        if fault == "wrong-compiler":
            build["compilerVersion"] = "unapproved"
        if fault == "nonreproducible":
            build["reproducible"] = False
        build_raw = serialize(build)
        body = probe + suffix
        if fault == "extra-preload":
            body += b"unexpected"
        directive = "--import=data:text/javascript;base64," + base64.b64encode(body).decode()
        embedded = build_raw if fault != "wrong-embedded" else b"{}"
        packed = base64.b64encode(gzip.compress(serialize(
            {"manifest": embedded.decode(), "code": code_raw.decode()}))).decode()
        parts = [packed[i:i+49152] for i in range(0, len(packed), 49152)]
        env = {"NODE_OPTIONS": directive, "UCAP_DECISION_PARTS": str(len(parts)),
               **{f"UCAP_DECISION_{i}": part for i, part in enumerate(parts)}}
        override = {"services": {role: {"environment": copy.deepcopy(env)} for role in ("api", "worker")}}
        if fault == "extra-environment":
            override["services"]["api"]["environment"]["UNEXPECTED"] = "unexpected"
        if fault == "part-count":
            override["services"]["api"]["environment"]["UCAP_DECISION_PARTS"] = "17"
        override_raw = serialize(override)
        run["manifestSha256"] = sha(build_raw)
        run["overrideSha256"] = sha(override_raw)
        for records in run["services"].values():
            for row in records:
                row["manifestSha256"] = sha(build_raw)
        first = run["services"]["api"][0]
        if fault == "unknown-edge":
            first["rows"][0]["counts"]["invented"] = 1
        if fault == "boolean-count":
            first["rows"][0]["counts"]["true"] = True
        if fault == "duplicate-row":
            first["rows"] *= 2
        if fault == "unknown-loaded":
            first["loaded"]["unexpected"] = {}
        if fault == "wrong-process-digest":
            first["manifestSha256"] = "0" * 64
        if fault == "no-snapshot":
            first["kind"] = "exit"
        if fault == "no-worker-child":
            run["services"]["worker"].pop()
        if fault == "duplicate-process":
            run["services"]["api"].append(copy.deepcopy(first))
        if fault == "wrong-image":
            run["images"]["application"] = "unexpected"
        if fault == "wrong-gate":
            run["fixtureGates"][next(iter(catalog))] = "blocked"
        if fault == "no-revocation":
            run["revoked"] = False
        if fault == "missing-operation":
            del run["operationChecks"]["teamLeaseRevoked"]
        if fault == "failed-operation":
            run["operationChecks"]["independentApproval"] = False
        if fault == "numeric-operation":
            run["operationChecks"]["credentialReplayAndRotation"] = 1
        if fault == "wrong-ci-probe":
            run["ciProbeSha256"] = "0" * 64
        if fault == "missing-ci-probe":
            del run["ciProbeSha256"]
        if fault == "false-ci-lineage":
            run["operationChecks"]["signedCiLineage"] = False
        if fault == "qualification":
            run["qualifies"] = True
        (folder / "decision-service-manifest.json").write_bytes(build_raw)
        (folder / "decision-service-override.json").write_bytes(override_raw)
        (folder / "decision-service-code.json").write_bytes(code_raw)
        write("decision-service-trace.json", run)
        for suite in ("system", "access"):
            write(f"runtime-coverage-{suite}-final.json", runtime)
        check_service_decision_trace(folder)

    validate()
    faults = ("wrong-source", "wrong-ordinary", "wrong-insertion", "wrong-compiled", "extra-compiled",
              "omitted-module", "wrong-probe", "wrong-embedded", "extra-preload", "extra-environment",
              "unknown-edge", "boolean-count", "duplicate-row", "unknown-loaded", "wrong-process-digest",
              "no-snapshot", "no-worker-child", "duplicate-process", "wrong-image", "wrong-gate",
              "no-revocation", "qualification", "wrong-compiler", "nonreproducible", "part-count",
              "missing-operation", "failed-operation", "numeric-operation",
              "wrong-ci-probe", "missing-ci-probe", "false-ci-lineage")
    for fault in faults:
        try:
            validate(fault)
        except ValueError:
            continue
        raise AssertionError(f"Diagnostic service proof accepted: {fault}")
print("PASS thirty-one independent service decision proof refusal controls")
