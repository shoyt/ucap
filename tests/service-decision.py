"""Exercise a separate source-bound probe against the real disposable control plane.

No new mount, privilege, network, listening port, image, or real target.
Only synthetic behavior labels and executed source edge identities are retained.
"""
import copy
import hashlib
import http.client
import json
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
from ucap import api, distinct_object, invalid_constant

TRACE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json")
IMAGE = re.compile(r"sha256:[0-9a-f]{64}")
FIXTURES = {
    "good": "pass", "bad": "blocked", "incomplete": "blocked", "unsupported": "blocked",
    "contradictory": "blocked", "ai-good": "pass", "ai-bad": "blocked", "ucap": "pass",
    "git-good": "pass", "git-bad": "blocked",
}


class ProbeRefused(ValueError):
    """Only fixed, non-secret diagnostic assertion messages."""


def require(ok, message):
    if not ok:
        raise ProbeRefused(message)


def run(*args, data=None, timeout=90):
    # Only known commands and bounded synthetic inputs. Never emit underlying
    # subprocess errors, credentials, raw responses or Docker environment.
    result = subprocess.run(args, cwd=ROOT, input=data or "", text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout, check=True)
    require(len(result.stdout.encode()) <= 8 * 1024 * 1024, "Diagnostic command output bound")
    return result.stdout.strip()


def compose(*args, **kwargs):
    return run("docker", "compose", *args, **kwargs)


def expect_error(status, action, code=None):
    try:
        action()
    except SystemExit as exc:
        value = str(exc.code)
        require(value.startswith(f"HTTP {status} ")
                and (code is None or value.startswith(f"HTTP {status} {code} (")),
                "Unexpected diagnostic rejection")
        return
    raise ValueError("Forbidden diagnostic operation succeeded")


def exercise(token, evaluator):
    actual = {}
    pins = json.loads((ROOT / "contracts/fixtures.json").read_text())
    require(set(pins) == set(FIXTURES), "Synthetic probe fixture vocabulary changed")
    expect_error(401, lambda: api("GET", "session"))
    expect_error(400, lambda: api("POST", "assets", token, {
        "name": "unapproved", "fixture": "good", "authorizeReadOnly": False
    }, uuid.uuid4()))
    asset_ids = {}
    completed = {}
    for fixture, gate in FIXTURES.items():
        key = uuid.uuid4()
        requested = {"name": fixture, "fixture": fixture, "authorizeReadOnly": True}
        asset = api("POST", "assets", token, requested, key)["id"]
        require(api("POST", "assets", token, requested, key)["id"] == asset,
                "Asset request replay changed identity")
        asset_ids[fixture] = asset
        request_key = uuid.uuid4()
        path = f"assets/{asset}/assessments"
        job = api("POST", path, token, key=request_key)["id"]
        require(api("POST", path, token, key=request_key)["id"] == job,
                "Assessment request replay changed identity")
        queued = api("GET", f"assessments/{job}", token)
        require(queued["status"] == "queued" and queued["version"] == 1 and queued["report"] is None,
                "Queued assessment state incorrect")
        require(run("bash", "scripts/assess.sh", timeout=160) == "Assessment submitted",
                "Diagnostic isolated assessment incomplete")
        report = api("GET", f"assessments/{job}", token)
        require(report["status"] == "completed" and report["report"]["gate"] == gate,
                "Diagnostic gate differs from the synthetic expectation")
        summary = report["report"]
        evidence = api("GET", "evidence/" + summary["evidenceId"], token)
        require(summary["manifest"] == evidence["manifest"]
                and summary["manifest"]["fixture"] == fixture
                and summary["manifest"]["snapshotDigest"] == pins[fixture]
                and summary["manifest"]["imageId"] == evaluator
                and len(evidence["result"]["observations"]) == (3 if fixture.startswith("ai-") else 2),
                "Diagnostic evidence binding incorrect")
        actual[fixture] = gate
        completed[fixture] = report
    asset = asset_ids["good"]
    canceled = api("POST", f"assets/{asset}/assessments", token, key=uuid.uuid4())["id"]
    cancel_path = f"assessments/{canceled}/cancel"
    expect_error(409, lambda: api("POST", cancel_path, token, {"version": 9}),
                 "VERSION_OR_STATE_CONFLICT")
    require(api("POST", cancel_path, token, {"version": 1}) == {"status": "ok"}
            and api("GET", f"assessments/{canceled}", token)["status"] == "canceled",
            "Diagnostic cancellation not committed")
    return actual, asset_ids, completed

