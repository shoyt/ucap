"""Exercise the real CLI client against a bounded disposable loopback protocol peer."""
from collections import deque
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
from pathlib import Path
import runpy
import sys
from threading import Thread
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts/ucap.py"
IDENT = "00000000-0000-4000-8000-000000000001"
ASSET = "00000000-0000-4000-8000-000000000002"
RUN = "00000000-0000-4000-8000-000000000003"
TOKEN = "T" * 43
CREDS = {"username": "synthetic-cli", "password": "synthetic-only-test"}
LOGIN = {"token": TOKEN, "expiresAt": "2027-01-01T00:00:00Z"}
LOGOUT = {"status": "ok"}


class Peer:
    def __init__(self):
        self.requests = []
        self.replies = deque()
        peer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def react(self):
                size = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(size)
                peer.requests.append((self.command, self.path, self.headers.get("Authorization"),
                                      self.headers.get("Idempotency-Key"), json.loads(body) if body else None))
                if not peer.replies:
                    status, value = 500, {"code": "UNEXPECTED", "correlationId": IDENT}
                else:
                    status, value = peer.replies.popleft()
                data = value if isinstance(value, bytes) else json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_DELETE = react

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.thread = Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.thread.join(timeout=5)
        self.server.server_close()


class CLIProof(unittest.TestCase):
    def invoke(self, args, port, credentials=None, tty=False):
        data = json.dumps(CREDS).encode() if credentials is None else credentials
        stdin = io.TextIOWrapper(io.BytesIO(data), encoding="utf-8")
        out, err = io.StringIO(), io.StringIO()
        with patch.object(stdin, "isatty", return_value=tty), patch.object(sys, "stdin", stdin), \
             patch.object(sys, "argv", [str(CLI), *args]), patch.dict("os.environ", UCAP_PORT=str(port)), \
             redirect_stdout(out), redirect_stderr(err):
            with self.assertRaises(SystemExit) as exit_info:
                runpy.run_path(str(CLI), run_name="__main__")
        combined = out.getvalue() + err.getvalue() + str(exit_info.exception.code)
        self.assertNotIn(CREDS["password"], combined)
        self.assertNotIn(TOKEN, combined)
        return exit_info.exception.code, out.getvalue(), err.getvalue()

    def test_request_id_replay_and_version_only_cancellation(self):
        with Peer() as peer:
            port = peer.server.server_port
            for _ in range(2):
                peer.replies.extend([(200, LOGIN), (200, {"id": ASSET}), (200, {"id": RUN}), (200, LOGOUT)])
                code, out, err = self.invoke(["submit", "good", "--authorize-read-only", "--request-id", IDENT], port)
                self.assertEqual(code, 0)
                self.assertEqual(json.loads(out), {"assetId": ASSET, "assessmentId": RUN})
                self.assertIn(IDENT, err)
            self.assertEqual(peer.requests[:4], peer.requests[4:])
            auth = "Bearer " + TOKEN
            self.assertEqual(peer.requests[:4], [
                ("POST", "/v1/session", None, None, {**CREDS, "provider": "local"}),
                ("POST", "/v1/assets", auth, str(uuid.uuid5(uuid.UUID(IDENT), "register")),
                 {"fixture": "good", "name": "good", "authorizeReadOnly": True}),
                ("POST", f"/v1/assets/{ASSET}/assessments", auth, str(uuid.uuid5(uuid.UUID(IDENT), "start")), None),
                ("DELETE", "/v1/session", auth, None, None),
            ])
            peer.replies.extend([(200, LOGIN), (200, LOGOUT), (200, LOGOUT)])
            code, out, _ = self.invoke(["cancel", RUN, "7"], port)
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out), LOGOUT)
            self.assertEqual(peer.requests[-2], ("POST", f"/v1/assessments/{RUN}/cancel",
                                                auth, None, {"version": 7}))
            self.assertFalse(peer.replies)

    def test_evidence_only_when_report_present_and_explicit_directory_provider(self):
        with Peer() as peer:
            port = peer.server.server_port
            peer.replies.extend([(200, LOGIN), (200, {"report": None}), (200, LOGOUT)])
            code, out, _ = self.invoke(["--provider", "ldap", "show", RUN], port)
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out), {"assessment": {"report": None}})
            self.assertEqual(peer.requests[0][-1]["provider"], "ldap")
            self.assertEqual([r[0] for r in peer.requests], ["POST", "GET", "DELETE"])
            peer.replies.extend([(200, LOGIN), (200, {"report": {"evidenceId": IDENT}}),
                                 (200, {"verified": True}), (200, LOGOUT)])
            code, out, _ = self.invoke(["show", RUN], port)
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out)["evidence"], {"verified": True})
            self.assertEqual(peer.requests[-2][1], f"/v1/evidence/{IDENT}")

    def test_bound_and_unambiguous_inputs_before_network(self):
        with Peer() as peer:
            port = peer.server.server_port
            for data in (b"[]", b'{"username":"a","username":"b","password":"c"}',
                         b'{"username":"a","password":"b"}' + b" " * 4096,
                         b'{"username":"a","password":1}',
                         b'{"username":"a","password":"b","provider":"ldap"}',
                         b'{"username":"a","password":"b","unexpected":true}'):
                code, _, _ = self.invoke(["show", RUN], port, data)
                self.assertNotEqual(code, 0)
            self.assertEqual(peer.requests, [])

    def test_oversized_non_object_and_duplicate_responses_revoke_session(self):
        with Peer() as peer:
            port = peer.server.server_port
            for data in (b'{"report":null}' + b" " * 131072,
                         b'{"report":null,"report":null}', b'{"report":NaN}', b"[]"):
                peer.replies.extend([(200, LOGIN), (200, data), (200, LOGOUT)])
                code, out, _ = self.invoke(["show", RUN], port)
                self.assertNotEqual(code, 0)
                self.assertEqual(out, "")
                self.assertEqual(peer.requests[-1][0], "DELETE")
            for bad in ({}, {"token": "invalid"}, {"token": TOKEN + "\r\nunsafe"}):
                peer.replies.append((200, bad))
                code, _, _ = self.invoke(["show", RUN], port)
                self.assertNotEqual(code, 0)
                self.assertEqual(peer.requests[-1][:2], ("POST", "/v1/session"))
            self.assertFalse(peer.replies)

    def test_failed_and_unconfirmed_revocation_are_not_silent(self):
        with Peer() as peer:
            port = peer.server.server_port
            conflict = {"code": "VERSION_OR_STATE_CONFLICT", "correlationId": IDENT}
            peer.replies.extend([(200, LOGIN), (409, conflict), (503, {"private": "not-for-output"})])
            code, out, err = self.invoke(["cancel", RUN, "8"], port)
            self.assertIn("VERSION_OR_STATE_CONFLICT", str(code))
            self.assertIn(IDENT, str(code))
            self.assertEqual(out, "")
            self.assertIn("Session revocation unconfirmed", err)
            self.assertNotIn("not-for-output", str(code) + err)
            peer.replies.extend([(200, LOGIN), (200, {"report": None}), (200, {"status": "unknown"})])
            code, _, err = self.invoke(["show", RUN], port)
            self.assertEqual(code, 1)
            self.assertIn("Session revocation unconfirmed", err)
            peer.replies.extend([(200, LOGIN), (409, {"code": "private\nunsafe", "correlationId": IDENT}),
                                 (200, LOGOUT)])
            code, _, err = self.invoke(["cancel", RUN, "8"], port)
            self.assertIn("invalid error envelope", str(code))
            self.assertNotIn("private", str(code) + err)

    def test_interactive_bootstrap_confirm_and_no_secret_arguments(self):
        with patch("builtins.input", return_value=CREDS["username"]), \
             patch("getpass.getpass", side_effect=[CREDS["password"], "different"]), \
             patch("subprocess.run") as command:
            code, _, _ = self.invoke(["bootstrap"], 1, tty=True)
            self.assertEqual(code, "Passwords differ")
            command.assert_not_called()
        with patch("builtins.input", return_value=CREDS["username"]), \
             patch("getpass.getpass", side_effect=[CREDS["password"], CREDS["password"]]), \
             patch("subprocess.run") as command:
            command.return_value.returncode = 0
            code, _, _ = self.invoke(["bootstrap"], 1, tty=True)
            self.assertEqual(code, 0)
            args, kwargs = command.call_args
            self.assertEqual(args[0], ["docker", "compose", "run", "--rm", "--no-deps", "-T", "bootstrap"])
            self.assertEqual(json.loads(kwargs["input"]), CREDS)
        with patch("subprocess.run") as command:
            code, _, _ = self.invoke(["--provider", "ldap", "bootstrap"], 1)
            self.assertIn("requires a local identity", str(code))
            command.assert_not_called()


if __name__ == "__main__":
    unittest.main()
