"""Cross-check this run's synthetic artifacts. No deployment access or credentials."""
import base64
import gzip
import hashlib
import io
import json
import re
from pathlib import Path
import struct
import subprocess
import sys
import tarfile
import tempfile
import uuid

SCREENS = (
    "ai-static", "ai-static-mobile", "users", "teams", "services-mobile", "rotation-mobile", "rotation", "assets",
    "assets-mobile", "governance", "governance-mobile", "review", "review-mobile",
    "lineage-error", "lineage-mobile", "lineage",
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def compare_reports(folder, catalog):
    isolated = (folder / "isolation.ndjson").read_text().splitlines()
    remaining = set(catalog)
    for line in isolated:
        row = json.loads(line)
        name = row["fixture"]
        require(name in remaining, "Unexpected or duplicate fixture")
        remaining.remove(name)
        data = json.loads((folder / f"{name}.json").read_text())
        job = data["assessment"]
        report = job["report"]
        evidence = data["evidence"]
        manifest = evidence["manifest"]
        require(job["status"] == "completed" and manifest == report["manifest"], "Report mismatch")
        require(manifest["fixture"] == name and manifest["assetId"] == job["assetId"]
                and manifest["assessmentId"] == job["assessmentId"]
                and evidence["evidenceId"] == report["evidenceId"], "Evidence binding mismatch")
        require(manifest["snapshotDigest"] == row["snapshotDigest"] == catalog[name]
                and manifest["imageId"] == row["image"], "Evaluator or snapshot drift")
        if name in ("git-good", "git-bad"):
            source = manifest.get("source")
            require(isinstance(source, dict) and source == row.get("source"), "Git source lineage mismatch")
            fields = [source[k] for k in ("repositoryId", "commit", "commitSha256", "tree", "contentDigest")]
            pin = hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()
            require(pin == catalog[name], "Git source identity does not match the authorized pin")
        else:
            require("source" not in manifest and "source" not in row, "Unexpected Git lineage")
        require(evidence["result"] == {"version": row["version"], "observations": row["observations"]},
                "Isolated observations differ from API evidence")
    require(not remaining, "Missing isolated results")


def check_browser_session(folder):
    logout = json.loads((folder / "browser-session.json").read_text())
    require(logout == {"scope": "disposable-browser-logout-response-loss",
                       "actualServerRevocation": True, "warningVisible": True, "clientStateCleared": True,
                       "externalRevocation": True, "revokedSessionEvicted": True,
                       "expectedUnauthorizedCleanup": True, "malformedUnauthorizedEvicted": True}
            and all(type(logout[key]) is bool for key in logout if key != "scope"),
            "Incomplete browser session revocation proof")


def check_asset_retry(folder):
    proof = json.loads((folder / "asset-retry.json").read_text())
    require(proof == {"scope": "disposable-browser-asset-response-loss",
                      "registryReadWithheld": True, "recoveredRead": True, "confirmationScoped": True,
                      "posts": 3, "exactReplay": True, "malformedReceiptRefused": True,
                      "abandonRefreshRequired": True, "newHistoryEntries": 1, "databaseExactlyOne": True}
            and type(proof["posts"]) is int and type(proof["newHistoryEntries"]) is int
            and all(proof[key] is True for key in proof if key not in ("scope", "posts", "newHistoryEntries")),
            "Incomplete browser asset exact-retry proof")


def check_approval_retry(folder):
    proof = json.loads((folder / "approval-retry.json").read_text())
    require(proof == {"scope": "disposable-browser-approval-response-loss",
                      "posts": 3, "committed": True, "exactRetries": True,
                      "originalReceipts": True, "mismatchedReceiptRefused": True,
                      "frozenTicket": True, "recoveredRead": True}
            and type(proof["posts"]) is int
            and all(proof[key] is True for key in
                    ("committed", "exactRetries", "originalReceipts", "mismatchedReceiptRefused",
                     "frozenTicket", "recoveredRead")),
            "Incomplete real browser approval retry proof")


def check_governance_retry(folder):
    proof = json.loads((folder / "governance-retry.json").read_text())
    require(proof == {"scope": "disposable-browser-governance-response-loss",
                      "calls": 2, "committed": True, "exact": True, "replayed": True,
                      "closePosts": 1, "closeCommitted": True, "interruptedRead": True,
                      "uniqueHistory": True, "gateUnchanged": True}
            and type(proof["calls"]) is int and type(proof["closePosts"]) is int
            and all(proof[key] is True for key in
                    ("committed", "exact", "replayed", "closeCommitted", "interruptedRead",
                     "uniqueHistory", "gateUnchanged")),
            "Incomplete real browser governance retry proof")


def check_rotation_retry(folder):
    proof = json.loads((folder / "rotation-retry.json").read_text())
    require(set(proof) == {"scope", "realRetry", "controlled"}
            and proof["scope"] == "disposable-browser-rotation-intent",
            "Incorrect browser rotation proof scope")
    real = proof["realRetry"]
    require(set(real) == {"calls", "exact", "missingKeyRefused"}
            and type(real["calls"]) is int and real["calls"] == 2
            and real["exact"] is True and real["missingKeyRefused"] is True,
            "Incomplete real browser rotation retry proof")
    controlled = proof["controlled"]
    fields = {"exactRetry", "conflictRequiresRefresh", "cancelUsesCurrentVersion",
              "acceptedReadFailureNoRetry", "resumeForbidden"}
    require(set(controlled) == fields | {"posts"}
            and type(controlled["posts"]) is int and controlled["posts"] == 4
            and all(controlled[key] is True for key in fields),
            "Incomplete controlled browser rotation proof")


def check_browser(folder):
    for name in SCREENS:
        with (folder / f"{name}.png").open("rb") as image:
            header = image.read(24)
        require(header[:8] == b"\x89PNG\r\n\x1a\n" and header[12:16] == b"IHDR", "Invalid screenshot")
        width, height = struct.unpack(">II", header[16:24])
        mobile = name.endswith(("-mobile", "-error"))
        require(width == (390 if mobile else 1360) and height > 0, f"Check viewport for {name}")
    trace = json.loads((folder / "inspection-trace.json").read_text())
    require([step["step"] for step in trace["steps"]] == [
        "interrupted-read-withheld-result", "retry-verified-gate-and-approval", "escape-restored-focus"
    ], "Incomplete evidence read trace")
    check_editor_retry(folder)
    check_browser_session(folder)
    check_rotation_retry(folder)
    check_governance_retry(folder)
    check_approval_retry(folder)
    check_asset_retry(folder)



def check_editor_retry(folder):
    retry = json.loads((folder / "editor-retry.json").read_text())
    require(set(retry) == {"scope", "cases", "duplicateCorrection", "credentialNotRedisclosed", "staleVersionRefused", "databaseExactlyOnce"}
            and retry["scope"] == "disposable-browser-admin-response-loss"
            and retry["duplicateCorrection"] is True and retry["credentialNotRedisclosed"] is True
            and retry["staleVersionRefused"] is True
            and retry["databaseExactlyOnce"] is True
            and set(retry["cases"]) == {"role", "user", "credential"}
            and all(set(case) == {"calls", "committed", "replayed", "fieldsFrozen", "tokenWithheld", "malformedReceiptRefused"}
                    and type(case["calls"]) is int and case["calls"] == 3
                    and all(case[key] is True for key in
                            ("committed", "replayed", "fieldsFrozen", "tokenWithheld", "malformedReceiptRefused"))
                    for case in retry["cases"].values()), "Incomplete administrative exact-retry proof")


def check_browser_coverage(folder):
    first = None
    trace = json.loads((folder / "inspection-trace.json").read_text())
    for suite in ("system", "access"):
        result = json.loads((folder / f"browser-coverage-{suite}.json").read_text())
        require(set(result) == {"scope", "qualifies", "suite", "browserVersion", "bundleInventory", "scripts"}
                and result["scope"] == "disposable-chromium-raw-v8" and result["qualifies"] is False
                and result["suite"] == suite and result["browserVersion"] == trace["browser"],
                "Wrong browser coverage scope")
        inventory = result["bundleInventory"]
        require(0 < len(inventory) <= 32 and set(inventory) == set(result["scripts"])
                and (first is None or first == inventory), "Browser build inventory mismatch")
        first = inventory
        ranges = 0
        for name, script in result["scripts"].items():
            require(re.fullmatch(r"[a-zA-Z0-9_-]+\.js", name)
                    and re.fullmatch(r"[0-9a-f]{64}", inventory[name])
                    and set(script) == {"sha256", "length", "functions"}
                    and script["sha256"] == inventory[name]
                    and type(script["length"]) is int and 0 < script["length"] <= 8*1024*1024,
                    "Invalid browser bundle identity")
            executed = False
            for function in script["functions"]:
                require(set(function) == {"functionName", "isBlockCoverage", "ranges"}
                        and isinstance(function["functionName"], str) and len(function["functionName"]) <= 512
                        and type(function["isBlockCoverage"]) is bool and function["ranges"],
                        "Invalid browser function")
                for entry in function["ranges"]:
                    ranges += 1
                    require(set(entry) == {"startOffset", "endOffset", "count"}
                            and all(type(value) is int for value in entry.values())
                            and 0 <= entry["startOffset"] < entry["endOffset"] <= script["length"]
                            and entry["count"] >= 0 and ranges <= 250_000,
                            "Invalid browser range")
                    executed = executed or entry["count"] > 0
            require(executed, "Missing actual browser execution")


def verify_ci_signature(scope, event, public_key):
    require(set(event) == {"eventId", "version", "issuedAt", "repositoryId", "commit", "snapshotDigest", "signature"},
            "Unexpected signed event fields")
    for value in (*scope, event["eventId"]):
        require(str(uuid.UUID(value)) == value, "Invalid signed scope")
    require(type(event["version"]) is int and event["version"] > 0 and type(event["issuedAt"]) is int
            and event["issuedAt"] >= 0, "Invalid signed event version/time")
    key, signature = bytes.fromhex(public_key), bytes.fromhex(event["signature"])
    require(len(key) == 32 and key.hex() == public_key and len(signature) == 64
            and signature.hex() == event["signature"], "Invalid Ed25519 material")
    message = json.dumps(["ucap.ci-event.v1", *scope, event["version"], event["eventId"], event["issuedAt"],
                          event["repositoryId"], event["commit"], event["snapshotDigest"]],
                         separators=(",", ":")).encode("utf-8")
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        (root / "key.der").write_bytes(bytes.fromhex("302a300506032b6570032100") + key)
        (root / "message").write_bytes(message)
        (root / "signature").write_bytes(signature)
        process = subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-keyform", "DER",
                                  "-inkey", str(root / "key.der"), "-in", str(root / "message"),
                                  "-sigfile", str(root / "signature")],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        require(process.returncode == 0, "CI signature did not independently verify")


def check_ci_proof(data, fixture):
    proof = data["proof"]
    event, receipt = proof["event"], proof["receipt"]
    scope = [proof["organizationId"], data["assetId"], proof["actorId"]]
    verify_ci_signature(scope, event, proof["publicKey"])
    require(event["eventId"] == data["eventId"] and event["version"] == 1
            and all(event[key] == value for key, value in data["source"].items()), "CI proof source mismatch")
    require(receipt["id"] == data["assessmentId"] and receipt["status"] == "completed"
            and all(receipt[key] == value for key, value in event.items()), "CI proof receipt mismatch")
    assessment, evidence = proof["assessment"], proof["evidence"]
    report = assessment["report"]
    manifest = evidence["manifest"]
    reference = fixture["evidence"]["manifest"]
    require(assessment["status"] == "completed" and assessment["assessmentId"] == data["assessmentId"]
            and assessment["assetId"] == data["assetId"] and report["gate"] == data["gate"]
            and report["evidenceId"] == evidence["evidenceId"] == data["evidenceId"]
            and report["manifest"] == manifest and manifest["assessmentId"] == data["assessmentId"]
            and manifest["assetId"] == data["assetId"] and manifest["snapshotDigest"] == event["snapshotDigest"]
            and manifest["source"] == reference["source"] and manifest["fixture"] == reference["fixture"]
            and manifest["imageId"] == reference["imageId"]
            and evidence["result"] == fixture["evidence"]["result"], "CI proof evidence/gate mismatch")


def check_queue_admission(data):
    require(isinstance(data, dict)
            and set(data) == {"scope", "capacity", "overflowStatus", "before", "after",
                          "priorReplay", "receiptAbsent", "retryReplay", "cleaned"}
            and data["scope"] == "synthetic" and type(data["capacity"]) is int
            and data["capacity"] == 32 and type(data["overflowStatus"]) is int
            and data["overflowStatus"] == 429
            and all(data[k] is True for k in ("priorReplay", "receiptAbsent", "retryReplay", "cleaned"))
            and all(isinstance(data[k], list) and len(data[k]) == 4
                    and all(type(n) is int and 0 <= n < 10000 for n in data[k])
                    for k in ("before", "after"))
            and data["before"] == data["after"] and data["before"][0] >= 32
            and data["before"][1] >= 32, "Missing atomic queue admission evidence")


def check_ci_event(folder, catalog):
    data = json.loads((folder / "ci-event.json").read_text())
    require(data["scope"] == "synthetic" and data["gate"] == "pass"
            and data["identicalDeliveryCount"] == 4, "Incomplete signed CI gate result")
    capacity = data["queueCapacity"]
    require(isinstance(capacity, dict)
            and set(capacity) == {"limit", "overflowStatus", "receiptAbsent", "retryAccepted"}
            and type(capacity["limit"]) is int and capacity["limit"] == 32
            and type(capacity["overflowStatus"]) is int and capacity["overflowStatus"] == 429
            and capacity["receiptAbsent"] is True and capacity["retryAccepted"] is True,
            "Missing real signed CI queue capacity control")
    for key in ("eventId", "assessmentId", "assetId", "evidenceId"):
        require(str(uuid.UUID(data[key])) == data[key], "Invalid signed CI identity")
    fixture = json.loads((folder / "git-good.json").read_text())
    require(data["assetId"] == fixture["assessment"]["assetId"]
            and data["assessmentId"] != fixture["assessment"]["assessmentId"]
            and data["evidenceId"] != fixture["evidence"]["evidenceId"], "CI event not a new scoped assessment")
    source = fixture["evidence"]["manifest"]["source"]
    require(data["source"] == {"repositoryId": source["repositoryId"], "commit": source["commit"],
                               "snapshotDigest": catalog["git-good"]}, "CI source mismatch")
    check_ci_proof(data, fixture)
    successor = data["successor"]
    other = json.loads((folder / "git-bad.json").read_text())
    other_source = other["evidence"]["manifest"]["source"]
    require(successor["gate"] == "blocked" and successor["assetId"] == other["assessment"]["assetId"]
            and successor["assessmentId"] != other["assessment"]["assessmentId"]
            and successor["evidenceId"] != other["evidence"]["evidenceId"]
            and successor["source"] == {"repositoryId": other_source["repositoryId"], "commit": other_source["commit"],
                                        "snapshotDigest": catalog["git-bad"]}
            and successor["source"]["repositoryId"] == data["source"]["repositoryId"]
            and successor["source"]["commit"] != data["source"]["commit"]
            and successor["source"]["snapshotDigest"] != data["source"]["snapshotDigest"], "Missing distinct successor gate")
    for key in ("eventId", "assessmentId", "assetId", "evidenceId"):
        require(str(uuid.UUID(successor[key])) == successor[key] and successor[key] != data[key],
                "Successor identity reused")
    check_ci_proof(successor, other)
    require(data["ciCliExits"] == {"pass": 0, "blocked": 1, "unavailable": 2}, "Missing actual CI CLI gate exits")
    require(data["proof"]["organizationId"] == successor["proof"]["organizationId"]
            and data["proof"]["actorId"] != successor["proof"]["actorId"]
            and data["proof"]["publicKey"] != successor["proof"]["publicKey"], "Successor enrollment not distinct")
    for key in ("changedRevisionRejected", "priorGatePreserved", "successorScopeRequired", "successorRevocationRejected"):
        require(data[key] is True, "Missing successor negative control")
    for key in ("signatureTamperRejected", "scopeRejected", "staleRejected", "conflictingReplayRejected",
                "bindingRevocationRejected", "credentialRevocationRejected"):
        require(data[key] is True, "Missing signed CI negative control")