def exercise_access(admin, assets, completed):
    """Real scoped API and worker decisions, using fresh synthetic identities."""
    def change(path, body, actor=admin, key=None, method="POST"):
        return api(method, path, actor, body, key or uuid.uuid4())

    def deny(status, path, body, actor=admin, key=None, method="POST", code=None):
        expect_error(status, lambda: change(path, body, actor, key, method), code)

    good = completed["good"]
    bad = completed["bad"]
    good_approval = f"assessments/{good['assessmentId']}/approval"
    bad_approval = f"assessments/{bad['assessmentId']}/approval"
    work = f"assessments/{bad['assessmentId']}/findings/LOCAL-02/governance"
    critical = f"assessments/{bad['assessmentId']}/findings/LOCAL-01/governance"
    expect_error(404, lambda: api("GET", f"assessments/{uuid.uuid4()}", admin), "NOT_FOUND")
    expect_error(404, lambda: api("GET", f"evidence/{uuid.uuid4()}", admin), "NOT_FOUND")
    require(api("GET", f"assets/{assets['good']}", admin)["assetId"] == assets["good"],
            "Diagnostic direct asset lookup mismatch")
    require(len(api("GET", "assets", admin)["assets"]) == len(FIXTURES),
            "Diagnostic registry scope mismatch")
    expect_error(400, lambda: api("POST", f"assets/{assets['good']}/assessments", admin),
                 "BAD_PARAMETER")
    denied_role = {"name": "Forbidden privilege", "permissions": ["access.manage"]}
    deny(403, "admin/roles", denied_role, code="FORBIDDEN")
    role_data = {"name": "Diagnostic reviewers", "permissions": [
        "assessment.read", "evidence.read", "assessment.approve", "risk.accept",
        "remediation.manage", "remediation.review"]}
    key = uuid.uuid4()
    role = change("admin/roles", role_data, key=key)
    require(role["version"] == 1 and not role["replayed"], "Diagnostic role creation mismatch")
    replay = change("admin/roles", role_data, key=key)
    require(replay["id"] == role["id"] and replay["replayed"] is True,
            "Diagnostic role replay mismatch")
    deny(409, "admin/roles", {**role_data, "name": "Conflicting role"}, key=key,
         code="IDEMPOTENCY_CONFLICT")
    deny(409, "admin/roles", role_data, code="DUPLICATE")
    deny(409, f"admin/roles/{role['id']}", {**role_data, "version": 2},
         method="PUT", code="VERSION_CONFLICT")

    def create_user(name, scope):
        credentials = {"username": name, "password": secrets.token_hex(24)}
        body = {**credentials, "grants": [{"roleId": role["id"], "assetId": assets[f]}
                                        for f in scope]}
        request_key = uuid.uuid4()
        account = change("admin/users", body, key=request_key)
        replay = change("admin/users", body, key=request_key)
        require(replay["id"] == account["id"] and replay["replayed"] is True,
                "Diagnostic user replay mismatch")
        deny(409, "admin/users", {**body, "password": secrets.token_hex(24)}, key=request_key,
             code="IDEMPOTENCY_CONFLICT")
        session = api("POST", "session", body=credentials)["token"]
        require(api("GET", "session", session)["userId"] == account["id"],
                "Diagnostic user session identity mismatch")
        return account, session, body["grants"]

    print("Diagnostic service probe: scoped identity and review discovery", flush=True)
    owner, owner_token, owner_grants = create_user("decision-owner", ["bad"])
    reviewer, review_token, _ = create_user("decision-reviewer", ["good", "bad"])
    try:
        expect_error(403, lambda: api("GET", "admin/access", review_token), "FORBIDDEN")
        expect_error(403, lambda: api("GET", f"assets/{assets['good']}", review_token), "FORBIDDEN")
        expect_error(403, lambda: api("GET", f"assessments/{completed['ai-good']['assessmentId']}",
                                     review_token), "FORBIDDEN")
        expect_error(403, lambda: api("GET", f"evidence/{completed['ai-good']['report']['evidenceId']}",
                                     review_token), "FORBIDDEN")
        require(api("GET", "assets", review_token) == {"assets": [], "truncated": False},
                "Diagnostic registry exposed an ungranted asset")
        # The list endpoint intentionally returns an array, unlike the CLI's
        # object-only api() transport. Bound and validate this response separately.
        rows = review_queue(review_token)
        require({row["assessmentId"] for row in rows} == {good["assessmentId"], bad["assessmentId"]}
                and all(row["assetName"] == "Restricted asset" and row["canApprove"] is True
                        and row["canGovern"] is True and row["requestedByMe"] is False
                        and row["approved"] is False for row in rows),
                "Diagnostic review discovery exceeded scope")

        print("Diagnostic service probe: independent approval", flush=True)
        decision = {"version": good["version"], "ticket": "QA-101"}
        expect_error(404, lambda: api("GET", good_approval, review_token), "NOT_FOUND")
        deny(403, good_approval, decision, admin)
        deny(409, good_approval, {**decision, "version": 1}, review_token,
             code="VERSION_OR_STATE_CONFLICT")
        deny(409, bad_approval, {"version": bad["version"], "ticket": "QA-102"}, review_token,
             code="GATE_BLOCKED")
        key = uuid.uuid4()
        approval = change(good_approval, decision, review_token, key)
        require(approval["reviewerId"] == reviewer["id"]
                and approval["evidenceId"] == good["report"]["evidenceId"]
                and approval["ticket"] == decision["ticket"]
                and change(good_approval, decision, review_token, key) == approval
                and api("GET", good_approval, review_token) == approval,
                "Diagnostic independent approval or replay mismatch")
        deny(409, good_approval, {**decision, "ticket": "QA-103"}, review_token, key,
             code="IDEMPOTENCY_CONFLICT")
        deny(409, good_approval, decision, review_token, code="ALREADY_APPROVED")
        require(any(row["assessmentId"] == good["assessmentId"] and row["approved"] is True
                    for row in review_queue(review_token)), "Diagnostic review approval not visible")

        print("Diagnostic service probe: independent governance", flush=True)
        opened = {"action": "open", "version": 0, "ticket": "FIX-101",
                  "justification": "Synthetic dependency pin remediation.", "days": 7}
        accepted = {"action": "accept", "version": 0, "ticket": "RISK-101",
                    "justification": "Restricted synthetic evaluation only.", "days": 2}
        deny(403, critical, accepted, review_token, code="FORBIDDEN")
        deny(409, f"assessments/{good['assessmentId']}/findings/LOCAL-02/governance",
             accepted, review_token, code="FINDING_NOT_CURRENT")
        key = uuid.uuid4()
        first = change(work, opened, owner_token, key)
        require(first["version"] == 1 and change(work, opened, owner_token, key)["replayed"] is True,
                "Diagnostic remediation replay mismatch")
        deny(409, work, opened, owner_token, code="VERSION_OR_STATE_CONFLICT")
        submitted = {"action": "submit", "version": 1, "ticket": "FIX-101",
                     "justification": "Synthetic change ready for review."}
        require(change(work, submitted, owner_token)["version"] == 2,
                "Diagnostic remediation submission mismatch")
        closed = {"action": "close", "version": 2, "ticket": "FIX-101",
                  "justification": "Independent synthetic change review."}
        deny(403, work, closed, owner_token, code="FORBIDDEN")
        require(change(work, {**accepted, "version": 2}, review_token)["version"] == 3
                and change(work, {**closed, "version": 3}, review_token)["version"] == 4,
                "Diagnostic independent governance mismatch")
        history = api("GET", work, review_token)
        require(history["riskStatus"] == "active" and history["remediationStatus"] == "closed"
                and [event["action"] for event in history["events"]] == ["open", "submit", "accept", "close"]
                and api("GET", f"assessments/{bad['assessmentId']}", review_token)["report"]["gate"] == "blocked",
                "Diagnostic governance changed the measured gate")

        # An actual scoped team authorizes a pending job. Revocation while the
        # real worker owns the lease must prevent both heartbeat and completion.
        print("Diagnostic service probe: actual team lease revocation", flush=True)
        scope_role = change("admin/roles", {"name": "Diagnostic scope", "permissions": [
            "asset.read", "assessment.start", "assessment.read", "evidence.read"]})
        scope_asset = assets["git-good"]
        grant = {"roleId": scope_role["id"], "assetId": scope_asset}
        team_body = {"name": "Diagnostic team", "memberIds": [owner["id"]], "grants": [grant]}
        key = uuid.uuid4()
        team = change("admin/teams", team_body, key=key)
        require(change("admin/teams", team_body, key=key)["replayed"] is True,
                "Diagnostic team replay mismatch")
        require(api("GET", f"assets/{scope_asset}", owner_token)["assetId"] == scope_asset,
                "Diagnostic team scope missing")
        started = api("POST", f"assets/{scope_asset}/assessments", owner_token, key=uuid.uuid4())["id"]
        claimed = json.loads(compose("exec", "-T", "worker", "node", "apps/worker/dist/claim.js"))
        require(set(claimed) == {"jobId", "fence", "fixture", "snapshotDigest"}
                and claimed["jobId"] == started, "Diagnostic worker claimed a different job")
        # Match the actual launcher: only the job identity crosses into heartbeat
        # and finish input; claim metadata is not an authorized result field.
        attempt = {key: claimed[key] for key in ("jobId", "fence")}
        def heartbeat(message=attempt):
            return json.loads(compose("exec", "-T", "worker", "node", "apps/worker/dist/heartbeat.js",
                                      data=json.dumps(message)))
        require(heartbeat(claimed) == {"active": False}, "Diagnostic worker accepted claim metadata")
        require(heartbeat() == {"active": True}, "Diagnostic claim heartbeat missing")
        update = {**team_body, "memberIds": [], "version": team["version"]}
        require(change(f"admin/teams/{team['id']}", update, method="PUT")["version"] == 2,
                "Diagnostic team removal mismatch")
        deny(409, f"admin/teams/{team['id']}", update, method="PUT", code="VERSION_CONFLICT")
        require(heartbeat() == {"active": False}, "Revoked diagnostic scope retained a lease")
        refusal = subprocess.run(
            ["docker", "compose", "exec", "-T", "worker", "node", "apps/worker/dist/finish.js"],
            cwd=ROOT, input=json.dumps({**attempt, "error": "SANDBOX_FAILED"}), text=True,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90, check=False)
        require(refusal.returncode == 1, "Revoked diagnostic worker finish did not fail closed")
        failed = api("GET", f"assessments/{started}", admin)
        require(failed["status"] == "failed" and failed["errorCode"] == "SCOPE_REVOKED"
                and failed["report"] is None, "Revoked diagnostic attempt left an invalid report")
        expect_error(403, lambda: api("GET", f"assets/{scope_asset}", owner_token), "FORBIDDEN")
        deny(403, f"assets/{scope_asset}/assessments", None, owner_token, code="FORBIDDEN")

        print("Diagnostic service probe: scoped credential rotation", flush=True)
        service = change("admin/service-accounts", {"username": "decision-service", "grants": [grant]})
        service_path = f"admin/service-accounts/{service['id']}"
        key = uuid.uuid4()
        credential = change(service_path + "/credentials", {"days": 1, "version": 1}, key=key)
        first_token = credential["token"]
        repeated = change(service_path + "/credentials", {"days": 1, "version": 1}, key=key)
        require(repeated["replayed"] is True and "token" not in repeated,
                "Diagnostic service credential was re-disclosed")
        require(api("GET", f"assets/{scope_asset}", first_token)["assetId"] == scope_asset,
                "Diagnostic service scope missing")
        expect_error(403, lambda: api("GET", "admin/access", first_token), "FORBIDDEN")
        expect_error(403, lambda: api("GET", f"assets/{assets['good']}", first_token), "FORBIDDEN")
        rotated = change(service_path + "/credentials", {"days": 1, "version": credential["version"]})
        expect_error(401, lambda: api("GET", "session", first_token), "UNAUTHORIZED")
        require(api("GET", "session", rotated["token"])["userId"] == service["id"],
                "Diagnostic rotated credential identity mismatch")
        change(service_path + "/revocations", {"version": rotated["version"]})
        expect_error(401, lambda: api("GET", "session", rotated["token"]), "UNAUTHORIZED")

        # Disable through the ordinary API, then prove the old session fails
        # immediately, including after the account is re-enabled.
        owner_path = f"admin/users/{owner['id']}"
        disabled = change(owner_path, {"disabled": True, "grants": owner_grants,
                                       "version": owner["version"]}, method="PUT")
        expect_error(401, lambda: api("GET", "session", owner_token), "UNAUTHORIZED")
        change(owner_path, {"disabled": False, "grants": owner_grants,
                            "version": disabled["version"]}, method="PUT")
        expect_error(401, lambda: api("GET", "session", owner_token), "UNAUTHORIZED")
        owner_token = None
    finally:
        for session in (owner_token, review_token):
            if session:
                api("DELETE", "session", session)
    require(api("GET", "admin/access", admin)["actorId"] == api("GET", "session", admin)["userId"],
            "Diagnostic administrative snapshot identity mismatch")
    return {"scopedDiscovery": True, "independentApproval": True, "governanceGatePreserved": True,
            "teamLeaseRevoked": True, "credentialReplayAndRotation": True,
            "accountRevocation": True}


