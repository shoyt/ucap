"""Host recovery command boundary tests; no Docker, host or real account access."""
from contextlib import redirect_stdout
import getpass
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import recover

USER = "00000000-0000-4000-8000-000000000001"
TICKET = "SYNTHETIC-1"
NAME = "fixture.admin"
PASSWORD = "synthetic input only"
SALT = "01" * 16
HASH = "02" * 32
ROW = {"name": NAME, "salt": SALT, "hash": HASH}
RAW = json.dumps({"username": NAME, "password": PASSWORD}).encode()
VERIFIER = json.dumps(ROW).encode()
ARGUMENTS = ["recover.py", "--user-id", USER, "--ticket", TICKET]
VERIFIER_COMMAND = ["run", "--rm", "--no-deps", "-T", "recovery-verifier"]
DATABASE_COMMAND = ["exec", "-T", "db", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                    "-U", "postgres", "-d", "ucap"]


class RecoveryHost(unittest.TestCase):
    def invoke(self, output, raw=RAW, args=ARGUMENTS, db=b"t\n"):
        stdin = Mock()
        stdin.isatty.return_value = False
        stdin.buffer = io.BytesIO(raw)
        runner = Mock(side_effect=[output, db])
        stdout = io.StringIO()
        with patch.object(sys, "argv", args), patch.object(sys, "stdin", stdin), \
                patch.object(recover, "run", runner), redirect_stdout(stdout):
            recover.cli()
        return runner, stdout.getvalue()

    def test_piped_success_and_parameter_boundary(self):
        runner, output = self.invoke(VERIFIER)
        self.assertEqual(runner.call_count, 2)
        self.assertEqual(runner.call_args_list[0].args, (VERIFIER_COMMAND, RAW))
        cmd, payload = runner.call_args_list[1].args
        self.assertEqual(cmd, DATABASE_COMMAND)
        self.assertEqual(payload, recover.SQL + "\t".join([USER, NAME, TICKET, SALT, HASH]).encode()
                         + b"\n\\.\nSELECT recover_local_admin(target,login,ticket,decode(salt,'hex'),decode(verifier,'hex')) FROM replacement;\nCOMMIT;\n")
        self.assertNotIn(PASSWORD.encode(), payload)
        self.assertNotIn(PASSWORD, output)
        self.assertNotIn(HASH, output)
        self.assertIn("existing sessions revoked", output)

    def test_exact_verifier_schema_and_values(self):
        self.assertEqual(recover.verifier_fields(VERIFIER), ROW)
        boundary = VERIFIER.ljust(512)
        self.assertEqual(recover.verifier_fields(boundary), ROW)
        for invalid in (
            b"", boundary + b" ", b"\xff", b"{", b"[]", b"null",
            b'{"name":"other","name":"fixture.admin","salt":"' + SALT.encode()
            + b'","hash":"' + HASH.encode() + b'"}',
            b'{"name":"other","\\u006eame":"fixture.admin","salt":"' + SALT.encode()
            + b'","hash":"' + HASH.encode() + b'"}',
            json.dumps(dict(ROW, extra=True)).encode(),
            json.dumps({"name": NAME, "salt": SALT}).encode(),
            json.dumps(dict(ROW, name=12345)).encode(),
            json.dumps(dict(ROW, name="fixture\tadmin")).encode(),
            json.dumps(dict(ROW, name="Fixture.Admin")).encode(),
            json.dumps(dict(ROW, salt="x" * 32)).encode(),
            json.dumps(dict(ROW, salt=SALT + "a")).encode(),
            json.dumps(dict(ROW, salt=SALT[:-1])).encode(),
            json.dumps(dict(ROW, hash="A" * 64)).encode(),
            json.dumps(dict(ROW, hash=HASH[:-1])).encode(),
        ):
            with self.subTest(length=len(invalid)):
                with self.assertRaises(ValueError):
                    recover.verifier_fields(invalid)

    def test_denial_before_database_and_bounded_generic_failure(self):
        stdin = Mock()
        stdin.isatty.return_value = False
        for result in (b'{"name":"wrong"}', subprocess.TimeoutExpired("synthetic", 45),
                       OSError("synthetic internal detail")):
            stdin.buffer = io.BytesIO(RAW)
            runner = Mock(side_effect=[result])
            with patch.object(sys, "argv", ARGUMENTS), patch.object(sys, "stdin", stdin), \
                    patch.object(recover, "run", runner), redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as outcome:
                    recover.cli()
            self.assertEqual(runner.call_args_list[0].args, (VERIFIER_COMMAND, RAW))
            self.assertEqual(runner.call_count, 1)
            self.assertEqual(str(outcome.exception),
                             "Recovery not confirmed. Check the ticket in administrator_recoveries before retrying.")

    def test_denial_or_uncertainty_is_not_success(self):
        for result in (b"f\n", b"", b"t\nf\n"):
            with self.assertRaisesRegex(SystemExit, "Recovery denied"):
                self.invoke(VERIFIER, db=result)
        with self.assertRaisesRegex(SystemExit, "Recovery not confirmed"):
            self.invoke(VERIFIER, db=subprocess.CalledProcessError(1, ["synthetic"]))

    def test_ticket_and_input_bounds_stop_before_verifier(self):
        stdin = Mock()
        stdin.isatty.return_value = False
        for args, raw in ((ARGUMENTS[:-1] + ["BAD\nTICKET"], RAW), (ARGUMENTS, b" " * 4097)):
            stdin.buffer = io.BytesIO(raw)
            runner = Mock()
            with patch.object(sys, "argv", args), patch.object(sys, "stdin", stdin), \
                    patch.object(recover, "run", runner):
                with self.assertRaises(SystemExit):
                    recover.cli()
            runner.assert_not_called()

    def test_interactive_confirmation_and_no_echo_fallback(self):
        stdin = Mock()
        stdin.isatty.return_value = True
        for passwords, expect_message in (
            ([PASSWORD, "different synthetic input"], "Passwords differ"),
            ([getpass.GetPassWarning("echo fallback")], "Recovery not confirmed"),
        ):
            runner = Mock()
            with patch.object(sys, "argv", ARGUMENTS), patch.object(sys, "stdin", stdin), \
                    patch("builtins.input", return_value=NAME), patch.object(getpass, "getpass", side_effect=passwords), \
                    patch.object(recover, "run", runner):
                with self.assertRaisesRegex(SystemExit, expect_message):
                    recover.cli()
            runner.assert_not_called()

        # Exercise the actual warning-to-error policy rather than only a raised exception.
        def echo_fallback(_prompt):
            warnings.warn("synthetic fallback", getpass.GetPassWarning)
            self.fail("Password echo fallback must never proceed")

        with patch.object(sys, "argv", ARGUMENTS), patch.object(sys, "stdin", stdin), \
                patch("builtins.input", return_value=NAME), patch.object(getpass, "getpass", side_effect=echo_fallback), \
                patch.object(recover, "run") as runner:
            with self.assertRaisesRegex(SystemExit, "Recovery not confirmed"):
                recover.cli()
        runner.assert_not_called()

        with patch.object(sys, "argv", ARGUMENTS), patch.object(sys, "stdin", stdin), \
                patch("builtins.input", return_value=NAME), patch.object(getpass, "getpass", side_effect=[PASSWORD, PASSWORD]), \
                patch.object(recover, "run", side_effect=[VERIFIER, b"t"]) as runner, redirect_stdout(io.StringIO()):
            recover.cli()
        self.assertEqual(runner.call_args_list[0].args, (VERIFIER_COMMAND, RAW))
        self.assertEqual(runner.call_count, 2)

    def test_subprocess_command_is_fixed_and_payload_uses_stdin(self):
        with patch.object(subprocess, "run", return_value=Mock(stdout=b"t")) as process:
            self.assertEqual(recover.run(DATABASE_COMMAND, b"synthetic verifier"), b"t")
        process.assert_called_once_with(["docker", "compose", *DATABASE_COMMAND], cwd=recover.ROOT,
                                        input=b"synthetic verifier", stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, check=True, timeout=45)


if __name__ == "__main__":
    unittest.main()
