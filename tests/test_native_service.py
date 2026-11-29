import hashlib
import http.client
import json
import sqlite3
import socket
import tempfile
import threading
import time
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch
from http.server import ThreadingHTTPServer

from loom.engine import Engine, Conflict
from loom.model import make_circuit, digest
from loom.server import Handler

CONFIG = dict(family="entangled", qubits=5, layers=3, seed=17, batch=2, trials=5)


def completed(engine, identity):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        row = engine.get(identity)
        if row["status"] != "running":
            if engine.thread:
                engine.thread.join(2)
            return row
        time.sleep(0.01)
    raise AssertionError("Native execution did not finish")


class ModelTests(unittest.TestCase):
    def test_work_budget_rejected_before_native(self):
        with self.assertRaisesRegex(ValueError, "work budget"):
            make_circuit(dict(CONFIG, qubits=16, layers=4, batch=256, trials=31))

    def test_bool_and_unknown_fields_rejected(self):
        for key in ["qubits", "layers", "seed", "batch", "trials"]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                make_circuit(dict(CONFIG, **{key: True}))
        with self.assertRaises(ValueError):
            make_circuit(dict(CONFIG, command="anything"))

    def test_ghz_layer_contract(self):
        with self.assertRaises(ValueError):
            make_circuit(dict(CONFIG, family="ghz", layers=2))
        gates = make_circuit(dict(CONFIG, family="ghz", layers=1))["gates"]
        self.assertEqual(len(gates), 5)
        self.assertEqual(gates[-1], dict(kind="CX", target=4, control=3))

    def test_inverse_is_reverse_adjoint(self):
        circuit = make_circuit(dict(CONFIG, family="inverse"))["gates"]
        half = len(circuit) // 2
        for left, right in zip(circuit[:half], reversed(circuit[half:])):
            self.assertEqual(left["kind"], right["kind"])
            self.assertEqual(left["target"], right["target"])
            if "angle" in left:
                self.assertEqual(left["angle"], -right["angle"])


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "studies.sqlite3"
        self.engine = Engine(self.path)

    def tearDown(self):
        self.engine.close()
        self.temp.cleanup()

    def start(self, config=None):
        identity = str(uuid.uuid4())
        self.engine.start(identity, config or CONFIG)
        return identity

    def test_complete_and_exact_retry(self):
        identity = self.start()
        row = completed(self.engine, identity)
        self.assertEqual(row["status"], "complete")
        self.assertEqual(len(row["report"]["state"]), 32)
        self.assertEqual(row["report"]["config_sha256"], digest(CONFIG))
        self.assertEqual(self.engine.start(identity, CONFIG), row)
        with self.assertRaises(Conflict):
            self.engine.start(identity, dict(CONFIG, seed=18))
        self.assertEqual(len(self.engine.list()), 1)

    def test_database_owner_excludes_second_service(self):
        with self.assertRaisesRegex(ValueError, "owns"):
            Engine(self.path)
        self.assertEqual(self.engine.list(), [])

    def test_worker_owns_validated_config_snapshot(self):
        seen = []
        ready = threading.Event()
        release = threading.Event()
        config = dict(CONFIG)

        def blocked(identity, settings, circuit):
            ready.set()
            release.wait(3)
            seen.append(settings["batch"])

        with patch.object(self.engine, "work", blocked):
            identity = self.start(config)
            self.assertTrue(ready.wait(1))
            config["batch"] = 999999
            release.set()
            self.engine.thread.join(2)
        self.assertEqual(seen, [2])
        self.assertEqual(self.engine.get(identity)["config"]["batch"], 2)

    def test_terminal_rows_and_history_are_immutable(self):
        identity = self.start()
        completed(self.engine, identity)
        with self.engine.connect() as db:
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute(
                    "UPDATE studies SET status='running' WHERE id=?", (identity,)
                )
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("DELETE FROM studies WHERE id=?", (identity,))

    def test_shutdown_marks_unpublished_result_interrupted(self):
        with patch.object(self.engine, "work", lambda *args: None):
            identity = self.start()
        self.engine.close()
        self.engine = Engine(self.path)
        self.assertEqual(self.engine.get(identity)["status"], "interrupted")
        self.assertIsNone(self.engine.get(identity)["report"])

    def test_cancel_fences_late_worker_result(self):
        with patch.object(self.engine, "work", lambda *args: None):
            identity = self.start()
        self.engine.cancel(identity)
        self.engine.finish(identity, "complete", {"not": "accepted"})
        self.assertEqual(self.engine.get(identity)["status"], "cancelled")
        self.assertIsNone(self.engine.get(identity)["report"])

    def test_native_failure_has_no_partial_report(self):
        with patch(
            "loom.engine.subprocess.Popen",
            side_effect=OSError("controlled launch failure"),
        ):
            identity = self.start()
            row = completed(self.engine, identity)
        self.assertEqual(row["status"], "failed")
        self.assertIsNone(row["report"])
        self.assertIn("controlled launch failure", row["error"])

    def test_report_digest_verification_detects_tampering(self):
        row = {
            "id": "x",
            "config": "{}",
            "report": '{"changed":true}',
            "report_sha256": hashlib.sha256(b"{}").hexdigest(),
        }
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            Engine.decode(row)

    def test_source_fence_refuses_new_execution(self):
        with patch("loom.engine.source_identity", return_value={}):
            with self.assertRaisesRegex(ValueError, "Source changed"):
                self.start()
        self.assertEqual(self.engine.list(), [])