def review_queue(token):
    connection = http.client.HTTPConnection("127.0.0.1", int(os.environ["UCAP_PORT"]), timeout=15)
    try:
        connection.request("GET", "/v1/reviews", headers={"Authorization": "Bearer " + token})
        response = connection.getresponse()
        raw = response.read(131073)
        require(response.status == 200 and len(raw) <= 131072, "Diagnostic review discovery refused")
        rows = json.loads(raw, object_pairs_hook=distinct_object, parse_constant=invalid_constant)
        require(isinstance(rows, list) and len(rows) <= 50
                and all(isinstance(row, dict) for row in rows), "Invalid diagnostic review discovery")
        return rows
    finally:
        connection.close()


def drain(role):
    # The file names are generated inside the trusted diagnostic preload.
    # Read only the fixed private trace directory and exact UUID-named files.
    compose("kill", "-s", "SIGUSR2", role)
    seen = {}
    for _ in range(20):
        time.sleep(.5)
        names = compose("exec", "-T", role, "sh", "-ec",
                        'for p in /tmp/ucap-decision/*.json; do [ ! -f "$p" ] || basename "$p"; done').splitlines()
        require(len(names) <= 256 and len(names) == len(set(names))
                and all(TRACE.fullmatch(name) for name in names), "Unexpected diagnostic trace names")
        for name in sorted(set(names) - set(seen)):
            path = "/tmp/ucap-decision/" + name
            size = int(compose("exec", "-T", role, "wc", "-c", path).split()[0])
            require(0 < size <= 262144, "Diagnostic trace exceeds its bound")
            raw = compose("exec", "-T", role, "cat", path)
            require(len(raw.encode()) == size, "Diagnostic trace truncated")
            row = json.loads(raw)
            require(row.get("id") + ".json" == name and row.get("role") == role,
                    "Diagnostic trace identity mismatch")
            seen[name] = row
        if any(row.get("kind") == "snapshot" for row in seen.values()):
            break
    require(sum(row.get("kind") == "snapshot" for row in seen.values()) == 1, "Missing service snapshot")
    require(0 < len(seen) <= 256 and sum(len(json.dumps(row)) for row in seen.values()) <= 6 * 1024 * 1024,
            "Diagnostic trace aggregate bound")
    return list(seen.values())


