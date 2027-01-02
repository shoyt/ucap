"""Operator-only password recovery on the trusted local Compose host."""
import argparse
import getpass
import json
from pathlib import Path
import re
import subprocess
import sys
import uuid
import warnings

ROOT = Path(__file__).resolve().parents[1]
# Keep verifier values out of process arguments, SQL text and statement logs.
SQL = b"""BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='10s';
CREATE TEMP TABLE replacement (target uuid, login text, ticket text, salt text, verifier text) ON COMMIT DROP;
COPY replacement FROM STDIN;
"""


def run(command, payload):
    return subprocess.run(
        ["docker", "compose", *command], cwd=ROOT, input=payload,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=45,
    ).stdout


def verifier_fields(raw):
    # Only the fixed local verifier can supply these fields. Reject ambiguous
    # or oversized output before constructing any database command.
    if not 0 < len(raw) <= 512:
        raise ValueError()

    def unique_members(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError()
            result[key] = value
        return result

    row = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_members)
    patterns = {"name": "[a-z0-9][a-z0-9._-]{2,63}",
                "salt": "[0-9a-f]{32}", "hash": "[0-9a-f]{64}"}
    if not isinstance(row, dict) or set(row) != set(patterns):
        raise ValueError()
    for field, pattern in patterns.items():
        if not isinstance(row[field], str) or not re.fullmatch(pattern, row[field]):
            raise ValueError()
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--user-id", required=True, type=uuid.UUID)
    parser.add_argument("--ticket", required=True, help="Unique, non-secret change reference")
    args = parser.parse_args()
    if not re.fullmatch("[A-Z0-9][A-Z0-9_-]{2,63}", args.ticket):
        raise SystemExit("Use 3-64 uppercase letters, digits, underscores or hyphens.")
    if sys.stdin.isatty():
        name = input("Bootstrap administrator username: ")
        # getpass otherwise warns and may fall back to echoed input.
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("New local password: ")
            if password != getpass.getpass("Confirm new password: "):
                raise SystemExit("Passwords differ.")
        raw = json.dumps({"username": name, "password": password}).encode()
    else:
        raw = sys.stdin.buffer.read(4097)
    if len(raw) > 4096:
        raise ValueError()
    row = verifier_fields(run(["run", "--rm", "--no-deps", "-T", "recovery-verifier"], raw))
    fields = [str(args.user_id), row["name"], args.ticket, row["salt"], row["hash"]]
    payload = SQL + "\t".join(fields).encode("ascii") + b"""
\\.
SELECT recover_local_admin(target,login,ticket,decode(salt,'hex'),decode(verifier,'hex')) FROM replacement;
COMMIT;
"""
    result = run(["exec", "-T", "db", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                  "-U", "postgres", "-d", "ucap"], payload)
    if result.strip() != b"t":
        raise SystemExit("Recovery denied. Check eligibility and the audit record.")
    print("Local administrator password replaced and existing sessions revoked.")


def cli():
    try:
        main()
    except (ValueError, TypeError, KeyError, EOFError, OSError,
            getpass.GetPassWarning, subprocess.SubprocessError):
        sys.exit("Recovery not confirmed. Check the ticket in administrator_recoveries before retrying.")


if __name__ == "__main__":
    cli()