class QuietHandler(Handler):
    body_deadline_seconds = 0.2

    def log_message(self, *args):
        pass


class HTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.engine = Engine(Path(cls.temp.name) / "http.sqlite3")
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        cls.server.engine = cls.engine
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.engine.close()
        cls.temp.cleanup()

    def request(self, method, path, body=None, headers=None):
        client = http.client.HTTPConnection(
            "127.0.0.1", self.server.server_port, timeout=5
        )
        client.request(method, path, body, headers or {})
        response = client.getresponse()
        result = (response.status, dict(response.getheaders()), response.read())
        client.close()
        return result

    def post(self, body, **extra):
        return self.request(
            "POST",
            "/api/studies",
            body,
            {
                "Content-Type": "application/json",
                "X-Loom-Client": "local-review",
                **extra,
            },
        )

    def test_actual_http_execution_and_download(self):
        identity = str(uuid.uuid4())
        status, _, body = self.post(json.dumps(dict(id=identity, config=CONFIG)))
        self.assertEqual(status, 200)
        row = completed(self.engine, identity)
        self.assertEqual(row["status"], "complete")
        status, headers, body = self.request("GET", f"/api/studies/{identity}/download")
        self.assertEqual(status, 200)
        self.assertIn("attachment", headers["Content-Disposition"])
        self.assertEqual(json.loads(body), row)

    def test_origin_and_client_marker(self):
        self.assertEqual(self.post("{}", Origin="https://example.org")[0], 403)
        self.assertEqual(
            self.request(
                "POST", "/api/studies", "{}", {"Content-Type": "application/json"}
            )[0],
            403,
        )

    def test_malformed_duplicate_and_bounded_input(self):
        for body in [
            '{"id":1,"id":2}',
            "[]",
            '{"id":null,"config":{}}',
            "not json",
            " " * 16385,
            "[" * 1500 + "]" * 1500,
        ]:
            with self.subTest(body=body[:30]):
                self.assertEqual(self.post(body)[0], 400)

    def test_loopback_host_required(self):
        self.assertEqual(
            self.request("GET", "/", headers={"Host": "outside.example"})[0], 400
        )

    def test_static_allowlist_blocks_private_files_and_traversal(self):
        for path in [
            "/.runtime/build.json",
            "/web/../loom/engine.py",
            "/web/fonts/../../loom/engine.py",
            "/legacy/../../loom/engine.py",
        ]:
            with self.subTest(path=path):
                self.assertEqual(self.request("GET", path)[0], 404)

    def test_head_and_csp(self):
        status, headers, body = self.request("HEAD", "/")
        self.assertEqual(status, 200)
        self.assertEqual(body, b"")
        self.assertGreater(int(headers["Content-Length"]), 500)
        self.assertIn("script-src 'self'", headers["Content-Security-Policy"])
        self.assertIn(b"legacy.css", self.request("GET", "/legacy/")[2])

    def test_absolute_deadline_rejects_incomplete_body(self):
        with socket.create_connection(
            ("127.0.0.1", self.server.server_port), timeout=3
        ) as client:
            headers = f"POST /api/studies HTTP/1.1\r\nHost: 127.0.0.1:{self.server.server_port}\r\nContent-Type: application/json\r\nX-Loom-Client: local-review\r\nContent-Length: 2\r\n\r\n"
            client.sendall(headers.encode() + b"{")
            time.sleep(0.3)
            self.assertIn(b"400", client.recv(100).split(b"\r\n")[0])


if __name__ == "__main__":
    unittest.main()
