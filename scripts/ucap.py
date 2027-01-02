"""Single-session local CLI. Run from the project root inside Ubuntu."""
import argparse
import getpass
import http.client
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
MAX_RESPONSE = 131072
MAX_CREDENTIAL_INPUT = 4096


def distinct_object(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise ValueError("Ambiguous JSON object")
        result[name] = value
    return result


def invalid_constant(_value):
    raise ValueError("Non-JSON numeric constant")


def read_object(data, limit):
    if len(data) > limit:
        raise ValueError("JSON size limit exceeded")
    value = json.loads(data, object_pairs_hook=distinct_object, parse_constant=invalid_constant)
    if not isinstance(value, dict):
        raise ValueError("JSON object required")
    return value


def api(method, path, token=None, body=None, key=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if key:
        headers["Idempotency-Key"] = str(key)
    connection = http.client.HTTPConnection("127.0.0.1", int(os.getenv("UCAP_PORT", "3710")), timeout=15)
    try:
        data = json.dumps(body).encode() if body is not None else None
        connection.request(method, "/v1/" + path, body=data, headers=headers)
        response = connection.getresponse()
        result = read_object(response.read(MAX_RESPONSE + 1), MAX_RESPONSE)
        if response.status != 200:
            code, correlation = result.get("code"), result.get("correlationId")
            if (isinstance(code, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", code)
                    and isinstance(correlation, str)
                    and re.fullmatch(r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", correlation)):
                raise SystemExit(f"HTTP {response.status} {code} ({correlation})")
            raise SystemExit(f"HTTP {response.status} (invalid error envelope)")
        return result
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=("local", "ldap"), default="local")
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("bootstrap", help="one-time local administrator provisioning")
    submit = commands.add_parser("submit", help="authorize read-only inspection of one pinned snapshot")
    submit.add_argument("fixture", choices=list(json.loads((ROOT / "contracts/fixtures.json").read_text())))
    submit.add_argument("--authorize-read-only", required=True, action="store_true")
    submit.add_argument("--request-id", type=uuid.UUID, help="reuse this UUID to retry an interrupted submission")
    show = commands.add_parser("show", help="get status, findings and authenticated evidence")
    show.add_argument("id", type=uuid.UUID)
    cancel = commands.add_parser("cancel")
    cancel.add_argument("id", type=uuid.UUID)
    cancel.add_argument("version", type=int)
    args = parser.parse_args()
    if sys.stdin.isatty():
        credentials = {"username": input(f"{args.provider} username: "), "password": getpass.getpass()}
    else:
        credentials = read_object(sys.stdin.buffer.read(MAX_CREDENTIAL_INPUT + 1), MAX_CREDENTIAL_INPUT)
    if (set(credentials) - {"username", "password", "provider"}
            or not isinstance(credentials.get("username"), str)
            or not isinstance(credentials.get("password"), str)
            or credentials.get("provider", args.provider) != args.provider):
        raise SystemExit("Credential input must contain username and password for the selected provider.")
    if args.command == "bootstrap":
        if args.provider != "local":
            raise SystemExit("Bootstrap requires a local identity.")
        if sys.stdin.isatty() and getpass.getpass("Confirm password: ") != credentials["password"]:
            raise SystemExit("Passwords differ")
        local_credentials = {name: credentials[name] for name in ("username", "password")}
        return subprocess.run(
            ["docker", "compose", "run", "--rm", "--no-deps", "-T", "bootstrap"],
            cwd=ROOT, input=json.dumps(local_credentials).encode(), check=False
        ).returncode

    credentials["provider"] = args.provider
    token = api("POST", "session", body=credentials).get("token")
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise SystemExit("Invalid session response; no authenticated operation attempted.")
    try:
        if args.command == "submit":
            request_id = args.request_id or uuid.uuid4()
            print(f"Request ID {request_id}", file=sys.stderr, flush=True)
            asset = api("POST", "assets", token, {
                "fixture": args.fixture, "name": args.fixture, "authorizeReadOnly": True
            }, uuid.uuid5(request_id, "register"))
            run = api("POST", "assets/" + asset["id"] + "/assessments",
                      token, key=uuid.uuid5(request_id, "start"))
            print(json.dumps({"assessmentId": run["id"], "assetId": asset["id"]}))
        elif args.command == "show":
            status = api("GET", "assessments/" + str(args.id), token)
            output = {"assessment": status}
            if status["report"]:
                output["evidence"] = api("GET", "evidence/" + status["report"]["evidenceId"], token)
            print(json.dumps(output, indent=2))
        elif args.command == "cancel":
            print(json.dumps(api("POST", f"assessments/{args.id}/cancel", token,
                                 {"version": args.version})))
    finally:
        pending_failure = sys.exc_info()[0] is not None
        try:
            if api("DELETE", "session", token) != {"status": "ok"}:
                raise ValueError("Invalid revocation response")
        except (OSError, ValueError, http.client.HTTPException, SystemExit):
            print("Session revocation unconfirmed; the local CLI has discarded its token.", file=sys.stderr)
            if not pending_failure:
                raise SystemExit(1) from None
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        sys.exit("Check the local service, credential input and UCAP_PORT.")