def main(folder):
    require(os.getuid() != 0 and run("docker", "context", "show") == "rootless"
            and "name=rootless" in run("docker", "info", "--format", "{{json .SecurityOptions}}"),
            "Rootless diagnostic Docker required")
    project = f"ucap-decision-{uuid.uuid4()}"
    base = str(ROOT / "compose.yaml")
    override = folder / "decision-service-override.json"
    os.environ.update(COMPOSE_PROJECT_NAME=project, UCAP_PORT="0", COMPOSE_FILE=base + ":" + str(override))
    require(not compose("ps", "-aq") and not run("docker", "volume", "ls", "-q",
            "--filter", f"name=^{project}_"), "Expected a fresh diagnostic project")
    # Compare the complete resolved topology, not a subset of security settings.
    normal = json.loads(run("docker", "compose", "-f", base, "config", "--format", "json"))
    expected = copy.deepcopy(normal)
    change = json.loads(override.read_text())
    require(set(change) == {"services"} and set(change["services"]) == {"api", "worker"}
            and change["services"]["api"] == change["services"]["worker"],
            "Unexpected diagnostic override")
    for role in ("api", "worker"):
        directive = change["services"][role]
        env = directive["environment"]
        count = int(env["UCAP_DECISION_PARTS"])
        require(set(directive) == {"environment"} and 1 <= count <= 16
                and set(env) == {"NODE_OPTIONS", "UCAP_DECISION_PARTS",
                                 *(f"UCAP_DECISION_{i}" for i in range(count))}
                and not set(env) & set(normal["services"][role]["environment"]),
                "Unexpected diagnostic environment change")
        expected["services"][role]["environment"].update(directive["environment"])
    require(json.loads(compose("config", "--format", "json")) == expected,
            "Diagnostic project changed ordinary isolation or configuration")
    images = {name: run("docker", "image", "inspect", "--format", "{{.Id}}", tag)
              for name, tag in (("application", "ucap-local:1a"), ("evaluator", "ucap-evaluator:1a"))}
    require(all(IMAGE.fullmatch(value) for value in images.values()), "Unexpected diagnostic image identity")
    try:
        print("Diagnostic service probe: prepare disposable project", flush=True)
        run(sys.executable, "-I", "-B", "scripts/prepare-project.py", "--prepare", timeout=150)
        compose("up", "-d", "--wait", "db")
        compose("exec", "-T", "db", "bash", "/migrations/migrate.sh")
        print("Diagnostic service probe: start source-bound services", flush=True)
        compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "90", "worker", "api")
        address = compose("port", "api", "3000")
        require(re.fullmatch(r"127\.0\.0\.1:[1-9][0-9]{0,4}", address), "Unexpected diagnostic API address")
        os.environ["UCAP_PORT"] = address.split(":")[1]
        credentials = {"username": "decision-operator", "password": secrets.token_hex(24)}
        compose("run", "--rm", "--no-deps", "-T", "bootstrap", data=json.dumps(credentials))
        token = api("POST", "session", body={**credentials, "provider": "local"})["token"]
        print("Diagnostic service probe: exercise synthetic API and evaluator", flush=True)
        try:
            actual, assets, completed = exercise(token, images["evaluator"])
            print("Diagnostic service probe: exercise scoped access, governance, credentials and lease revocation", flush=True)
            checks = exercise_access(token, assets, completed)
            # Pace additional real requests through the ordinary source window.
            # No bypass, alternate source or rate-limit configuration is used.
            print("Diagnostic service probe: wait for ordinary source admission window", flush=True)
            time.sleep(61)
            print("Diagnostic service probe: signed CI event and commit lineage", flush=True)
            ci_checks = json.loads(run("node", "tests/service-decision-ci.mjs",
                                       f"http://{address}/v1", assets["git-good"], assets["git-bad"],
                                       data=token, timeout=210))
            require(ci_checks == {"signedCiLineage": True, "signedCiReplay": True,
                                  "signedCiRevocation": True}
                    and all(value is True for value in ci_checks.values()),
                    "Signed diagnostic CI result refused")
            checks.update(ci_checks)
        finally:
            require(api("DELETE", "session", token) == {"status": "ok"}, "Diagnostic session revocation refused")
        expect_error(401, lambda: api("GET", "session", token))
        print("Diagnostic service probe: collect bounded source edge snapshots", flush=True)
        services = {role: drain(role) for role in ("api", "worker")}
        result = {
            "scope": "separate-disposable-instrumented-service-execution", "qualifies": False,
            "manifestSha256": hashlib.sha256((folder / "decision-service-manifest.json").read_bytes()).hexdigest(),
            "overrideSha256": hashlib.sha256(override.read_bytes()).hexdigest(),
            "images": images, "onlyProbeEnvironmentChanged": True,
            "fixtureGates": actual, "replay": True, "versionCancellation": True, "revoked": True,
            "operationChecks": checks, "services": services,
            "ciProbeSha256": hashlib.sha256((ROOT / "tests/service-decision-ci.mjs").read_bytes()).hexdigest(),
        }
    finally:
        os.environ["UCAP_PORT"] = "0"
        compose("down", "--volumes", "--timeout", "8")
    (folder / "decision-service-trace.json").write_text(json.dumps(result) + "\n")
    print("PASS separate actual instrumented API, worker and child processes with synthetic evidence")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Expected diagnostic results directory")
        main(Path(sys.argv[1]).resolve())
    except ProbeRefused as fault:
        sys.exit(f"Disposable service decision exercise refused: {fault}")
    except (ValueError, OSError, KeyError, TypeError, SystemExit, http.client.HTTPException, subprocess.SubprocessError):
        sys.exit("Disposable service decision exercise refused; no runtime values retained")