def check_critical_sdk_quickstart_mutations(folder):
    check_critical_catalog(folder, "sdk-quickstart", "sdk/javascript/quickstart.mjs",
                           "tests/sdk-quickstart-mutations.json", "tests/sdk-quickstart-invariants.test.mjs",
                           {"sdk/javascript/index.mjs"})


def check_critical_core_pool_mutations(folder):
    check_critical_catalog(folder, "core-pool", "packages/core/src/index.ts",
                           "tests/core-pool-mutations.json", "tests/core-pool-invariants.test.ts",
                           {"packages/core/src/ci-event.ts",
                            "packages/core/src/guidance.ts",
                            "packages/core/src/jobs.ts",
                            "packages/core/src/profile.ts",
                            "contracts/fixtures.json",
                            "contracts/repository-sources.json"})


def check_critical_worker_claim_mutations(folder):
    check_critical_catalog(folder, "worker-claim", "apps/worker/src/claim.ts",
                           "tests/worker-claim-mutations.json", "tests/worker-claim-invariants.test.ts",
                           {"apps/worker/src/dispatch.ts",
                            "tests/worker-command-probe.ts"})


def check_critical_worker_heartbeat_mutations(folder):
    check_critical_catalog(folder, "worker-heartbeat", "apps/worker/src/heartbeat.ts",
                           "tests/worker-heartbeat-mutations.json", "tests/worker-heartbeat-invariants.test.ts",
                           {"apps/worker/src/dispatch.ts",
                            "tests/worker-command-probe.ts"})


def check_critical_worker_health_mutations(folder):
    check_critical_catalog(folder, "worker-health", "apps/worker/src/health.ts",
                           "tests/worker-health-mutations.json", "tests/worker-health-invariants.test.ts",
                           {"tests/worker-command-probe.ts"})


def check_critical_worker_resident_mutations(folder):
    check_critical_catalog(folder, "worker-resident", "apps/worker/src/main.ts",
                           "tests/worker-resident-mutations.json", "tests/worker-resident-invariants.test.ts",
                           {"apps/worker/src/rotation.ts",
                            "tests/worker-command-probe.ts"})


def check_critical_http_boundary_mutations(folder):
    check_critical_catalog(folder, "http-boundary", "apps/api/src/main.ts",
                           "tests/http-boundary-mutations.json", "tests/http-boundary.test.ts",
                           {"apps/api/src/access.ts",
                            "apps/api/src/problem.ts",
                            "apps/api/src/request.ts",
                            "apps/api/src/resources.ts",
                            "apps/api/src/source-admission.ts",
                            "contracts/openapi.json",
                            "packages/identity/src/credentials.ts",
                            "tsconfig.base.json",
                            "apps/api/tsconfig.json",
                            "packages/core/tsconfig.json",
                            "packages/identity/tsconfig.json",
                            "packages/evidence/tsconfig.json"})


def check_critical_worker_rotation_mutations(folder):
    check_critical_catalog(folder, "worker-rotation", "apps/worker/src/rotation.ts",
                           "tests/worker-rotation-mutations.json", "tests/worker-rotation-invariants.test.ts", set())


def check_critical_runner_status_mutations(folder):
    check_critical_catalog(folder, "runner-status", "apps/worker/src/runner-status.ts",
                           "tests/runner-status-mutations.json", "tests/runner-status-invariants.test.ts", set())


def check_critical_directory_adapter_mutations(folder):
    check_critical_catalog(folder, "directory-adapter", "packages/identity/src/directory.ts",
                           "tests/directory-adapter-mutations.json", "tests/directory-adapter-invariants.test.ts",
                           {"packages/identity/src/credentials.ts",
                            "packages/identity/src/login-budget.ts"})


def check_critical_worker_finish_mutations(folder):
    check_critical_catalog(folder, "worker-finish", "apps/worker/src/finish.ts",
                           "tests/worker-finish-mutations.json", "tests/worker-finish-invariants.test.ts",
                           {"apps/worker/src/dispatch.ts",
                            "packages/core/src/profile.ts",
                            "contracts/fixtures.json",
                            "contracts/repository-sources.json"})


def check_critical_worker_dispatch_mutations(folder):
    check_critical_catalog(folder, "worker-dispatch", "apps/worker/src/dispatch.ts",
                           "tests/worker-dispatch-mutations.json", "tests/worker-dispatch-invariants.test.ts",
                           {"packages/core/src/profile.ts",
                            "contracts/fixtures.json",
                            "contracts/repository-sources.json"})


def check_critical_evidence_store_mutations(folder):
    check_critical_catalog(folder, "evidence-store", "packages/evidence/src/index.ts",
                           "tests/evidence-store-mutations.json", "tests/evidence-store-invariants.test.ts",
                           {"packages/evidence/src/envelope.ts",
                            "packages/evidence/src/files.ts"})


def check_critical_sdk_client_mutations(folder):
    check_critical_catalog(folder, "sdk-client", "sdk/javascript/index.mjs",
                           "tests/sdk-client-mutations.json", "tests/sdk-client-invariants.test.mjs", set())


def check_critical_authenticator_adapter_mutations(folder):
    check_critical_catalog(folder, "authenticator-adapter", "packages/identity/src/index.ts",
                           "tests/authenticator-adapter-mutations.json", "tests/authenticator-adapter.test.ts",
                           {"packages/identity/src/credentials.ts",
                            "packages/identity/src/login-budget.ts",
                            "packages/identity/src/directory.ts"})


def check_critical_resources_adapter_mutations(folder):
    check_critical_catalog(folder, "resources-adapter", "apps/api/src/resources.ts",
                           "tests/resources-adapter-mutations.json", "tests/resources-adapter.test.ts",
                           {"apps/api/src/problem.ts",
                            "packages/core/src/index.ts",
                            "packages/core/src/ci-event.ts",
                            "packages/core/src/profile.ts",
                            "packages/core/src/jobs.ts",
                            "packages/core/src/guidance.ts",
                            "contracts/fixtures.json",
                            "contracts/repository-sources.json"})


def check_critical_access_adapter_mutations(folder):
    check_critical_catalog(folder, "access-adapter", "apps/api/src/access.ts",
                           "tests/access-adapter-mutations.json", "tests/access-adapter.test.ts",
                           {"apps/api/src/problem.ts"})


def check_critical_config_parser_mutations(folder):
    check_critical_catalog(folder, "config-parser", "evaluator/config.mjs",
                           "tests/config-parser-mutations.json", "tests/config-parser-critical.test.mjs", set())


def check_critical_web_client_mutations(folder):
    check_critical_catalog(folder, "web-client", "apps/web/src/client.ts",
                           "tests/web-client-mutations.json", "tests/web-client.test.ts", set())


def check_critical_file_mutations(folder):
    check_critical_catalog(folder, "evidence-files", "packages/evidence/src/files.ts",
                           "tests/evidence-file-mutations.json", "tests/evidence-files.test.ts",
                           {"packages/evidence/src/envelope.ts"})


def check_critical_ci_mutations(folder):
    check_critical_catalog(folder, "ci-event", "packages/core/src/ci-event.ts",
                           "tests/ci-event-mutations.json", "tests/ci-event-invariants.test.ts", set())


def check_critical_envelope_mutations(folder):
    check_critical_catalog(folder, "evidence-envelope", "packages/evidence/src/envelope.ts",
                           "tests/evidence-envelope-mutations.json", "tests/evidence-envelope-invariants.test.ts", set())


def check_critical_request_mutations(folder):
    check_critical_catalog(folder, "request", "apps/api/src/request.ts",
                           "tests/request-mutations.json", "tests/request.test.ts", {"apps/api/src/problem.ts"})


def check_critical_guidance_mutations(folder):
    check_critical_catalog(folder, "guidance", "packages/core/src/guidance.ts",
                           "tests/guidance-mutations.json", "tests/guidance-invariants.test.ts",
                           {"packages/core/src/profile.ts", "contracts/fixtures.json",
                            "contracts/repository-sources.json"})


def check_critical_profile_mutations(folder):
    check_critical_catalog(folder, "profile", "packages/core/src/profile.ts",
                           "tests/profile-mutations.json", "tests/profile-invariants.test.ts",
                           {"contracts/fixtures.json", "contracts/repository-sources.json"})


def check_critical_credential_mutations(folder):
    check_critical_catalog(folder, "credential", "packages/identity/src/credentials.ts",
                           "tests/credential-mutations.json", "tests/credential-invariants.test.ts", set())


def check_critical_credential_input_mutations(folder):
    check_critical_catalog(folder, "credential-input", "packages/identity/src/input.ts",
                           "tests/credential-input-mutations.json", "tests/credential-input.test.ts",
                           {"packages/identity/src/credentials.ts"})


def check_critical_source_admission_mutations(folder):
    check_critical_catalog(folder, "source-admission", "apps/api/src/source-admission.ts",
                           "tests/source-admission-mutations.json", "tests/source-admission.test.ts", set())


def check_critical_provision_mutations(folder):
    check_critical_catalog(folder, "provision", "deploy/provision.mjs",
                           "tests/provision-mutations.json", "tests/provision-invariants.test.mjs", set())


def check_critical_project_guard_mutations(folder):
    check_critical_catalog(folder, "project-guard", "scripts/prepare-project.py",
                           "tests/prepare-project-mutations.json", "tests/prepare-project.py",
                           {"scripts/launcher.py", "scripts/git_source.py", "scripts/git_pack.py"},
                           runner="tests/prepare-project-mutations.py")


def check_critical_recover_host_mutations(folder):
    check_critical_catalog(folder, "recover-host", "scripts/recover.py",
                           "tests/recover-host-mutations.json", "tests/recover-host.py",
                           set(), runner="tests/recovery-host-mutations.py")


def check_critical_catalog(folder, label, source, catalog, suite, dependencies,
                           runner="tests/evidence-file-mutations.mjs"):
    root = Path(__file__).resolve().parents[1]
    paths = {source, catalog, suite, runner} | dependencies
    record = json.loads((folder / f"critical-mutations-{label}.json").read_text())
    require(set(record) == {"scope", "qualifies", "materials", "baseline", "outcomes", "detected", "total"}
            and record["scope"] == f"partial-critical-catalog-{label}"
            and record["qualifies"] is False, "Invalid critical mutation scope")
    require(record["materials"] == {path: hashlib.sha256((root / path).read_bytes()).hexdigest()
                                    for path in paths}, "Critical mutation source drift")
    entries = json.loads((root / catalog).read_text())
    tests = sorted({entry["expectedTest"] for entry in entries})
    require(record["baseline"] == {"exitCode": 0, "tests": tests}, "Critical mutation baseline drift")
    require(len(entries) > 0 and len({entry["id"] for entry in entries}) == len(entries)
            and type(record["total"]) is int and type(record["detected"]) is int
            and len(record["outcomes"]) == record["total"] == record["detected"] == len(entries),
            "Incomplete critical mutation catalog")
    original = (root / source).read_text()
    for entry, result in zip(entries, record["outcomes"]):
        require(set(result) == {"id", "expectedTest", "mutatedSha256", "result", "exitCode",
                                "failedTests", "assertionFailedTests"}
                and result["id"] == entry["id"] and result["expectedTest"] == entry["expectedTest"]
                and original.count(entry["before"]) == 1 and entry["before"] != entry["after"],
                "Unexpected critical mutation")
        changed = original.replace(entry["before"], entry["after"], 1)
        require(result["mutatedSha256"] == hashlib.sha256(changed.encode()).hexdigest()
                and result["result"] == "behavior-detected" and type(result["exitCode"]) is int
                and result["exitCode"] == 1, "Critical mutation behavior not verified")
        failed = result["failedTests"]
        assertions = result["assertionFailedTests"]
        require(failed == sorted(set(failed)) and assertions == sorted(set(assertions))
                and set(assertions) <= set(failed) <= set(tests)
                and entry["expectedTest"] in assertions, "Critical mutation expected assertion not observed")


def check_shell_coverage(folder):
    root = Path(__file__).resolve().parents[1]
    expected = {}
    for parent in ("scripts", "db"):
        for path in sorted((root / parent).glob("*.sh")):
            require(path.is_file() and not path.is_symlink(), "Unexpected shell source")
            code = path.read_bytes()
            expected[path.relative_to(root).as_posix()] = {
                "sha256": hashlib.sha256(code).hexdigest(),
                "maxLine": code.count(b"\n") + (not code.endswith(b"\n"))}
    for suite in ("system", "access"):
        result = json.loads((folder / f"shell-coverage-{suite}.json").read_text())
        require(set(result) == {"scope", "qualifies", "suite", "traceEvents", "files"}
                and result["scope"] == "disposable-host-shell-executed-lines"
                and result["qualifies"] is False and result["suite"] == suite
                and set(result["files"]) == set(expected), "Shell source coverage scope mismatch")
        unique = 0
        for path, record in result["files"].items():
            require(set(record) == {"sha256", "maxLine", "executedLines"}
                    and all(record[key] == value for key, value in expected[path].items()),
                    "Shell source bytes mismatch")
            lines = record["executedLines"]
            require(isinstance(lines, list) and all(type(line) is int and 1 <= line <= record["maxLine"] for line in lines)
                    and lines == sorted(set(lines)), "Shell executed line mismatch")
            unique += len(lines)
        require(type(result["traceEvents"]) is int and 0 < unique <= result["traceEvents"] <= 1_000_000,
                "Missing or excessive shell execution")
        required = ({"scripts/start.sh", "scripts/assess.sh", "scripts/runner.sh"} if suite == "system"
                    else {"scripts/diagnose.sh"})
        require(all(result["files"][path]["executedLines"] for path in required), "Missing host script execution")


RUNTIME_CHILD_ENTRIES = {f"apps/worker/dist/{name}.js" for name in
                         ("claim", "finish", "heartbeat", "runner-status", "health")}
RUNTIME_CHILD_ID = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")


def check_runtime_scripts(scripts, inventory, lengths, entrypoint):
    require(isinstance(scripts, dict) and entrypoint in scripts, "Missing runtime entrypoint")
    for path, script in scripts.items():
        require(path in inventory and set(script) == {"sha256", "functions"}
                and script["sha256"] == inventory[path]
                and isinstance(script["functions"], list) and script["functions"],
                "Process coverage build mismatch")
        for function in script["functions"]:
            require(set(function) == {"functionName", "isBlockCoverage", "ranges"}
                    and isinstance(function["functionName"], str) and len(function["functionName"]) <= 512
                    and type(function["isBlockCoverage"]) is bool and isinstance(function["ranges"], list)
                    and function["ranges"], "Invalid runtime function")
            for value in function["ranges"]:
                require(set(value) == {"startOffset", "endOffset", "count"}
                        and all(type(n) is int for n in value.values())
                        and 0 <= value["startOffset"] < value["endOffset"] <= lengths[path]
                        and value["count"] >= 0, "Invalid runtime range")

