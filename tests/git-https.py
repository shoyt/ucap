"""Real Git smart HTTP over TLS against a disposable loopback-only fixture."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import git_fetch
import git_source
import launcher


def cert(root, name):
    key, public = root / (name+".key"), root / (name+".pem")
    subprocess.run(["/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", str(key), "-out", str(public)], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    return key, public


class GitHttps(unittest.TestCase):
    def test_real_fetch_and_fail_closed_transport(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            expected = launcher.fixture("good")
            meta, objects = git_source.synthetic_objects(expected)
            git_source.provision(root, meta, expected)
            server_root = root / "remote"
            server_root.mkdir()
            repo = server_root / "repo.git"
            (root / ".local" / git_source.STORE).rename(repo)
            subprocess.run(["/usr/bin/git", "--git-dir=" + str(repo), "update-ref", "refs/heads/main", meta["commit"]],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            key, public = cert(root, "trusted")
            _, unrelated = cert(root, "unrelated")
            requests = []
            mode = {"redirect": False, "unavailable": False}

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *_args):
                    pass

                def serve_git(self):
                    requests.append((self.command, self.path))
                    if mode["redirect"]:
                        self.send_response(302)
                        self.send_header("Location", f"https://127.0.0.1:{self.server.server_port}/forbidden")
                        self.end_headers()
                        return
                    if mode["unavailable"]:
                        self.send_error(503)
                        return
                    routes = {("GET", "/repo.git/info/refs?service=git-upload-pack"),
                              ("POST", "/repo.git/git-upload-pack")}
                    if (self.command, self.path) not in routes or self.headers.get("Transfer-Encoding"):
                        self.send_error(403)
                        return
                    length = int(self.headers.get("Content-Length", "0"))
                    if not 0 <= length <= 65536:
                        self.send_error(413)
                        return
                    body = self.rfile.read(length)
                    path, _, query = self.path.partition("?")
                    env = {"PATH": "/usr/bin:/bin", "HOME": str(root), "LC_ALL": "C",
                           "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
                           "GIT_PROJECT_ROOT": str(server_root), "GIT_HTTP_EXPORT_ALL": "1",
                           "REQUEST_METHOD": self.command, "PATH_INFO": path, "QUERY_STRING": query,
                           "CONTENT_TYPE": self.headers.get("Content-Type", ""),
                           "CONTENT_LENGTH": str(length), "REMOTE_ADDR": "127.0.0.1",
                           "HTTP_GIT_PROTOCOL": self.headers.get("Git-Protocol", "")}
                    result = subprocess.check_output(["/usr/bin/git", "http-backend"], input=body,
                                                     env=env, timeout=10, stderr=subprocess.DEVNULL)
                    headers, _, content = result.partition(b"\r\n\r\n")
                    content_type = next((line.split(b":", 1)[1].strip().decode("ascii")
                                         for line in headers.splitlines() if line.lower().startswith(b"content-type:")), None)
                    if not content_type or len(content) > 1024 * 1024:
                        self.send_error(502)
                        return
                    self.send_response(200)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(content)))
                    self.end_headers()
                    self.wfile.write(content)

                do_GET = serve_git
                do_POST = serve_git

            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            tls.minimum_version = ssl.TLSVersion.TLSv1_2
            tls.load_cert_chain(public, key)
            server.socket = tls.wrap_socket(server.socket, server_side=True)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def checkout(name):
                dest = root / name
                (dest / "contracts").mkdir(parents=True)
                for filename in ("fixtures.json", "repository-sources.json"):
                    (dest / "contracts" / filename).write_bytes((launcher.ROOT / "contracts" / filename).read_bytes())
                return dest

            try:
                dest = checkout("successful")
                # The explicit process environment must defeat inherited
                # proxy/config injection rather than borrowing user settings.
                with patch.dict(os.environ, {"HTTPS_PROXY": "http://127.0.0.1:1",
                                            "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "protocol.https.allow",
                                            "GIT_CONFIG_VALUE_0": "never"}):
                    self.assertEqual(git_fetch.fetch(dest, server.server_port, public), expected)
                self.assertEqual(git_source.read(dest, meta), expected)
                self.assertTrue(list((dest / ".local" / git_source.STORE / "objects/pack").glob("*.pack")))
                stage = dest / "staged"
                launcher.prepare({"fixture": "git-good", "snapshotDigest": git_source.snapshot_digest(meta, expected)},
                                 stage, dest)
                for name in git_source.NAMES:
                    self.assertEqual((stage / name).read_bytes(), expected[name])
                stage.chmod(0o700)
                with self.assertRaises(ValueError):
                    git_fetch.fetch(dest, server.server_port, public)
                # Install the approved successor into the synthetic server's
                # own Git object database, then advance the advertised ref.
                changed = launcher.fixture("bad")
                successor, successor_objects = git_source.synthetic_objects(changed, "git-bad")
                for oid, raw in successor_objects.items():
                    header, body = raw.split(b"\0", 1)
                    kind = header.split()[0].decode("ascii")
                    actual = subprocess.check_output(["/usr/bin/git", "--git-dir=" + str(repo),
                                                      "hash-object", "-w", "-t", kind, "--stdin"],
                                                     input=body, stderr=subprocess.DEVNULL).decode().strip()
                    self.assertEqual(actual, oid)
                subprocess.run(["/usr/bin/git", "--git-dir=" + str(repo), "update-ref", "refs/heads/main",
                                successor["commit"], meta["commit"]], check=True)
                subprocess.run(["/usr/bin/git", "--git-dir=" + str(repo), "config",
                                "uploadpack.allowReachableSHA1InWant", "true"], check=True)
                successor_dest = checkout("successor")
                self.assertEqual(git_fetch.fetch(successor_dest, server.server_port, public, "git-bad"), changed)
                self.assertEqual(git_source.read(successor_dest, successor, "git-bad"), changed)
                # Requested commit, not a branch tip, determines admission.
                prior_dest = checkout("prior-revision")
                self.assertEqual(git_fetch.fetch(prior_dest, server.server_port, public), expected)
                self.assertEqual(git_source.read(dest, meta), expected)
                successor_stage = successor_dest / "staged"
                launcher.prepare({"fixture": "git-bad", "snapshotDigest": git_source.snapshot_digest(successor, changed)},
                                 successor_stage, successor_dest)
                successor_stage.chmod(0o700)
                wrong = checkout("wrong-trust")
                with self.assertRaises(ValueError):
                    git_fetch.fetch(wrong, server.server_port, unrelated)
                self.assertFalse((wrong / ".local" / git_source.STORE).exists())
                with self.assertRaises(ValueError):
                    git_fetch.fetch(checkout("bad-port"), "https://invalid.example", public)
                mode["unavailable"] = True
                unavailable = checkout("unavailable")
                with self.assertRaises(ValueError):
                    git_fetch.fetch(unavailable, server.server_port, public)
                self.assertFalse((unavailable / ".local" / git_source.STORE).exists())
                mode["unavailable"] = False
                mode["redirect"] = True
                redirect = checkout("redirect")
                with self.assertRaises(ValueError):
                    git_fetch.fetch(redirect, server.server_port, public)
                self.assertNotIn(("GET", "/forbidden"), requests)
                self.assertFalse((redirect / ".local" / git_source.STORE).exists())
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
