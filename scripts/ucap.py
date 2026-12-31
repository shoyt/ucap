"""Single-session local CLI. Run from the project root inside Ubuntu."""
import argparse
import getpass
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]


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
        result = json.loads(response.read(131072))
        if response.status != 200:
            raise SystemExit(f"HTTP {response.status} {result.get('code')} ({result.get('correlationId')})")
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
        credentials = json.loads(sys.stdin.buffer.read(4097))
    if args.command == "bootstrap":
        if args.provider != "local":
            raise SystemExit("Bootstrap requires a local identity.")
        if sys.stdin.isatty() and getpass.getpass("Confirm password: ") != credentials["password"]:
            raise SystemExit("Passwords differ")
        return subprocess.run(
            ["docker", "compose", "run", "--rm", "--no-deps", "-T", "bootstrap"],
            cwd=ROOT, input=json.dumps(credentials).encode(), check=False
        ).returncode

    if not isinstance(credentials, dict) or credentials.get("provider", args.provider) != args.provider:
        raise SystemExit("Credential provider must match --provider.")
    credentials["provider"] = args.provider
    token = api("POST", "session", body=credentials)["token"]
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
                                 {"expectedVersion": args.version})))
    finally:
        api("DELETE", "session", token)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, http.client.HTTPException):
        sys.exit("Check the local service, credential input and UCAP_PORT.")