def check_runtime_coverage(folder):
    from urllib.parse import quote
    root = Path(__file__).resolve().parents[1]
    paths = ("tests/worker-child-coverage-preload.mjs", "tests/worker-child-coverage-drain.mjs",
             "tests/runtime-coverage.compose.yaml")
    raw = {path: (root / path).read_bytes() for path in paths}
    materials = {path: hashlib.sha256(data).hexdigest() for path, data in raw.items()}
    directive = "--import=data:text/javascript," + quote(raw[paths[0]].decode("utf-8"), safe="")
    require(raw[paths[2]].decode("utf-8").count(f'NODE_OPTIONS: "{directive}"') == 1,
            "Child runtime preload bytes differ")
    first = None
    first_lengths = None
    seen = set()

    for suite in ("system", "access"):
        child_entries = set()
        exit_pairs = set()
        for phase in ("before-rotation", "before-restore", "final"):
            result = json.loads((folder / f"runtime-coverage-{suite}-{phase}.json").read_text())
            require(set(result) == {"scope", "qualifies", "phase", "compiledInventory", "compiledLengths",
                                    "services", "children"}
                    and result["scope"] == "disposable-real-process-raw-v8"
                    and result["qualifies"] is False and result["phase"] == phase, "Wrong process coverage scope")
            inventory = result["compiledInventory"]
            lengths = result["compiledLengths"]
            require(inventory and (first is None or first == inventory) and (first_lengths is None or first_lengths == lengths)
                    and set(lengths) == set(inventory)
                    and all(re.fullmatch(r"(?:apps/(?:api|worker)|packages/[a-z-]+)/dist/[a-zA-Z0-9_-]+\.js", path)
                            and re.fullmatch(r"[0-9a-f]{64}", digest) and type(lengths[path]) is int
                            and 0 < lengths[path] <= 1048576 for path, digest in inventory.items()),
                    "Inconsistent image builds")
            first = inventory
            first_lengths = lengths
            require(set(result["services"]) == {"api", "worker"}, "Missing service coverage")
            for name, service in result["services"].items():
                require(set(service) == {"entrypoint", "scripts", "observedScripts"}
                        and service["entrypoint"] == f"apps/{name}/dist/main.js"
                        and len(service["scripts"]) == service["observedScripts"], "Missing process entrypoint")
                check_runtime_scripts(service["scripts"], inventory, lengths, service["entrypoint"])
            children = result["children"]
            require(set(children) == {"materials", "captureCount", "groups"}
                    and children["materials"] == materials and isinstance(children["groups"], list)
                    and type(children["captureCount"]) is int and 0 <= children["captureCount"] <= 1024,
                    "Invalid child source collector")
            count = 0
            previous = ""
            for group in children["groups"]:
                require(set(group) == {"entrypoint", "exitCode", "scripts", "captures"}
                        and group["entrypoint"] in RUNTIME_CHILD_ENTRIES and type(group["exitCode"]) is int
                        and 0 <= group["exitCode"] <= 255 and isinstance(group["captures"], list)
                        and group["captures"] and group["captures"] == sorted(set(group["captures"]))
                        and group["captures"][0] > previous, "Invalid child process group")
                previous = group["captures"][0]
                check_runtime_scripts(group["scripts"], inventory, lengths, group["entrypoint"])
                require(any(r["count"] > 0 for fn in group["scripts"][group["entrypoint"]]["functions"]
                            for r in fn["ranges"]), "Missing actual child entrypoint execution")
                for capture in group["captures"]:
                    require(isinstance(capture, str) and RUNTIME_CHILD_ID.fullmatch(capture) and capture not in seen,
                            "Duplicate or invalid child process capture")
                    seen.add(capture)
                    count += 1
                child_entries.add(group["entrypoint"])
                exit_pairs.add((group["entrypoint"], group["exitCode"]))
            require(count == children["captureCount"], "Child capture count mismatch")
        required = {"claim", "finish", "health", "runner-status" if suite == "system" else "heartbeat"}
        require({f"apps/worker/dist/{p}.js" for p in required} <= child_entries,
                "Actual worker child entrypoint coverage missing")
        require(("apps/worker/dist/finish.js", 0 if suite == "system" else 1) in exit_pairs,
                "Missing successful or revoked child completion evidence")


DIRECTORY_PHASES = ("mapped", "hostname-mismatch", "outage-recovery")
DIRECTORY_MATERIALS = ("tests/directory-coverage.py", "tests/runtime_coverage.py",
                       "tests/directory/test.sh", "tests/directory/compose.yaml", "tests/directory/coverage.compose.yaml")


def check_directory_coverage(folder):
    root = Path(__file__).resolve().parents[1]
    baseline = json.loads((folder / "runtime-coverage-system-final.json").read_text())
    materials = {path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in DIRECTORY_MATERIALS}
    for phase in DIRECTORY_PHASES:
        record = json.loads((folder / f"directory-coverage-{phase}.json").read_text())
        require(set(record) == {"scope", "qualifies", "phase", "compiledInventory", "compiledLengths", "materials", "service"}
                and record["scope"] == "disposable-directory-api-raw-v8" and record["qualifies"] is False
                and record["phase"] == phase and record["materials"] == materials
                and record["compiledInventory"] == baseline["compiledInventory"]
                and record["compiledLengths"] == baseline["compiledLengths"], "Directory capture identity drift")
        service = record["service"]
        require(set(service) == {"entrypoint", "scripts", "observedScripts"}
                and service["entrypoint"] == "apps/api/dist/main.js"
                and service["observedScripts"] == len(service["scripts"]), "Invalid directory service capture")
        check_runtime_scripts(service["scripts"], record["compiledInventory"], record["compiledLengths"], service["entrypoint"])
        directory = service["scripts"].get("packages/identity/dist/directory.js", {})
        for name in ("verifyDirectory", "directoryLogin"):
            require(any(fn["functionName"] == name and any(r["count"] > 0 for r in fn["ranges"])
                        for fn in directory.get("functions", [])), "Missing real directory authentication execution")


SDK_NATIVE = {"build": "sdk/javascript/build.mjs", "native": "sdk/javascript/index.mjs"}


def check_python_coverage(folder):
    import runpy
    module = runpy.run_path(str(Path(__file__).with_name("python_coverage_inventory.py")))
    root = Path(__file__).resolve().parents[1]
    raw = json.loads((folder / "python-coverage-raw.json").read_text())
    inventory = json.loads((folder / "python-coverage-inventory.json").read_text())
    require(module["summarize"](root, raw) == inventory,
            "Python source inventory or coverage drift")
    reports = {"unit": raw, **{suite: json.loads((folder / f"python-host-coverage-{suite}-raw.json").read_text())
                               for suite in ("system", "access")}}
    combined = json.loads((folder / "python-coverage-combined.json").read_text())
    require(module["combine"](root, reports) == combined, "Python host coverage reconciliation drift")


SDK_CI = {"pass": 0, "blocked": 1, "unavailable": 2}
SDK_CI_PATHS = {"sdk/javascript/ci-gate.mjs", "sdk/javascript/index.mjs"}


def check_sdk_source(path, script, unit):
    code = Path(path).read_bytes()
    digest = hashlib.sha256(code).hexdigest()
    require(unit["files"][path]["sha256"] == digest, "SDK source bytes mismatch")
    require(set(script) == {"sha256", "functions"} and script["sha256"] == digest,
            "SDK source digest mismatch")
    limit = len(code.decode("utf-8").encode("utf-16-le")) // 2
    executed = False
    for fn in script["functions"]:
        require(set(fn) == {"functionName", "isBlockCoverage", "ranges"}
                and isinstance(fn["functionName"], str) and len(fn["functionName"]) <= 512
                and type(fn["isBlockCoverage"]) is bool and fn["ranges"], "Invalid SDK function")
        for entry in fn["ranges"]:
            require(set(entry) == {"startOffset", "endOffset", "count"}
                    and all(type(value) is int for value in entry.values())
                    and 0 <= entry["startOffset"] < entry["endOffset"] <= limit
                    and entry["count"] >= 0, "Invalid SDK range")
            executed = executed or entry["count"] > 0
    require(executed, "Missing SDK execution")
    return digest


def check_sdk_ci_coverage(folder):
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    for label, exit_code in SDK_CI.items():
        report = json.loads((folder / f"sdk-ci-coverage-{label}.json").read_text())
        require(set(report) == {"scope", "qualifies", "outcome", "exitCode", "sourceInventory", "scripts"}
                and report["scope"] == "disposable-sdk-ci-raw-v8" and report["qualifies"] is False
                and report["outcome"] == label and type(report["exitCode"]) is int
                and report["exitCode"] == exit_code and set(report["scripts"]) == SDK_CI_PATHS,
                "Invalid CI CLI execution scope")
        expected = {path: check_sdk_source(path, data, unit) for path, data in report["scripts"].items()}
        require(report["sourceInventory"] == expected, "CI CLI source inventory drift")


SDK_QUICK = {"submit": ("sdk/javascript/quickstart.mjs", 0), "replay": ("sdk/javascript/quickstart.mjs", 0),
             "gate-pass": ("sdk/javascript/quickstart.mjs", 0), "gate-blocked": ("sdk/javascript/quickstart.mjs", 1),
             "access": ("sdk/javascript/access.mjs", 0)}


def check_sdk_quick_coverage(folder):
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    collector = hashlib.sha256(Path("tests/sdk-quickstart-coverage.py").read_bytes()).hexdigest()
    for label, (entrypoint, exit_code) in SDK_QUICK.items():
        report = json.loads((folder / f"sdk-quickstart-coverage-{label}.json").read_text())
        require(set(report) == {"scope", "qualifies", "outcome", "exitCode", "sourceInventory", "scripts", "collectorSha256"}
                and report["scope"] == "disposable-sdk-quickstart-raw-v8" and report["qualifies"] is False
                and report["outcome"] == label and type(report["exitCode"]) is int
                and report["exitCode"] == exit_code and report["collectorSha256"] == collector
                and set(report["scripts"]) == {entrypoint, "sdk/javascript/index.mjs"},
                "Invalid SDK quickstart execution scope")
        expected = {path: check_sdk_source(path, script, unit) for path, script in report["scripts"].items()}
        require(report["sourceInventory"] == expected, "SDK quickstart source inventory drift")


def check_sdk_coverage(folder):
    report = json.loads((folder / "sdk-native-coverage.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    require(set(report) == {"scope", "qualifies", "sourceInventory", "commands"}
            and report["scope"] == "disposable-sdk-native-raw-v8" and report["qualifies"] is False
            and set(report["commands"]) == set(SDK_NATIVE), "Invalid SDK scope")
    expected = {}
    for command, path in SDK_NATIVE.items():
        records = report["commands"][command]
        require(set(records) == {path}, "Unexpected SDK source inventory")
        expected[path] = check_sdk_source(path, records[path], unit)
    require(report["sourceInventory"] == expected, "SDK inventory drift")


EVALUATOR_PATHS = {"evaluator/evaluate.mjs", "evaluator/config.mjs", "evaluator/static.mjs"}


def check_evaluator_coverage(folder, catalog):
    report = json.loads((folder / "evaluator-coverage.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    require(set(report) == {"scope", "qualifies", "image", "preloadSha256", "sourceInventory", "fixtures"}
            and report["scope"] == "disposable-exact-sandbox-evaluator-raw-v8"
            and report["qualifies"] is False and set(report["fixtures"]) == set(catalog)
            and re.fullmatch(r"sha256:[a-f0-9]{64}", report["image"])
            and report["preloadSha256"] == hashlib.sha256(Path("tests/evaluator-coverage-preload.mjs").read_bytes()).hexdigest(),
            "Invalid evaluator coverage scope")
    rows = [json.loads(line) for line in (folder / "isolation.ndjson").read_text().splitlines()]
    normal = {row["fixture"]: row for row in rows}
    require(len(rows) == len(normal) and set(normal) == set(catalog), "Evaluator fixture inventory drift")
    for name, record in report["fixtures"].items():
        row = normal[name]
        value = {"version": row["version"], "observations": row["observations"]}
        digest = hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        require(set(record) == {"snapshotDigest", "observationSha256", "scripts"}
                and record["snapshotDigest"] == catalog[name] == row["snapshotDigest"]
                and row["image"] == report["image"] and record["observationSha256"] == digest
                and set(record["scripts"]) == EVALUATOR_PATHS, "Evaluator result or identity drift")
        expected = {path: check_sdk_source(path, script, unit) for path, script in record["scripts"].items()}
        require(report["sourceInventory"] == expected, "Evaluator source inventory drift")


EVIDENCE_DB_MATERIALS = ("package-lock.json", "vitest.coverage.config.ts", "tests/evidence-db-coverage-export.mjs",
                         "tests/evidence.test.ts", "tests/evidence-pg.test.ts", "scripts/check-evidence.sh")


GUIDANCE_SOURCE = "scripts/guidance.mjs"
GUIDANCE_SCENARIOS = {"assessment": 0, "invalid-json": 1, "incomplete": 1, "oversized": 1}


def check_guidance_coverage(folder):
    report = json.loads((folder / "guidance-coverage.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    baseline = json.loads((folder / "runtime-coverage-system-final.json").read_text())
    require(set(report) == {"scope", "qualifies", "collectorSha256", "compiledInventory", "compiledLengths",
                            "sourceInventory", "scenarios"}
            and report["scope"] == "disposable-offline-guidance-raw-v8" and report["qualifies"] is False
            and report["collectorSha256"] == hashlib.sha256(Path("tests/guidance-coverage.py").read_bytes()).hexdigest()
            and report["compiledInventory"] == baseline["compiledInventory"]
            and report["compiledLengths"] == baseline["compiledLengths"]
            and set(report["scenarios"]) == set(GUIDANCE_SCENARIOS), "Guidance coverage identity drift")
    for label, exit_code in GUIDANCE_SCENARIOS.items():
        record = report["scenarios"][label]
        require(set(record) == {"exitCode", "script", "backend"} and type(record["exitCode"]) is int
                and record["exitCode"] == exit_code, "Unexpected guidance exit")
        digest = check_sdk_source(GUIDANCE_SOURCE, record["script"], unit)
        require(report["sourceInventory"] == {GUIDANCE_SOURCE: digest}, "Guidance source identity drift")
        check_runtime_scripts(record["backend"], report["compiledInventory"], report["compiledLengths"],
                              "packages/core/dist/index.js")
    core = report["scenarios"]["assessment"]["backend"].get("packages/core/dist/guidance.js", {})
    require(any(fn["functionName"] == "guidance" and any(r["count"] > 0 for r in fn["ranges"])
                for fn in core.get("functions", [])), "Missing actual core guidance execution")


def check_evidence_db_coverage(folder):
    root = Path(__file__).resolve().parents[1]
    report = json.loads((folder / "evidence-db-coverage.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())["files"]
    expected = {path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
                for package in ("core", "evidence") for path in (root / "packages" / package / "src").glob("*.ts")}
    require(expected and set(report) == {"scope", "qualifies", "materials", "sources", "tests", "coverage"}
            and report["scope"] == "disposable-postgresql-evidence-source-v8" and report["qualifies"] is False
            and report["materials"] == {path: hashlib.sha256((root / path).read_bytes()).hexdigest()
                                         for path in EVIDENCE_DB_MATERIALS}
            and report["sources"] == expected and set(report["coverage"]) == set(expected),
            "Evidence database coverage identity drift")
    prior = json.loads((folder / "evidence-tests.json").read_text())
    tests = {}
    for file in prior["testResults"]:
        require(file["name"] not in tests and all(test["status"] == "passed" for test in file["assertionResults"]),
                "Evidence database baseline test failure")
        titles = sorted(test["title"] for test in file["assertionResults"])
        require(titles and len(set(titles)) == len(titles), "Ambiguous evidence test identities")
        tests[file["name"]] = titles
    require(prior["success"] is True and set(tests) == {"tests/evidence-pg.test.ts", "tests/evidence.test.ts"}
            and prior["numTotalTests"] == prior["numPassedTests"] == sum(map(len, tests.values()))
            and report["tests"] == tests, "Evidence source run did not execute the same test suite")
    for path, digest in expected.items():
        require(unit[path]["sha256"] == digest, "Evidence coverage source differs from unit baseline")
        source = (root / path).read_text().split("\n")
        data = report["coverage"][path]
        require(data["path"] == "/work/" + path, "Evidence coverage path drift")

        def location(loc):
            require(set(loc) == {"start", "end"}, "Invalid evidence location shape")
            complete = True
            for edge in ("start", "end"):
                pos = loc[edge]
                if pos == {}:
                    complete = False
                    continue
                require(set(pos) == {"line", "column"} and type(pos["line"]) is int
                        and 1 <= pos["line"] <= len(source), "Invalid evidence source line")
                column = pos["column"]
                # The pinned V8 converter can emit missing columns. Preserve
                # the raw location as incomplete, not an exact-location match.
                if column is None:
                    complete = False
                    continue
                limit = len(source[pos["line"]-1].encode("utf-16-le")) // 2
                require(type(column) is int and 0 <= column <= limit,
                        f"Invalid evidence source column: {path}:{pos['line']} ({column!r}, limit {limit})")
            if complete:
                require((loc["start"]["line"], loc["start"]["column"]) <=
                        (loc["end"]["line"], loc["end"]["column"]), "Reversed evidence source location")

        for mapping, counts in (("statementMap", "s"), ("fnMap", "f"), ("branchMap", "b")):
            require(isinstance(data[mapping], dict) and isinstance(data[counts], dict)
                    and set(data[mapping]) == set(data[counts]), "Evidence coverage counter inventory drift")
            for key, loc in data[mapping].items():
                hits = data[counts][key]
                if mapping == "statementMap":
                    location(loc)
                    require("line" in loc["start"], "Missing evidence statement source line")
                elif mapping == "fnMap":
                    location(loc["decl"])
                    location(loc["loc"])
                else:
                    require(isinstance(hits, list) and len(hits) == len(loc["locations"]) and hits,
                            "Evidence coverage branch mismatch")
                    location(loc["loc"])
                    for part in loc["locations"]:
                        location(part)
                counts_list = hits if mapping == "branchMap" else [hits]
                require(all(type(count) is int and count >= 0 for count in counts_list), "Invalid evidence coverage count")
    require(any(n > 0 for n in report["coverage"]["packages/evidence/src/index.ts"]["s"].values()),
            "Missing actual evidence store source execution")


ONEOFF_SCENARIOS = {
    "bootstrap-duplicate": ("bootstrap", 1, {"event": "identity.bootstrap.failed", "code": "INVALID_REQUEST"}),
    "bootstrap-created": ("bootstrap", 0, {"event": "identity.bootstrapped"}),
    "bootstrap-repeat": ("bootstrap", 1, {"event": "identity.bootstrap.failed", "code": "ALREADY_BOOTSTRAPPED"}),
    "recovery-valid": ("recovery-verifier", 0, {"event": "recovery-verifier.valid"}),
    "recovery-invalid-json": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-duplicate": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-invalid-utf8": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
    "recovery-oversized": ("recovery-verifier", 1, {"event": "recovery-verifier.denied"}),
}


def check_oneoff_coverage(folder):
    baseline = json.loads((folder / "runtime-coverage-system-final.json").read_text())
    materials = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                 for path in ("tests/oneoff-coverage.py", "tests/oneoff-coverage-child.mjs")}
    for label, (service, exit_code, observation) in ONEOFF_SCENARIOS.items():
        entry = f"packages/identity/dist/{service}.js"
        report = json.loads((folder / f"oneoff-coverage-{label}.json").read_text())
        require(set(report) == {"scope", "qualifies", "scenario", "entrypoint", "exitCode", "observation",
                                "materials", "compiledInventory", "compiledLengths", "scripts"}
                and report["scope"] == "disposable-real-oneoff-raw-v8" and report["qualifies"] is False
                and report["scenario"] == label and report["entrypoint"] == entry
                and type(report["exitCode"]) is int and report["exitCode"] == exit_code
                and report["observation"] == observation and report["materials"] == materials
                and report["compiledInventory"] == baseline["compiledInventory"]
                and report["compiledLengths"] == baseline["compiledLengths"], "One-off coverage identity drift")
        check_runtime_scripts(report["scripts"], report["compiledInventory"], report["compiledLengths"], entry)
        require(any(r["count"] > 0 for fn in report["scripts"][entry]["functions"] for r in fn["ranges"]),
                "Missing actual one-off entrypoint execution")


PROVISION_SOURCE = "deploy/provision.mjs"
PROVISION_SCENARIOS = {
    "stage-uninitialized": (1, "uninitialized-denied"),
    "validate-uninitialized": (1, "uninitialized-denied"),
    "create": (0, "created"),
    "repeat": (0, "preserved"),
    "stage": (0, "staged"),
    "initialize-repeat": (1, "initialize-denied"),
    "stage-duplicate": (1, "overwrite-denied"),
    "stage-missing-version": (1, "invalid-stage-denied"),
    "stage-leading-zero": (1, "invalid-stage-denied"),
    "stage-too-low": (1, "invalid-stage-denied"),
    "stage-too-high": (1, "invalid-stage-denied"),
    "stage-extra-argument": (1, "invalid-stage-denied"),
    "stage-unknown-command": (1, "invalid-stage-denied"),
    "stage-max": (0, "staged"),
    "missing-db": (1, "partial-denied"),
    "missing-api": (1, "partial-denied"),
    "missing-worker": (1, "partial-denied"),
    "missing-bootstrap": (1, "partial-denied"),
    "missing-key": (1, "partial-denied"),
    "password-size": (1, "invalid-file-denied"),
    "password-content": (1, "invalid-password-denied"),
    "key-size": (1, "invalid-file-denied"),
    "password-symlink": (1, "invalid-file-denied"),
    "password-dangling-symlink": (1, "invalid-file-denied"),
    "password-directory": (1, "invalid-file-denied"),
    "password-hardlink": (1, "invalid-file-denied"),
    "key-mode": (1, "invalid-file-denied"),
    "final-repeat": (0, "preserved"),
}


def check_provision_coverage(folder):
    report = json.loads((folder / "provision-coverage.json").read_text())
    data = Path(PROVISION_SOURCE).read_bytes()
    inventory = {PROVISION_SOURCE: hashlib.sha256(data).hexdigest()}
    lengths = {PROVISION_SOURCE: len(data.decode("utf-8").encode("utf-16-le")) // 2}
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())["files"]
    materials = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                 for path in (PROVISION_SOURCE, "tests/provision-coverage.py", "tests/provision-coverage-child.mjs")}
    require(set(report) == {"scope", "qualifies", "project", "image", "sourceInventory", "sourceLengths",
                            "materials", "scenarios", "cleanupVerified"}
            and report["scope"] == "disposable-provision-native-v8" and report["qualifies"] is False
            and report["cleanupVerified"] is True
            and re.fullmatch(r"ucap-provision-[a-f0-9-]{36}", report["project"])
            and re.fullmatch(r"sha256:[a-f0-9]{64}", report["image"])
            and report["sourceInventory"] == inventory and report["sourceLengths"] == lengths
            and unit[PROVISION_SOURCE]["sha256"] == inventory[PROVISION_SOURCE]
            and report["materials"] == materials
            and set(report["scenarios"]) == set(PROVISION_SCENARIOS), "Provision evidence identity drift")
    for label, (exit_code, observation) in PROVISION_SCENARIOS.items():
        row = report["scenarios"][label]
        require(set(row) == {"exitCode", "observation", "scripts"}
                and type(row["exitCode"]) is int and row["exitCode"] == exit_code
                and row["observation"] == observation and set(row["scripts"]) == {PROVISION_SOURCE},
                "Provision behavior mismatch")
        check_runtime_scripts(row["scripts"], inventory, lengths, PROVISION_SOURCE)
        require(any(r["count"] > 0 for fn in row["scripts"][PROVISION_SOURCE]["functions"] for r in fn["ranges"]),
                "Missing provision execution")


PROJECT_GUARD_SCENARIOS = {
    "fresh-and-repeat": "initialized-once-and-validated",
    "recreated-empty-objects": "validate-only-denied",
    "missing-all-secrets": "refused-without-creation",
    **{f"missing-{key}": "refused-without-creation" for key in
       ("db-secret", "api-secret", "worker-secret", "bootstrap-secret", "keys", "pgdata", "evidence")},
}


def check_project_guard(folder):
    report = json.loads((folder / "project-guard.json").read_text())
    materials = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                 for path in ("scripts/prepare-project.py", "scripts/launcher.py",
                              "deploy/provision.mjs", "compose.yaml", "tests/runtime-coverage.compose.yaml",
                              "tests/project-guard-live.py")}
    require(set(report) == {"scope", "qualifies", "project", "cleanupVerified", "scenarios", "materials"}
            and report["scope"] == "disposable-project-volume-guard" and report["qualifies"] is False
            and re.fullmatch(r"ucap-guard-[a-f0-9-]{36}", report["project"])
            and report["cleanupVerified"] is True and report["scenarios"] == PROJECT_GUARD_SCENARIOS
            and report["materials"] == materials, "Project guard evidence identity or outcomes changed")


def check_runtime_overlay(folder):
    overlay = json.loads((folder / "coverage-runtime-overlay.json").read_text())
    require(overlay["scope"] == "exact-location-runtime-overlay-on-vitest-denominator"
            and overlay["qualifies"] is False and overlay["reconciliations"], "Missing exact location overlay")
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    for metric in ("lines", "statements", "branches", "functions"):
        prior = overlay["baseline"][metric]
        now = overlay["summary"][metric]
        require(prior["total"] == unit["metrics"][metric]["total"] == now["total"]
                and prior["covered"] == unit["metrics"][metric]["covered"]
                and now["total"] >= now["covered"] >= prior["covered"], "Coverage denominator or counts drift")
    compiled = json.loads((folder / "runtime-coverage-system-final.json").read_text())["compiledInventory"]
    require({path: data["compiledSha256"] for path, data in overlay["maps"].items()} == compiled,
            "Mapped code does not match runtime inventory")
    for data in overlay["maps"].values():
        require(unit["files"][data["original"]]["sha256"] == data["sourceSha256"],
                "Source mapping identity drift")

    browser_inventory = json.loads((folder / "browser-coverage-system.json").read_text())["bundleInventory"]
    require({name: data["compiledSha256"] for name, data in overlay["browserMaps"].items()} == browser_inventory,
            "Browser maps differ from captured bundle")
    mapped_web = set()
    for data in overlay["browserMaps"].values():
        require(re.fullmatch(r"[0-9a-f]{64}", data["mapSha256"])
                and type(data["dependencySourcesExcluded"]) is int
                and data["dependencySourcesExcluded"] >= 0, "Invalid browser mapping evidence")
        for path, digest in data["firstPartySources"].items():
            require(re.fullmatch(r"apps/web/src/[a-zA-Z0-9_-]+\.tsx?", path)
                    and unit["files"][path]["sha256"] == digest, "Untrusted browser source mapping")
            mapped_web.add(path)
    require(mapped_web, "No first-party browser source mapped")
    sdk = json.loads((folder / "sdk-native-coverage.json").read_text())
    require(overlay["sdkSources"] == sdk["sourceInventory"], "SDK overlay source mismatch")
    for label in SDK_CI:
        raw = json.loads((folder / f"sdk-ci-coverage-{label}.json").read_text())
        require(overlay["sdkCiSources"] == raw["sourceInventory"], "CI CLI overlay source mismatch")
    require(all(row["source"] in overlay["sdkCiSources"] for row in overlay["reconciliations"]
                if row["service"] == "sdk-ci"), "Unexpected CI CLI overlay source")
    require(all(row["source"] in overlay["sdkSources"] for row in overlay["reconciliations"]
                if row["service"] == "sdk-native"), "Unexpected SDK overlay source")
    quick_sources = {}
    for label in SDK_QUICK:
        raw = json.loads((folder / f"sdk-quickstart-coverage-{label}.json").read_text())
        for path, digest in raw["sourceInventory"].items():
            require(path not in quick_sources or quick_sources[path] == digest, "SDK quickstart source drift")
            quick_sources[path] = digest
    require(overlay["sdkQuickSources"] == quick_sources
            and all(row["source"] in quick_sources for row in overlay["reconciliations"]
                    if row["service"] == "sdk-quickstart"), "SDK quickstart overlay identity drift")
    guidance = json.loads((folder / "guidance-coverage.json").read_text())
    require(overlay["guidanceSources"] == guidance["sourceInventory"]
            and all(row["source"] in overlay["guidanceSources"] for row in overlay["reconciliations"]
                    if row["service"] == "guidance"), "Guidance overlay identity drift")
    provision = json.loads((folder / "provision-coverage.json").read_text())
    actual_provision = [row for row in overlay["reconciliations"] if row["service"] == "provision"]
    require(overlay["provisionSources"] == provision["sourceInventory"]
            and len(actual_provision) == len(PROVISION_SCENARIOS)
            and {row["suite"] for row in actual_provision} == set(PROVISION_SCENARIOS)
            and all(row["source"] == PROVISION_SOURCE for row in actual_provision),
            "Provision overlay identity drift")
    evidence_db = json.loads((folder / "evidence-db-coverage.json").read_text())
    require(overlay["evidenceDbSources"] == evidence_db["sources"]
            and {row["source"] for row in overlay["reconciliations"] if row["service"] == "evidence-db"}
            == set(evidence_db["sources"]), "Evidence database overlay identity drift")
    evaluator = json.loads((folder / "evaluator-coverage.json").read_text())
    require(overlay["evaluatorSources"] == evaluator["sourceInventory"]
            and overlay["evaluatorImage"] == evaluator["image"], "Evaluator overlay identity drift")
    require(all(row["source"] in overlay["evaluatorSources"] for row in overlay["reconciliations"]
                if row["service"] == "evaluator"), "Unexpected evaluator overlay source")
    require(all(row["source"] in mapped_web for row in overlay["reconciliations"] if row["service"] == "browser"),
            "Browser reconciliation includes untrusted source")



def check_runtime_canonical(folder):
    report = json.loads((folder / "coverage-runtime-canonical.json").read_text())
    overlay = json.loads((folder / "coverage-runtime-overlay.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())["files"]
    require(set(report) == {"scope", "qualifies", "summary", "byKind", "files", "unitOnly"}
            and report["scope"] == "exact-build-runtime-map-diagnostic"
            and report["qualifies"] is False, "Invalid canonical runtime coverage scope")
    expected = {}

    def register(path, kind, name, sha256, observations):
        require(path in unit and path not in expected, "Unexpected canonical source")
        expected[path] = ({"kind": kind, "name": name, "sha256": sha256}, sorted(observations))

    stages = ("before-rotation", "before-restore", "final")
    snapshots = [(suite, phase, json.loads((folder / f"runtime-coverage-{suite}-{phase}.json").read_text()))
                 for suite in ("system", "access") for phase in stages]
    directory_snapshots = [(phase, json.loads((folder / f"directory-coverage-{phase}.json").read_text()))
                           for phase in DIRECTORY_PHASES]
    guidance = json.loads((folder / "guidance-coverage.json").read_text())
    oneoff = [(label, json.loads((folder / f"oneoff-coverage-{label}.json").read_text()))
              for label in ONEOFF_SCENARIOS]
    for name, data in overlay["maps"].items():
        register(data["original"], "backend", name, data["compiledSha256"],
                 [f"{suite}:{phase}:{service}" for suite, phase, snapshot in snapshots
                  for service, value in snapshot["services"].items() if name in value["scripts"]]
                 + [f"{suite}:{phase}:child:{group['captures'][0]}" for suite, phase, snapshot in snapshots
                    for group in snapshot["children"]["groups"] if name in group["scripts"]]
                 + [f"directory:{phase}:api" for phase, snapshot in directory_snapshots
                    if name in snapshot["service"]["scripts"]]
                 + [f"guidance:{label}:process" for label, record in guidance["scenarios"].items()
                    if name in record["backend"]]
                 + [f"oneoff:{label}" for label, record in oneoff if name in record["scripts"]])
    for name, data in overlay["browserMaps"].items():
        for path in data["firstPartySources"]:
            register(path, "browser", name, data["compiledSha256"],
                     [f"{suite}:final:browser" for suite in ("system", "access")])
    native = overlay["sdkSources"]
    ci = overlay["sdkCiSources"]
    quick = overlay["sdkQuickSources"]
    for path in set(native) | set(ci) | set(quick):
        observations = [f"sdk-native:{command}" for command, source in SDK_NATIVE.items() if source == path]
        if path in ci:
            observations.extend(f"sdk-ci:{label}" for label in SDK_CI)
        if path in quick:
            observations.extend(f"sdk-quickstart:{label}" for label, (entrypoint, _) in SDK_QUICK.items()
                                if path in {entrypoint, "sdk/javascript/index.mjs"})
        register(path, "sdk", path, unit[path]["sha256"], observations)
    for path, digest in overlay["guidanceSources"].items():
        register(path, "host-script", path, digest, [f"guidance:{label}" for label in GUIDANCE_SCENARIOS])
    for path, digest in overlay["provisionSources"].items():
        register(path, "provision", path, digest, [f"provision:{label}" for label in PROVISION_SCENARIOS])
    evaluator = json.loads((folder / "evaluator-coverage.json").read_text())
    for path, digest in overlay["evaluatorSources"].items():
        register(path, "evaluator", path, digest,
                 [f"evaluator:{fixture}" for fixture, data in evaluator["fixtures"].items() if path in data["scripts"]])
    require(set(report["files"]) == set(expected) and expected
            and report["unitOnly"] == {path: data["sha256"] for path, data in unit.items() if path not in expected},
            "Canonical runtime inventory drift")
    metrics = ("lines", "statements", "functions", "branches")

    def empty():
        return {name: {"total": 0, "covered": 0} for name in metrics}

    def count(values):
        require(all(type(value) is int and value >= 0 for value in values), "Invalid canonical counter")
        return {"total": len(values), "covered": sum(value > 0 for value in values)}

    totals = empty()
    kinds = {}
    root = Path(__file__).resolve().parents[1]
    for path, record in report["files"].items():
        source = (root / path).read_bytes()
        artifact, observations = expected[path]
        require(set(record) == {"sha256", "artifact", "observations", "coverage", "metrics", "incompleteLocations"}
                and record["sha256"] == unit[path]["sha256"] == hashlib.sha256(source).hexdigest()
                and record["artifact"] == artifact and record["observations"] == observations,
                "Canonical source or observation drift")
        data = record["coverage"]
        require(set(data) == {"statementMap", "fnMap", "branchMap", "s", "f", "b"},
                "Unexpected canonical map data")
        max_line = source.count(b"\n") + 1

        def location(loc):
            require(set(loc) == {"start", "end"}, "Invalid runtime location")
            complete = True
            for point in loc.values():
                # The pinned converter can report empty or null-column locations.
                # Retain these explicitly as incomplete, never as exact source credit.
                if point == {}:
                    complete = False
                    continue
                require(set(point) == {"line", "column"} and type(point["line"]) is int
                        and 1 <= point["line"] <= max_line
                        and (point["column"] is None or type(point["column"]) is int and point["column"] >= 0),
                        "Canonical location outside exact source")
                complete = complete and point["column"] is not None
            if complete:
                require((loc["start"]["line"], loc["start"]["column"]) <= (loc["end"]["line"], loc["end"]["column"]),
                        "Reversed canonical location")
            return complete

        incomplete = {name: {"total": 0, "covered": 0} for name in ("statements", "functions", "branchPaths")}
        incomplete["branchParents"] = 0

        def unlocated(name, counter):
            incomplete[name]["total"] += 1
            incomplete[name]["covered"] += counter > 0

        for mapping, counters in (("statementMap", "s"), ("fnMap", "f"), ("branchMap", "b")):
            require(set(data[mapping]) == set(data[counters]) and all(key.isascii() and key.isdecimal()
                    for key in data[mapping]), "Canonical counter inventory drift")
        lines = {}
        for key, loc in data["statementMap"].items():
            if not location(loc):
                unlocated("statements", data["s"][key])
            require("line" in loc["start"], "Missing canonical statement source line")
            line = loc["start"]["line"]
            lines[line] = max(lines.get(line, 0), data["s"][key])
        for key, fn in data["fnMap"].items():
            loc = location(fn["loc"])
            decl = location(fn["decl"])
            if not loc or not decl:
                unlocated("functions", data["f"][key])
        branches = []
        for key, branch in data["branchMap"].items():
            if not location(branch["loc"]):
                incomplete["branchParents"] += 1
            require(len(branch["locations"]) == len(data["b"][key]), "Canonical branch path inventory drift")
            for loc, counter in zip(branch["locations"], data["b"][key]):
                if not location(loc):
                    unlocated("branchPaths", counter)
            branches.extend(data["b"][key])
        require(record["incompleteLocations"] == incomplete, "Canonical incomplete source location drift")
        result = {"lines": count(list(lines.values())), "statements": count(list(data["s"].values())),
                  "functions": count(list(data["f"].values())), "branches": count(branches)}
        require(record["metrics"] == result and (observations or not any(c["covered"] for c in result.values())),
                "Canonical counts or unobserved source credit drift")
        kind = kinds.setdefault(artifact["kind"], empty())
        for name in metrics:
            for field, n in result[name].items():
                totals[name][field] += n
                kind[name][field] += n
    require(report["summary"] == totals and report["byKind"] == kinds, "Canonical runtime aggregate drift")


def check_runtime_lines(folder):
    report = json.loads((folder / "coverage-runtime-lines.json").read_text())
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    raw = json.loads((folder / "coverage-vitest-raw.json").read_text())
    overlay = json.loads((folder / "coverage-runtime-overlay.json").read_text())
    require(report["scope"] == "exact-source-executable-line-union"
            and report["qualifies"] is False, "Wrong line evidence scope")
    require(set(report["files"]) == set(unit["files"]), "Line inventory drift")
    mapped = {entry["original"] for entry in overlay["maps"].values()}
    mapped.update(path for entry in overlay["browserMaps"].values() for path in entry["firstPartySources"])
    mapped.update(overlay["sdkSources"])
    mapped.update(overlay["sdkCiSources"])
    mapped.update(overlay["sdkQuickSources"])
    mapped.update(overlay["evaluatorSources"])
    mapped.update(overlay["evidenceDbSources"])
    mapped.update(overlay["guidanceSources"])
    mapped.update(overlay["provisionSources"])
    evidence_db = json.loads((folder / "evidence-db-coverage.json").read_text())
    for path, data in evidence_db["coverage"].items():
        merged = report["files"][path]["runtime"]
        for key, loc in data["statementMap"].items():
            require(merged.get(str(loc["start"]["line"]), -1) >= data["s"][key],
                    "Evidence source execution lost in line union")
    summary = dict(total=0, covered=0, baselineTotal=0, baselineCovered=0)
    raw_paths = set()
    for path, data in report["files"].items():
        source = Path(path).read_bytes()
        require(data["sha256"] == unit["files"][path]["sha256"] == hashlib.sha256(source).hexdigest()
                and data["maxLine"] == source.count(b"\n") + 1, "Line source identity drift")
        matches = [name for name in raw if name.endswith("/" + path)]
        require(len(matches) == 1 and matches[0] not in raw_paths, "Raw unit path mismatch")
        raw_paths.add(matches[0])
        unit_file = raw[matches[0]]
        reconstructed = {}
        for key, loc in unit_file["statementMap"].items():
            line = str(loc["start"]["line"])
            reconstructed[line] = max(reconstructed.get(line, 0), unit_file["s"][key])
        require(data["unit"] == reconstructed, "Raw unit line count drift")
        require(path in mapped or not data["runtime"], "Unmapped source received runtime credit")
        for lines in (data["unit"], data["runtime"]):
            require(all(line.isdecimal() and str(int(line)) == line and 1 <= int(line) <= data["maxLine"]
                        and type(count) is int and count >= 0 for line, count in lines.items()),
                    "Invalid source line range")
        union = dict(data["unit"])
        for line, count in data["runtime"].items():
            union[line] = max(union.get(line, 0), count)
        require(data["union"] == union, "Source line union mismatch")
        counts = dict(total=len(union), covered=sum(count > 0 for count in union.values()),
                      baselineTotal=len(data["unit"]), baselineCovered=sum(count > 0 for count in data["unit"].values()))
        require(all(data[key] == value for key, value in counts.items()), "Line aggregate drift")
        for key, value in counts.items():
            summary[key] += value
    require(raw_paths == set(raw) and report["summary"] == summary
            and summary["baselineTotal"] == unit["metrics"]["lines"]["total"]
            and summary["baselineCovered"] == unit["metrics"]["lines"]["covered"], "Line total drift")


def coverage_priorities(lines, canonical, python, raw_python):
    """Report bounded verified source gaps without source text or runtime values."""
    def top(rows):
        return sorted((row for row in rows if row["missing"]),
                      key=lambda row: (-row["missing"], row["path"]))[:12]

    javascript = []
    for path, record in lines["files"].items():
        missing = sorted(int(line) for line, count in record["union"].items() if count == 0)
        require(len(missing) == record["total"] - record["covered"], "JS gap count mismatch")
        javascript.append({"path": path, "missing": len(missing), "total": record["total"],
                           "firstMissingLines": missing[:24]})
    python_lines = []
    for path, record in python["files"].items():
        absent = set(raw_python[0]["files"][path]["missing_lines"])
        for report in raw_python[1:]:
            absent.difference_update(report["files"][path]["executed_lines"])
        metrics = record["lines"]
        require(len(absent) == metrics["total"] - metrics["covered"], "Python gap count mismatch")
        python_lines.append({"path": path, "missing": len(absent), "total": metrics["total"],
                             "firstMissingLines": sorted(absent)[:24]})
    branches = []
    for path, record in canonical["files"].items():
        metrics = record["metrics"]["branches"]
        incomplete = record["incompleteLocations"]
        branches.append({"path": path, "missing": metrics["total"] - metrics["covered"],
                         "total": metrics["total"],
                         "incompleteParents": incomplete["branchParents"],
                         "incompletePaths": incomplete["branchPaths"]["total"]})
    return {"scope": "verified-source-gap-diagnostic", "qualifies": False,
            "javascriptLines": top(javascript), "pythonLines": top(python_lines),
            "runtimeOnlyBranches": top(branches)}


def check_decision_inventory(folder):
    root = Path(__file__).resolve().parents[1]
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    inventory = json.loads((folder / "decision-inventory.json").read_text())
    require(set(inventory) == {"scope", "qualifies", "measurement", "sourceFiles",
                               "decisionCount", "edgeCount", "instrumentableEdges", "files"}
            and inventory["scope"] == "js-ts-syntactic-decision-inventory"
            and inventory["qualifies"] is False and inventory["measurement"] == "not-yet-reconciled"
            and set(inventory["files"]) == set(unit["files"])
            and type(inventory["sourceFiles"]) is int
            and inventory["sourceFiles"] == unit["sourceFiles"] == len(unit["files"]),
            "Invalid decision source inventory")
    supported = {"if", "conditional", "while", "do", "for", "and", "or"}
    specifications = {kind: ("boolean", ["false", "true"]) for kind in supported}
    specifications.update({kind: (None, ["false", "true"]) for kind in ("and-assignment", "or-assignment")})
    specifications.update({"nullish": ("nullish", ["nullish", "present"]),
                           "nullish-assignment": (None, ["nullish", "present"]),
                           "default": (None, ["undefined", "provided"])})
    specifications.update({kind: (None, ["next", "done"]) for kind in ("for-of", "for-await-of", "for-in")})
    totals = {"decisionCount": 0, "edgeCount": 0, "instrumentableEdges": 0}
    for path, record in inventory["files"].items():
        source = root / path
        data = source.read_bytes()
        require(source.is_file() and not source.is_symlink()
                and set(record) == {"sha256", "length", "decisions"}
                and record["sha256"] == unit["files"][path]["sha256"] == hashlib.sha256(data).hexdigest()
                and type(record["length"]) is int
                and record["length"] == len(data.decode("utf-8").encode("utf-16-le")) // 2
                and isinstance(record["decisions"], list), "Decision source identity mismatch")
        ids = set()
        previous = (-1, -1)
        for row in record["decisions"]:
            require(set(row) == {"id", "kind", "start", "end", "anchorStart", "anchorEnd", "mode", "edges"}
                    and all(type(row[key]) is int for key in ("start", "end", "anchorStart", "anchorEnd"))
                    and 0 <= row["start"] <= row["anchorStart"] < row["anchorEnd"] <= row["end"] <= record["length"]
                    and (row["start"], row["end"]) >= previous
                    and row["id"] == f"{row['kind']}:{row['start']}:{row['end']}"
                    and row["id"] not in ids and isinstance(row["edges"], list)
                    and all(isinstance(edge, str) for edge in row["edges"])
                    and len(row["edges"]) == len(set(row["edges"])) > 0, "Invalid decision identity")
            ids.add(row["id"])
            previous = (row["start"], row["end"])
            if row["kind"] == "switch":
                require(row["mode"] is None, "Unsupported switch instrumentation claim")
                labels = row["edges"]
                cases = [re.fullmatch(r"(case|default)@([0-9]+)", edge) for edge in labels if edge != "no-match"]
                require(all(case is not None for case in cases)
                        and all(row["start"] < int(case[2]) < row["end"] for case in cases)
                        and [int(case[2]) for case in cases] == sorted({int(case[2]) for case in cases})
                        and sum(case[1] == "default" for case in cases) + labels.count("no-match") == 1
                        and ("no-match" not in labels or labels[-1] == "no-match"), "Invalid switch edges")
            elif row["kind"] == "optional":
                require(row["mode"] in (None, "nullish") and row["edges"] == ["nullish", "present"],
                        "Invalid optional decision instrumentation")
            else:
                require(row["kind"] in specifications
                        and (row["mode"], row["edges"]) == specifications[row["kind"]],
                        "Unexpected decision edge inventory")
            totals["decisionCount"] += 1
            totals["edgeCount"] += len(row["edges"])
            if row["mode"] is not None:
                totals["instrumentableEdges"] += len(row["edges"])
    require(totals["edgeCount"] > 0 and all(type(inventory[key]) is int and inventory[key] == value
                                          for key, value in totals.items()), "Decision totals mismatch")



def check_decision_trace(folder):
    root = Path(__file__).resolve().parents[1]
    raw = (folder / "decision-inventory.json").read_bytes()
    inventory = json.loads(raw)
    trace = json.loads((folder / "decision-trace.json").read_text())
    require(set(trace) == {"scope", "qualifies", "inventorySha256", "passed", "edgeCount",
                           "instrumentableEdges", "observedEdges", "suites"}
            and trace["scope"] == "separate-instrumented-unit-decision-trace"
            and trace["qualifies"] is False and trace["inventorySha256"] == hashlib.sha256(raw).hexdigest()
            and all(type(trace[k]) is int for k in ("passed", "edgeCount", "instrumentableEdges", "observedEdges"))
            and trace["edgeCount"] == inventory["edgeCount"]
            and trace["instrumentableEdges"] == inventory["instrumentableEdges"]
            and 0 < trace["observedEdges"] <= trace["instrumentableEdges"] <= trace["edgeCount"]
            and isinstance(trace["suites"], list) and trace["passed"] > 0, "Invalid actual decision trace")
    tracked = subprocess.check_output(["git", "ls-files", "-z", "--", "tests"], cwd=root).decode().split("\0")
    expected = {name for name in tracked if re.fullmatch(r"tests/[a-zA-Z0-9_./-]+\.test\.(ts|tsx|mjs|js)", name)}
    indexed = {(path, row["id"]): row for path, data in inventory["files"].items()
               for row in data["decisions"] if row["mode"] is not None}
    remaining = set(expected)
    observed = set()
    passed = 0
    for suite in trace["suites"]:
        require(set(suite) == {"suite", "sourceSha256", "passed", "skipped", "trace"}
                and suite["suite"] in remaining
                and type(suite["passed"]) is int and suite["passed"] >= 0
                and type(suite["skipped"]) is int and suite["skipped"] >= 0
                and suite["passed"] + suite["skipped"] > 0, "Unexpected decision trace suite")
        remaining.remove(suite["suite"])
        source = root / suite["suite"]
        require(source.is_file() and not source.is_symlink()
                and hashlib.sha256(source.read_bytes()).hexdigest() == suite["sourceSha256"],
                "Decision trace test source changed")
        passed += suite["passed"]
        rows = suite["trace"]
        if rows is None:
            require(suite["passed"] == 0, "Missing execution trace for passing suite")
            continue
        require(isinstance(rows, list) and len(rows) <= len(indexed), "Invalid decision trace rows")
        seen = set()
        for row in rows:
            require(set(row) == {"path", "id", "counts"}, "Unexpected decision trace fields")
            key = (row["path"], row["id"])
            require(key in indexed and key not in seen
                    and set(row["counts"]) == set(indexed[key]["edges"])
                    and all(type(count) is int and 0 <= count < 2**53 for count in row["counts"].values())
                    and 0 < sum(row["counts"].values()) < 2**53, "Unsupported or invalid observed decision edge")
            seen.add(key)
            observed.update((*key, edge) for edge, count in row["counts"].items() if count)
    require(not remaining and passed == trace["passed"] and len(observed) == trace["observedEdges"],
            "Decision trace scope or edge totals mismatch")
    print("Instrumented unit decision edges (not qualification):", json.dumps({
        "observed": len(observed), "instrumentable": trace["instrumentableEdges"],
        "total": trace["edgeCount"], "passingTests": passed}, sort_keys=True))



def check_browser_decision_trace(folder):
    root = Path(__file__).resolve().parents[1]
    raw = (folder / "decision-inventory.json").read_bytes()
    inventory = json.loads(raw)
    manifest_raw = (folder / "decision-browser-build.json").read_bytes()
    manifest = json.loads(manifest_raw)
    digest = hashlib.sha256(raw).hexdigest()
    require(set(manifest) == {"scope", "qualifies", "inventorySha256", "transformed", "outputs"}
            and manifest["scope"] == "test-only-browser-decision-build"
            and manifest["qualifies"] is False and manifest["inventorySha256"] == digest
            and isinstance(manifest["transformed"], dict) and "apps/web/src/main.tsx" in manifest["transformed"],
            "Invalid diagnostic build scope")
    transformed = manifest["transformed"]
    require(set(transformed) == {path for path in inventory["files"] if path.startswith("apps/web/src/")},
            "Incomplete diagnostic browser source inventory")
    for path, data in transformed.items():
        require(path.startswith("apps/web/src/") and path in inventory["files"]
                and set(data) == {"sourceSha256", "transformedSha256"}
                and data["sourceSha256"] == inventory["files"][path]["sha256"]
                and re.fullmatch(r"[0-9a-f]{64}", data["transformedSha256"]),
                "Diagnostic transformed source mismatch")
        source = root / path
        require(source.is_file() and not source.is_symlink(), "Unexpected diagnostic browser source")
        payload = source.read_bytes()
        decisions = [row for row in inventory["files"][path]["decisions"] if row["mode"] is not None]
        rebuilt = diagnostic_instrument(payload.decode("utf-8"), path, decisions).encode()
        require(hashlib.sha256(payload).hexdigest() == data["sourceSha256"]
                and hashlib.sha256(rebuilt).hexdigest() == data["transformedSha256"],
                "Diagnostic browser instrumentation bytes differ")
    outputs = manifest["outputs"]
    require(isinstance(outputs, dict) and 2 <= len(outputs) <= 33
            and "index.html" in outputs and any(name.endswith(".js") for name in outputs),
            "Invalid diagnostic build inventory")
    for name, data in outputs.items():
        require(re.fullmatch(r"(index\.html|assets/[a-zA-Z0-9_-]+\.(js|css))", name)
                and set(data) == {"sha256", "bytes"} and re.fullmatch(r"[0-9a-f]{64}", data["sha256"])
                and type(data["bytes"]) is int and 0 < data["bytes"] <= 8 * 1024 * 1024,
                "Invalid diagnostic build output")
    archive = folder / "decision-browser-build.tar"
    require(0 < archive.stat().st_size <= 80 * 1024 * 1024, "Diagnostic build archive size refused")
    remaining = set(outputs)
    directory_seen = False
    # Read-only archive inspection; never extract or follow archived paths.
    with tarfile.open(archive, "r:") as bundle:
        for member in bundle:
            if member.name == "assets" and member.isdir() and not directory_seen:
                directory_seen = True
                continue
            require(member.name in remaining and member.isfile() and not member.issparse()
                    and member.size == outputs[member.name]["bytes"], "Unexpected diagnostic archive member")
            remaining.remove(member.name)
            with bundle.extractfile(member) as stream:
                require(hashlib.file_digest(stream, "sha256").hexdigest() == outputs[member.name]["sha256"],
                        "Diagnostic archived bytes changed")
    require(directory_seen and not remaining, "Incomplete diagnostic archive")
    indexed = {(path, row["id"]): row for path in transformed
               for row in inventory["files"][path]["decisions"] if row["mode"] is not None}
    ordinary = json.loads((folder / "inspection-trace.json").read_text())
    unit = json.loads((folder / "decision-trace.json").read_text())
    observed = {(row["path"], row["id"], edge)
                for suite in unit["suites"] for row in suite["trace"] or []
                for edge, count in row["counts"].items() if count}
    measurements = {"unit": len(observed)}
    paths = {"/" if name == "index.html" else "/" + name for name in outputs}
    expected = {
        "access": ["admin-navigation-search-filter-and-unsaved-editor", "controlled-rotation-intent-retry-conflict-and-refresh",
                   "asset-read-and-unsent-confirmation"],
        "system": ["blocked-ai-critical-and-signed-evidence-read", "read-only-registry-evidence-inspection"],
    }
    for suite, steps in expected.items():
        trace = json.loads((folder / f"decision-browser-{suite}.json").read_text())
        require(set(trace) == {"scope", "qualifies", "suite", "browserVersion", "inventorySha256",
                               "buildManifestSha256", "served", "steps", "rows"}
                and trace["scope"] == "disposable-probe-browser-ui" and trace["qualifies"] is False
                and trace["suite"] == suite and trace["browserVersion"] == ordinary["browser"]
                and trace["inventorySha256"] == digest
                and trace["buildManifestSha256"] == hashlib.sha256(manifest_raw).hexdigest()
                and trace["steps"] == steps and isinstance(trace["served"], list)
                and len(trace["served"]) == len(set(trace["served"]))
                and set(trace["served"]) <= paths and "/" in trace["served"]
                and any(path.endswith(".js") for path in trace["served"])
                and isinstance(trace["rows"], list) and 0 < len(trace["rows"]) <= len(indexed),
                "Invalid actual browser decision trace")
        seen = set()
        edges = set()
        for row in trace["rows"]:
            require(set(row) == {"path", "id", "counts"}, "Unexpected browser decision trace fields")
            key = (row["path"], row["id"])
            require(key in indexed and key not in seen
                    and set(row["counts"]) == set(indexed[key]["edges"])
                    and all(type(count) is int and 0 <= count < 2**53 for count in row["counts"].values())
                    and 0 < sum(row["counts"].values()) < 2**53, "Unsupported or invalid browser decision edge")
            seen.add(key)
            edges.update((*key, edge) for edge, count in row["counts"].items() if count)
        require(edges, "Missing observed browser edges")
        measurements[suite] = len(edges)
        observed.update(edges)
    require(0 < len(observed) <= inventory["instrumentableEdges"] <= inventory["edgeCount"],
            "Invalid integrated decision edge union")
    print("Instrumented unit plus browser decision edges (not qualification):", json.dumps({
        **measurements, "union": len(observed), "instrumentable": inventory["instrumentableEdges"],
        "total": inventory["edgeCount"]}, sort_keys=True))


SERVICE_SOURCE = re.compile(r"(apps/(api|worker)|packages/[a-z-]+)/src/[a-zA-Z0-9_-]+\.ts")
SERVICE_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def diagnostic_instrument(source, path, decisions):
    # Independently reproduce the expression insertions at UTF-16 offsets,
    # without executing the JavaScript generator or any collected code.
    points = {}
    for row in decisions:
        require(row["mode"] in ("boolean", "nullish")
                and 0 <= row["anchorStart"] < row["anchorEnd"] <= len(source.encode("utf-16-le")) // 2,
                "Invalid diagnostic anchor")
        points.setdefault(row["anchorStart"], [[], []])[0].append(row)
        points.setdefault(row["anchorEnd"], [[], []])[1].append(row)
    output = source.encode("utf-16-le")
    for position, (opening, closing) in sorted(points.items(), reverse=True):
        insert = "))" * len(closing)
        for row in sorted(opening, key=lambda item: (-item["anchorEnd"], item["id"])):
            args = ",".join(json.dumps(value, ensure_ascii=False) for value in (path, row["id"], row["mode"]))
            insert += "globalThis.__ucapDecisionProbe(" + args + ",("
        offset = 2 * position
        output = output[:offset] + insert.encode("utf-16-le") + output[offset:]
    return output.decode("utf-16-le")


def check_service_decision_trace(folder):
    root = Path(__file__).resolve().parents[1]

    def raw(name, limit):
        path = folder / name
        require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= limit,
                "Invalid diagnostic artifact size or type")
        return path.read_bytes()

    def digest(data):
        return hashlib.sha256(data).hexdigest()

    inventory_raw = raw("decision-inventory.json", 4 * 1024 * 1024)
    inventory = json.loads(inventory_raw)
    manifest_raw = raw("decision-service-manifest.json", 1024 * 1024)
    manifest = json.loads(manifest_raw)
    instrumenter = (root / "tests/decision-inventory.mjs").read_text()
    preload = (root / "tests/service-decision-preload.mjs").read_bytes()
    node = re.search(r"^FROM node:([0-9.]+)-alpine@", (root / "deploy/Dockerfile").read_text(), re.M)
    expected = {p for p in inventory["files"] if SERVICE_SOURCE.fullmatch(p)}
    compiler = json.loads((root / "package.json").read_text())["devDependencies"]["typescript"]
    options = json.loads((root / "tsconfig.base.json").read_text())["compilerOptions"]
    options.update(composite=False, declaration=False, noCheck=True, rootDir=".", outDir="out")
    code_raw = raw("decision-service-code.json", 4 * 1024 * 1024)
    require(set(manifest) == {"scope", "qualifies", "inventorySha256", "probeSha256",
                               "instrumenterSha256", "nodeVersion", "compilerVersion",
                               "compilerOptions", "codeSha256", "reproducible", "files"}
            and manifest["scope"] == "test-only-service-decision-build" and manifest["qualifies"] is False
            and manifest["inventorySha256"] == digest(inventory_raw)
            and manifest["probeSha256"] == digest(preload)
            and manifest["instrumenterSha256"] == digest(instrumenter.encode())
            and node and manifest["nodeVersion"] == "v" + node[1]
            and manifest["compilerVersion"] == compiler and manifest["compilerOptions"] == options
            and manifest["codeSha256"] == digest(code_raw) and manifest["reproducible"] is True
            and set(manifest["files"]) == expected
            and {"apps/api/src/main.ts", "apps/worker/src/main.ts"} <= expected,
            "Diagnostic service build identity mismatch")
    ordinary = json.loads(raw("runtime-coverage-system-final.json", 16 * 1024 * 1024))["compiledInventory"]
    require(json.loads(raw("runtime-coverage-access-final.json", 16 * 1024 * 1024))["compiledInventory"]
            == ordinary, "Ordinary service builds differ")
    compiled = json.loads(code_raw)
    dispositions = {}
    indexed = {}
    for path, info in manifest["files"].items():
        source = (root / path).read_text()
        inv = inventory["files"][path]
        dist = path.replace("/src/", "/dist/").removesuffix(".ts") + ".js"
        decisions = [row for row in inv["decisions"] if row["mode"] is not None]
        require(set(info) == {"dist", "sourceSha256", "sourceLength", "ordinarySha256",
                              "instrumentedSourceSha256", "compiledSha256", "decisions"}
                and info["dist"] == dist and info["sourceSha256"] == inv["sha256"] == digest(source.encode())
                and type(info["sourceLength"]) is int
                and info["sourceLength"] == inv["length"] == len(source.encode("utf-16-le")) // 2
                and info["ordinarySha256"] == ordinary[dist]
                and info["decisions"] == decisions
                and info["instrumentedSourceSha256"] == digest(diagnostic_instrument(source, path, decisions).encode())
                and isinstance(compiled.get(dist), str) and 0 < len(compiled[dist].encode()) <= 1024 * 1024
                and info["compiledSha256"] == digest(compiled[dist].encode()), "Diagnostic module bytes mismatch")
        dispositions[path] = {key: info[key] for key in
                              ("sourceSha256", "ordinarySha256", "instrumentedSourceSha256", "compiledSha256")}
        for row in decisions:
            indexed[path, row["id"]] = row
    require(set(compiled) == {info["dist"] for info in manifest["files"].values()},
            "Unexpected diagnostic compiled module")

    override_raw = raw("decision-service-override.json", 2 * 1024 * 1024)
    override = json.loads(override_raw)
    env = override["services"]["api"]["environment"]
    directive = env["NODE_OPTIONS"]
    parts = env["UCAP_DECISION_PARTS"]
    require(isinstance(parts, str) and re.fullmatch(r"(?:[1-9]|1[0-6])", parts),
            "Unexpected diagnostic payload part count")
    count = int(parts)
    names = [f"UCAP_DECISION_{i}" for i in range(count)]
    require(override == {"services": {role: {"environment": env} for role in ("api", "worker")}}
            and set(env) == {"NODE_OPTIONS", "UCAP_DECISION_PARTS", *names}
            and all(isinstance(env[name], str) and 0 < len(env[name]) <= 49152 for name in names)
            and all(len(env[name]) == 49152 for name in names[:-1])
            and isinstance(directive, str) and len(directive) <= 32 * 1024
            and directive.startswith("--import=data:text/javascript;base64,"),
            "Unexpected diagnostic override")
    code = base64.b64decode(directive.split(",", 1)[1], validate=True)
    # Only the exact source probe and instrumenter are approved. The public
    # alternate compiler output and manifest travel as bounded separate parts.
    start = instrumenter.index("export function instrument(") + len("export ")
    end = instrumenter.index("\n\nexport function inventory(", start)
    instrument = instrumenter[start:end]
    require(code == preload + ("\ninstall((" + instrument + "));\n").encode(),
            "Diagnostic preload source drift")
    packed = base64.b64decode("".join(env[name] for name in names), validate=True)
    with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
        bundle = stream.read(8 * 1024 * 1024 + 1)
    require(len(bundle) <= 8 * 1024 * 1024
            and json.loads(bundle) == {"manifest": manifest_raw.decode(), "code": code_raw.decode()},
            "Embedded diagnostic artifacts mismatch")

    trace = json.loads(raw("decision-service-trace.json", 16 * 1024 * 1024))
    gates = {fixture: json.loads(raw(f"{fixture}.json", 1024 * 1024))["assessment"]["report"]["gate"]
             for fixture in json.loads((root / "contracts/fixtures.json").read_text())}
    require(set(trace) == {"scope", "qualifies", "manifestSha256", "overrideSha256", "images",
                           "onlyProbeEnvironmentChanged", "fixtureGates", "replay",
                           "versionCancellation", "revoked", "operationChecks", "services", "ciProbeSha256"}
            and trace["scope"] == "separate-disposable-instrumented-service-execution"
            and trace["qualifies"] is False and trace["manifestSha256"] == digest(manifest_raw)
            and trace["overrideSha256"] == digest(override_raw)
            and trace["ciProbeSha256"] == digest((root / "tests/service-decision-ci.mjs").read_bytes())
            and set(trace["images"]) == {"application", "evaluator"}
            and all(re.fullmatch(r"sha256:[0-9a-f]{64}", value) for value in trace["images"].values())
            and trace["fixtureGates"] == gates
            and all(trace[key] is True for key in ("onlyProbeEnvironmentChanged", "replay",
                                                   "versionCancellation", "revoked"))
            and isinstance(trace["operationChecks"], dict)
            and set(trace["operationChecks"]) == {"scopedDiscovery", "independentApproval",
                                                  "governanceGatePreserved", "teamLeaseRevoked",
                                                  "credentialReplayAndRotation", "accountRevocation",
                                                  "signedCiLineage", "signedCiReplay", "signedCiRevocation"}
            and all(value is True for value in trace["operationChecks"].values())
            and set(trace["services"]) == {"api", "worker"}, "Incomplete actual service decision execution")

    def edges(rows):
        return {(row["path"], row["id"], edge) for row in rows for edge, count in row["counts"].items() if count}

    unit = json.loads(raw("decision-trace.json", 8 * 1024 * 1024))
    observed = set().union(*(edges(suite["trace"] or []) for suite in unit["suites"]))
    measurements = {"unit": len(observed)}
    for suite in ("system", "access"):
        browser = json.loads(raw(f"decision-browser-{suite}.json", 4 * 1024 * 1024))
        points = edges(browser["rows"])
        measurements["browser-" + suite] = len(points)
        observed.update(points)
    identities = set()
    by_dist = {info["dist"]: path for path, info in manifest["files"].items()}
    for role, processes in trace["services"].items():
        principal = f"apps/{role}/dist/main.js"
        children = {f"apps/worker/dist/{name}.js" for name in
                    ("claim", "finish", "heartbeat", "runner-status", "health")} if role == "worker" else set()
        require(isinstance(processes, list) and 1 <= len(processes) <= 256, "Diagnostic process bound")
        snapshots = 0
        successes = {entry: 0 for entry in children}
        points = set()
        for process in processes:
            entry = process["entrypoint"]
            require(set(process) == {"scope", "qualifies", "manifestSha256", "id", "role",
                                    "entrypoint", "kind", "exitCode", "loaded", "rows"}
                    and process["scope"] == "disposable-probe-service" and process["qualifies"] is False
                    and process["manifestSha256"] == digest(manifest_raw) and process["role"] == role
                    and SERVICE_UUID.fullmatch(process["id"]) and process["id"] not in identities
                    and entry in ({principal} | children) and by_dist[entry] in process["loaded"]
                    and set(process["loaded"]) <= set(dispositions)
                    and all(dispositions[path] == proof for path, proof in process["loaded"].items()),
                    "Diagnostic process source identity mismatch")
            identities.add(process["id"])
            if entry == principal:
                require(process["kind"] == "snapshot" and process["exitCode"] is None,
                        "Invalid resident process snapshot")
                snapshots += 1
            else:
                require(process["kind"] == "exit" and type(process["exitCode"]) is int
                        and 0 <= process["exitCode"] <= 255, "Invalid child process status")
                successes[entry] += int(process["exitCode"] == 0)
            seen = set()
            require(isinstance(process["rows"], list) and len(process["rows"]) <= len(indexed),
                    "Invalid service decision rows")
            for row in process["rows"]:
                key = (row["path"], row["id"])
                require(set(row) == {"path", "id", "counts"} and key in indexed and key not in seen
                        and row["path"] in process["loaded"]
                        and set(row["counts"]) == set(indexed[key]["edges"])
                        and all(type(count) is int and 0 <= count < 2**53 for count in row["counts"].values())
                        and 0 < sum(row["counts"].values()) < 2**53, "Unsupported service decision edge")
                seen.add(key)
            points.update(edges(process["rows"]))
        require(snapshots == 1 and points, "Missing resident service decision evidence")
        if role == "worker":
            require(all(successes[f"apps/worker/dist/{name}.js"] >= len(gates)
                        for name in ("claim", "finish")), "Missing actual completed worker child evidence")
        measurements[role] = len(points)
        observed.update(points)
    require(0 < len(observed) <= inventory["instrumentableEdges"] <= inventory["edgeCount"],
            "Invalid combined service decision union")
    print("Instrumented unit, browser and service decision edges (not qualification):", json.dumps({
        **measurements, "union": len(observed), "instrumentable": inventory["instrumentableEdges"],
        "total": inventory["edgeCount"]}, sort_keys=True))


GENERAL_OPERATORS = {
    "===": "!==", "!==": "===", "==": "!=", "!=": "==",
    "<": "<=", "<=": "<", ">": ">=", ">=": ">",
    "&&": "||", "||": "&&", "??": "||", "&&=": "||=", "||=": "&&=", "??=": "||=",
    "+": "-", "-": "+", "*": "/", "/": "*", "%": "*",
    "+=": "-=", "-=": "+=", "*=": "/=", "/=": "*=",
}
GENERAL_TARGETS = {
    "apps/api/src/source-admission.ts": ("tests/source-admission.test.ts",),
    "packages/core/src/guidance.ts": ("packages/core/src/profile.ts", "contracts/fixtures.json",
                                      "contracts/repository-sources.json", "tests/guidance-invariants.test.ts"),
    "apps/api/src/request.ts": ("apps/api/src/problem.ts", "tests/request.test.ts"),
    "packages/identity/src/input.ts": ("packages/identity/src/credentials.ts", "tests/credential-input.test.ts"),
    "packages/core/src/profile.ts": ("contracts/fixtures.json", "contracts/repository-sources.json",
                                     "tests/profile-invariants.test.ts"),
    "packages/core/src/ci-event.ts": ("tests/ci-event-invariants.test.ts",),
    "packages/evidence/src/envelope.ts": ("tests/evidence-envelope-invariants.test.ts",),
    "packages/evidence/src/files.ts": ("packages/evidence/src/envelope.ts", "tests/evidence-files.test.ts"),
    "packages/core/src/jobs.ts": ("packages/identity/src/login-budget.ts", "tests/database-adapters.test.ts"),
    "evaluator/config.mjs": (
        "tests/fixtures/ai-bad/agent.json",
        "tests/fixtures/ai-bad/mcp.json",
        "tests/fixtures/ai-bad/skill.json",
        "tests/fixtures/ai-good/agent.json",
        "tests/fixtures/ai-good/mcp.json",
        "tests/fixtures/ai-good/skill.json",
        "tests/config.test.mjs",
    ),
    "evaluator/static.mjs": (
        "evaluator/config.mjs",
        "evaluator/Dockerfile",
        "evaluator/.dockerignore",
        "tests/fixtures/bad/Dockerfile",
        "tests/fixtures/bad/package-lock.json",
        "tests/fixtures/bad/package.json",
        "tests/fixtures/contradictory/Dockerfile",
        "tests/fixtures/contradictory/package-lock.json",
        "tests/fixtures/contradictory/package.json",
        "tests/fixtures/good/Dockerfile",
        "tests/fixtures/good/package-lock.json",
        "tests/fixtures/good/package.json",
        "tests/fixtures/incomplete/package.json",
        "tests/fixtures/unsupported/Dockerfile",
        "tests/fixtures/unsupported/package-lock.json",
        "tests/fixtures/unsupported/package.json",
        "tests/static.test.mjs",
    ),
    "apps/web/src/client.ts": ("tests/web-client.test.ts",),
    "packages/identity/src/credentials.ts": ("tests/credential-invariants.test.ts",),
    "apps/api/src/access.ts": ("apps/api/src/problem.ts", "tests/access-adapter.test.ts"),
    "apps/api/src/resources.ts": (
        "apps/api/src/problem.ts",
        "packages/core/src/index.ts",
        "packages/core/src/ci-event.ts",
        "packages/core/src/profile.ts",
        "packages/core/src/jobs.ts",
        "packages/core/src/guidance.ts",
        "contracts/fixtures.json",
        "contracts/repository-sources.json",
        "tests/resources-adapter.test.ts",
    ),
    "packages/identity/src/index.ts": (
        "packages/identity/src/credentials.ts",
        "packages/identity/src/login-budget.ts",
        "packages/identity/src/directory.ts",
        "tests/authenticator-adapter.test.ts",
    ),
    "sdk/javascript/index.mjs": ("tests/sdk-client-invariants.test.mjs",),
    "packages/evidence/src/index.ts": ("packages/evidence/src/envelope.ts",
                                      "packages/evidence/src/files.ts",
                                      "tests/evidence-store-invariants.test.ts"),
    "apps/worker/src/dispatch.ts": ("packages/core/src/profile.ts",
                                    "contracts/fixtures.json",
                                    "contracts/repository-sources.json",
                                    "tests/worker-dispatch-invariants.test.ts"),
    "apps/worker/src/finish.ts": ("apps/worker/src/dispatch.ts",
                                  "packages/core/src/profile.ts",
                                  "contracts/fixtures.json",
                                  "contracts/repository-sources.json",
                                  "tests/worker-finish-invariants.test.ts"),
    "packages/identity/src/directory.ts": ("packages/identity/src/credentials.ts",
                                             "packages/identity/src/login-budget.ts",
                                             "tests/directory-adapter-invariants.test.ts"),
    "apps/worker/src/runner-status.ts": ("tests/runner-status-invariants.test.ts",),
    "apps/worker/src/rotation.ts": ("tests/worker-rotation-invariants.test.ts",),
    "apps/api/src/main.ts": (
        "apps/api/src/access.ts",
        "apps/api/src/problem.ts",
        "apps/api/src/request.ts",
        "apps/api/src/resources.ts",
        "apps/api/src/source-admission.ts",
        "contracts/openapi.json",
        "packages/identity/src/credentials.ts",
        "tsconfig.base.json",
        "apps/api/tsconfig.json",
        "packages/core/tsconfig.json",
        "packages/identity/tsconfig.json",
        "packages/evidence/tsconfig.json",
        "tests/http-boundary.test.ts",
    ),
    "apps/worker/src/claim.ts": (
        "apps/worker/src/dispatch.ts",
        "tests/worker-command-probe.ts",
        "tests/worker-claim-invariants.test.ts",
    ),
    "apps/worker/src/health.ts": (
        "tests/worker-command-probe.ts",
        "tests/worker-health-invariants.test.ts",
    ),
    "apps/worker/src/main.ts": (
        "apps/worker/src/rotation.ts",
        "tests/worker-command-probe.ts",
        "tests/worker-resident-invariants.test.ts",
    ),
    "deploy/provision.mjs": (
        "tests/provision-invariants.test.mjs",
    ),
    "packages/core/src/index.ts": (
        "packages/core/src/ci-event.ts",
        "packages/core/src/guidance.ts",
        "packages/core/src/jobs.ts",
        "packages/core/src/profile.ts",
        "contracts/fixtures.json",
        "contracts/repository-sources.json",
        "tests/core-pool-invariants.test.ts",
    ),
    "sdk/javascript/quickstart.mjs": (
        "sdk/javascript/index.mjs",
        "tests/sdk-quickstart-invariants.test.mjs",
    ),
}


def check_general_mutations(folder):
    root = Path(__file__).resolve().parents[1]
    raw = (folder / "general-mutation-inventory.json").read_bytes()
    unit = json.loads((folder / "coverage-vitest-inventory.json").read_text())
    inventory = json.loads(raw)
    require(set(inventory) == {"scope", "qualifies", "sourceFiles", "total", "sites", "files"}
            and inventory["scope"] == "partial-js-ts-general-mutation-operator-inventory"
            and inventory["qualifies"] is False
            and set(inventory["files"]) == set(unit["files"])
            and type(inventory["sourceFiles"]) is int
            and inventory["sourceFiles"] == unit["sourceFiles"] == len(unit["files"]),
            "General mutation inventory mismatch")
    total = sites = 0
    for path, record in inventory["files"].items():
        source = root / path
        payload = source.read_bytes()
        base = payload.decode("utf-8").encode("utf-16-le")
        require(source.is_file() and not source.is_symlink()
                and set(record) == {"sha256", "mutants"}
                and record["sha256"] == unit["files"][path]["sha256"] == hashlib.sha256(payload).hexdigest()
                and isinstance(record["mutants"], list), "General mutant source mismatch")
        unique = set()
        locations = set()
        for mutant in record["mutants"]:
            require(set(mutant) == {"id", "mutatedSha256", "sites"}
                    and re.fullmatch(r"[a-f0-9]{64}", mutant["id"])
                    and mutant["id"] == mutant["mutatedSha256"] and mutant["id"] not in unique
                    and isinstance(mutant["sites"], list) and mutant["sites"], "Invalid unique mutant")
            unique.add(mutant["id"])
            for site in mutant["sites"]:
                require(set(site) == {"start", "end", "operator", "original", "replacement"}
                        and type(site["start"]) is int and type(site["end"]) is int
                        and 0 <= 2 * site["start"] < 2 * site["end"] <= len(base)
                        and isinstance(site["original"], str) and isinstance(site["replacement"], str),
                        "Invalid general mutation site")
                start, end = 2 * site["start"], 2 * site["end"]
                original, replacement, operator = site["original"], site["replacement"], site["operator"]
                location = (start, end, replacement)
                require(location not in locations and base[start:end].decode("utf-16-le") == original
                        and original != replacement, "General mutation location mismatch")
                locations.add(location)
                if operator == "operator":
                    require(GENERAL_OPERATORS.get(original) == replacement, "Unsupported general operator")
                elif operator == "update":
                    require((original, replacement) in (("++", "--"), ("--", "++")), "Invalid update mutant")
                elif operator == "negation":
                    require((original, replacement) == ("!", "!!"), "Invalid negation mutant")
                elif operator == "boolean":
                    require((original, replacement) in (("true", "false"), ("false", "true")),
                            "Invalid boolean mutant")
                else:
                    require(operator == "integer" and re.fullmatch(r"0|[1-9][0-9]*", original)
                            and re.fullmatch(r"-?(0|[1-9][0-9]*)", replacement)
                            and abs(int(original) - int(replacement)) == 1
                            and max(abs(int(original)), abs(int(replacement))) < 2**53,
                            "Invalid bounded integer mutant")
                changed = (base[:start] + replacement.encode("utf-16-le") + base[end:]).decode("utf-16-le").encode()
                require(hashlib.sha256(changed).hexdigest() == mutant["mutatedSha256"],
                        "Mutant bytes mismatch")
                sites += 1
            total += 1
    require(type(inventory["total"]) is int and inventory["total"] == total
            and type(inventory["sites"]) is int and inventory["sites"] == sites
            and 0 < total <= 20_000 and total <= sites <= 25_000, "General mutant totals mismatch")
    result = json.loads((folder / "general-mutation-results.json").read_text())
    require(set(result) == {"scope", "qualifies", "inventorySha256", "total", "selected", "attempted",
                            "completed", "detected", "unselected", "reports"}
            and result["scope"] == "partial-general-mutant-behavioral-run"
            and result["qualifies"] is False and result["inventorySha256"] == hashlib.sha256(raw).hexdigest()
            and set(result["reports"]) == set(GENERAL_TARGETS), "General mutation result scope mismatch")
    selected = attempted = completed = detected = 0
    for path, dependencies in GENERAL_TARGETS.items():
        report = result["reports"][path]
        require(set(report) == {"materials", "baseline", "outcomes"}
                and report["materials"] == {source: hashlib.sha256((root / source).read_bytes()).hexdigest()
                                            for source in (path, *dependencies)},
                "General mutation test material mismatch")
        baseline = report["baseline"]
        require(set(baseline) == {"exitCode", "tests"} and type(baseline["exitCode"]) is int
                and baseline["exitCode"] == 0 and isinstance(baseline["tests"], list)
                and all(isinstance(title, str) and 0 < len(title) <= 512 for title in baseline["tests"])
                and len(baseline["tests"]) == len(set(baseline["tests"])) > 0,
                "General mutation baseline refused")
        remaining = {mutant["id"] for mutant in inventory["files"][path]["mutants"]}
        maximum = 256 if path == "apps/api/src/resources.ts" else 160
        require(0 < len(remaining) <= maximum, "General mutation execution bound")
        for row in report["outcomes"]:
            require(set(row) == {"id", "result", "exitCode", "failedTests", "assertionFailedTests"}
                    and row["id"] in remaining, "Unexpected general mutant result")
            remaining.remove(row["id"])
            selected += 1
            status = row["result"]
            failed = row["failedTests"]
            assertions = row["assertionFailedTests"]
            require(isinstance(failed, list) and isinstance(assertions, list)
                    and len(failed) == len(set(failed)) and len(assertions) == len(set(assertions))
                    and set(assertions) <= set(failed) <= set(baseline["tests"]), "General mutation test mismatch")
            if status in ("syntax-invalid", "infrastructure-error"):
                require(row["exitCode"] is None and not failed and not assertions,
                        "Invalid failed-infrastructure mutation claim")
                attempted += int(status == "infrastructure-error")
            else:
                attempted += 1
                completed += 1
                require(type(row["exitCode"]) is int, "Invalid general mutant exit code")
                if status == "survived":
                    require(row["exitCode"] == 0 and not failed and not assertions, "Invalid survivor proof")
                elif status == "behavior-detected":
                    require(row["exitCode"] == 1 and bool(assertions), "Missing behavioral assertion")
                    detected += 1
                else:
                    require(status == "non-assertion-failure" and row["exitCode"] == 1
                            and bool(failed) and not assertions, "Invalid nondetection proof")
        require(not remaining, "Missing selected general mutant results")
    values = {"total": total, "selected": selected, "attempted": attempted, "completed": completed,
              "detected": detected, "unselected": total - selected}
    require(all(type(result[key]) is int and result[key] == count for key, count in values.items())
            and 0 <= detected <= completed <= attempted <= selected <= total,
            "General mutant aggregate mismatch")
    print("Partial general mutation measurement (not qualification):", json.dumps(values, sort_keys=True))


def check_source_pressure(folder):
    report = json.loads((folder / "source-pressure.json").read_text())
    expected = {"scope": "disposable-source-pressure", "qualifies": False,
                "loginAdmitted": 60, "spoofedDenied": 2, "activeSessionPreserved": True,
                "loginWindowsUnchanged": True, "otherPeerAdmitted": True}
    require(report == expected and report["qualifies"] is False
            and all(type(report[key]) is int for key in ("loginAdmitted", "spoofedDenied"))
            and all(type(report[key]) is bool for key in
                    ("activeSessionPreserved", "loginWindowsUnchanged", "otherPeerAdmitted")),
            "Incomplete source pressure proof")


def check_review_queue_race(folder):
    report = json.loads((folder / "review-queue-race.json").read_text())
    expected = {"scope": "disposable-review-queue-session-fence", "qualifies": False,
                "before": 2, "after": 0, "sibling": 2, "revokedAuthenticationDenied": True,
                "stalePrincipalDenied": True}
    require(report == expected and report["qualifies"] is False
            and all(type(report[key]) is int for key in ("before", "after", "sibling"))
            and all(type(report[key]) is bool for key in
                    ("revokedAuthenticationDenied", "stalePrincipalDenied")),
            "Incomplete review queue session fence proof")


def check_worker_completion_fence(folder):
    for mode, proof in (("active", "exclusiveUntilCommit"), ("revoked", "committedRevocationDenied")):
        report = json.loads((folder / f"worker-completion-{mode}.json").read_text())
        expected = {"scope": "disposable-worker-completion-fence", "qualifies": False,
                    "mode": mode, proof: True, "released": True}
        require(report == expected and report["qualifies"] is False
                and report[proof] is True and report["released"] is True,
                "Incomplete worker completion fence proof")


def check_identity_race(folder):
    report = json.loads((folder / "identity-race.json").read_text())
    expected = {
        "scope": "disposable-authentication-race", "qualifies": False, "intercepted": 1,
        "afterRace": {"sessions": 1, "active": 0, "failures": 1, "admissions": 2},
        "whileDisabled": {"sessions": 1, "active": 0, "failures": 2, "admissions": 3},
        "afterReenable": {"sessions": 2, "active": 1, "failures": 2, "admissions": 4},
        "afterRevoke": {"sessions": 2, "active": 0, "failures": 2, "admissions": 4},
        "initialSessionRevoked": True, "oldSessionNotRestored": True,
        "noGrantDenied": True, "freshSessionRevoked": True,
    }
    require(report == expected and type(report["intercepted"]) is int
            and report["qualifies"] is False
            and all(type(report[key]) is bool for key in
                    ("initialSessionRevoked", "oldSessionNotRestored", "noGrantDenied", "freshSessionRevoked"))
            and all(type(count) is int for phase in ("afterRace", "whileDisabled", "afterReenable", "afterRevoke")
                    for count in report[phase].values()), "Incomplete authentication race proof")


def required_outputs(catalog):
    names = ["restore-system.json", "restore-access.json", "throughput.json", "metrics.json", "ai-advice.json", "ai-drift.json", "mcp.json", "reassessment.json", "persistent-schedule.json", "dispatcher.txt", "review-manifest.json", "git-source.txt", "git-pack.txt", "git-https.txt", "ci-proof.txt", "ci-event.json", "queue-admission.json", "host.txt", "runtime.txt", "launcher.txt", "isolation.ndjson", "evidence-tests.json",
             "system.txt", "directory.txt", "access.txt", "sdk.txt", "inspection-trace.json"]
    names.extend(("coverage-runtime-overlay.json", "coverage-runtime-overlay-istanbul.json",
                  "coverage-runtime-lines.json", "coverage-runtime-canonical.json", "coverage-vitest-raw.json", "coverage-vitest-inventory.json"))
    names.append("evaluator-coverage.json")
    names.append("provision-coverage.json")
    names.append("project-guard.json")
    names.append("identity-race.json")
    names.append("review-queue-race.json")
    names.extend(("worker-completion-active.json", "worker-completion-revoked.json"))
    names.append("source-pressure.json")
    names.append("decision-inventory.json")
    names.append("decision-trace.json")
    names.extend(("decision-browser-build.json", "decision-browser-build.tar",
                  "decision-browser-access.json", "decision-browser-system.json"))
    names.extend(("decision-service-manifest.json", "decision-service-override.json",
                  "decision-service-code.json", "decision-service-trace.json"))
    names.extend(("general-mutation-inventory.json", "general-mutation-results.json"))
    names.extend(("editor-retry.json", "browser-session.json", "asset-retry.json", "rotation-retry.json",
                  "governance-retry.json", "approval-retry.json"))
    names.append("evidence-db-coverage.json")
    names.append("guidance-coverage.json")
    names.extend(f"oneoff-coverage-{label}.json" for label in ONEOFF_SCENARIOS)
    names.extend(f"directory-coverage-{phase}.json" for phase in DIRECTORY_PHASES)
    names.extend(("sdk-native-coverage.json", "python-coverage-raw.json", "python-coverage-inventory.json"))
    names.extend(("python-coverage-combined.json", "critical-mutations-evidence-files.json",
                  "critical-mutations-ci-event.json", "critical-mutations-evidence-envelope.json",
                  "critical-mutations-request.json", "critical-mutations-guidance.json",
                  "critical-mutations-profile.json", "critical-mutations-credential.json",
                  "critical-mutations-credential-input.json", "critical-mutations-recover-host.json",
                  "critical-mutations-provision.json", "critical-mutations-project-guard.json",
                  "critical-mutations-source-admission.json", "critical-mutations-web-client.json", "critical-mutations-config-parser.json",
                  "critical-mutations-access-adapter.json", "critical-mutations-resources-adapter.json",
                  "critical-mutations-authenticator-adapter.json", "critical-mutations-sdk-client.json",
                  "critical-mutations-evidence-store.json", "critical-mutations-worker-dispatch.json",
                  "critical-mutations-worker-finish.json", "critical-mutations-directory-adapter.json",
                  "critical-mutations-runner-status.json", "critical-mutations-worker-rotation.json",
                  "critical-mutations-http-boundary.json",
                  "critical-mutations-worker-claim.json",
                  "critical-mutations-worker-heartbeat.json",
                  "critical-mutations-worker-health.json",
                  "critical-mutations-worker-resident.json", "critical-mutations-core-pool.json",
                  "critical-mutations-sdk-quickstart.json"))
    names.extend(f"python-host-coverage-{suite}-raw.json" for suite in ("system", "access"))
    names.extend(f"shell-coverage-{suite}.json" for suite in ("system", "access"))
    names.extend(f"sdk-ci-coverage-{label}.json" for label in SDK_CI)
    names.extend(f"sdk-quickstart-coverage-{label}.json" for label in SDK_QUICK)
    names.extend(f"browser-coverage-{suite}.json" for suite in ("system", "access"))
    names.extend(f"runtime-coverage-{suite}-{phase}.json" for suite in ("system", "access")
                 for phase in ("before-rotation", "before-restore", "final"))
    names.extend(f"{name}.json" for name in catalog)
    names.extend(f"{name}.png" for name in SCREENS)
    return names


def main(folder):
    catalog = json.loads(Path("contracts/fixtures.json").read_text())
    compare_reports(folder, catalog)
    check_browser(folder)
    check_browser_coverage(folder)
    check_ci_event(folder, catalog)
    check_queue_admission(json.loads((folder / "queue-admission.json").read_text()))
    check_runtime_coverage(folder)
    check_directory_coverage(folder)
    check_shell_coverage(folder)
    check_critical_config_parser_mutations(folder)
    check_critical_access_adapter_mutations(folder)
    check_critical_resources_adapter_mutations(folder)
    check_critical_authenticator_adapter_mutations(folder)
    check_critical_sdk_client_mutations(folder)
    check_critical_evidence_store_mutations(folder)
    check_critical_worker_dispatch_mutations(folder)
    check_critical_worker_finish_mutations(folder)
    check_critical_directory_adapter_mutations(folder)
    check_critical_runner_status_mutations(folder)
    check_critical_worker_rotation_mutations(folder)
    check_critical_http_boundary_mutations(folder)
    check_critical_worker_claim_mutations(folder)
    check_critical_worker_heartbeat_mutations(folder)
    check_critical_worker_health_mutations(folder)
    check_critical_worker_resident_mutations(folder)
    check_critical_core_pool_mutations(folder)
    check_critical_sdk_quickstart_mutations(folder)
    check_critical_web_client_mutations(folder)
    check_critical_file_mutations(folder)
    check_critical_ci_mutations(folder)
    check_critical_envelope_mutations(folder)
    check_critical_request_mutations(folder)
    check_critical_guidance_mutations(folder)
    check_critical_profile_mutations(folder)
    check_critical_credential_mutations(folder)
    check_critical_credential_input_mutations(folder)
    check_critical_recover_host_mutations(folder)
    check_critical_provision_mutations(folder)
    check_critical_project_guard_mutations(folder)
    check_critical_source_admission_mutations(folder)
    check_sdk_coverage(folder)
    check_sdk_ci_coverage(folder)
    check_sdk_quick_coverage(folder)
    check_evaluator_coverage(folder, catalog)
    check_evidence_db_coverage(folder)
    check_guidance_coverage(folder)
    check_oneoff_coverage(folder)
    check_provision_coverage(folder)
    check_project_guard(folder)
    check_identity_race(folder)
    check_review_queue_race(folder)
    check_worker_completion_fence(folder)
    check_source_pressure(folder)
    check_decision_inventory(folder)
    check_decision_trace(folder)
    check_browser_decision_trace(folder)
    check_service_decision_trace(folder)
    check_general_mutations(folder)
    check_python_coverage(folder)
    check_runtime_overlay(folder)
    check_runtime_lines(folder)
    check_runtime_canonical(folder)
    # Public, bounded numeric diagnostics only; the artifacts retain the full evidence.
    overlay = json.loads((folder / "coverage-runtime-overlay.json").read_text())
    lines = json.loads((folder / "coverage-runtime-lines.json").read_text())
    shell_reports = {suite: json.loads((folder / f"shell-coverage-{suite}.json").read_text())
                     for suite in ("system", "access")}
    shell_observed = {path: set() for path in shell_reports["system"]["files"]}
    for report in shell_reports.values():
        for path, data in report["files"].items():
            shell_observed[path].update(data["executedLines"])
    print("Shell raw executed-line evidence (not a coverage percentage):", json.dumps({
        "filesObserved": sum(bool(lines) for lines in shell_observed.values()),
        "filesInventoried": len(shell_observed),
        "distinctExecutedLines": sum(len(lines) for lines in shell_observed.values())
    }, sort_keys=True))
    canonical = json.loads((folder / "coverage-runtime-canonical.json").read_text())
    python = json.loads((folder / "python-coverage-combined.json").read_text())
    print("Coverage measurement (not qualification):", json.dumps({
        "exactLocations": overlay["summary"], "sourceLineUnion": lines["summary"],
        "runtimeCanonicalOnly": canonical["summary"],
        "pythonUnit": json.loads((folder / "python-coverage-inventory.json").read_text())["metrics"],
        "pythonHostUnion": python["metrics"]
    }, sort_keys=True))
    raw_python = [json.loads((folder / name).read_text()) for name in
                  ("python-coverage-raw.json", "python-host-coverage-system-raw.json",
                   "python-host-coverage-access-raw.json")]
    print("Coverage priorities (not qualification):",
          json.dumps(coverage_priorities(lines, canonical, python, raw_python), sort_keys=True))
    digests = {}
    for name in required_outputs(catalog):
        file = folder / name
        require(file.is_file() and file.stat().st_size > 0, f"Missing result {name}")
        with file.open("rb") as stream:
            digests[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    source = json.loads((folder / "review-manifest.json").read_text())
    require(source["commit"] == revision and source["inventoryComplete"] is True
            and source["trackedEntries"] == len(source["entries"]), "Incomplete exact-source inventory")
    versions = {
        "node": ["node", "--version"], "npm": ["npm", "--version"],
        "python": [sys.executable, "--version"], "docker": ["docker", "version", "--format", "{{.Server.Version}}"],
        "compose": ["docker", "compose", "version", "--short"],
    }
    tools = {name: subprocess.check_output(command, text=True).strip() for name, command in versions.items()}
    (folder / "verification.json").write_text(json.dumps({
        "revision": revision, "scope": "synthetic fixtures", "tools": tools, "sha256": digests,
    }, indent=2) + "\n")
    print(f"PASS {len(catalog)} independent report comparisons and {len(SCREENS)} browser captures")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
