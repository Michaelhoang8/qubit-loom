"""Single owned native process, exact build binding and durable study receipts."""

import hashlib
import json
import os
import platform
import sqlite3
import statistics
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path

from .model import canon, digest, make_circuit, wire_input
from .ownership import Ownership

ROOT = Path(__file__).resolve().parents[1]


def now():
    return datetime.now(timezone.utc).isoformat()


def source_identity():
    files = [ROOT / "cpp/loom.cpp", *sorted((ROOT / "loom").glob("*.py"))]
    return {
        p.relative_to(ROOT).as_posix(): hashlib.sha256(
            p.read_bytes().replace(b"\r\n", b"\n")
        ).hexdigest()
        for p in files
    }


class Conflict(ValueError):
    pass


class Engine:
    def __init__(self, database):
        self.database = Path(database).resolve()
        self.database.parent.mkdir(parents=True, exist_ok=True)
        self.binary = ROOT / ".runtime" / ("loom.exe" if os.name == "nt" else "loom")
        self.build = json.loads(
            (ROOT / ".runtime/build.json").read_text(encoding="utf-8")
        )
        self.sources = source_identity()
        self.check_build()
        self.ownership = Ownership(self.database)
        self.lock = threading.RLock()
        self.process = None
        self.thread = None
        self.closing = False
        try:
            self.initialize()
        except Exception:
            self.ownership.close()
            raise

    def initialize(self):
        with self.connect() as db:
            db.executescript("""CREATE TABLE IF NOT EXISTS studies (
              id TEXT PRIMARY KEY, config TEXT NOT NULL, digest TEXT NOT NULL,
              status TEXT NOT NULL, created_at TEXT NOT NULL, finished_at TEXT,
              report TEXT, report_sha256 TEXT, error TEXT);
              CREATE TRIGGER IF NOT EXISTS immutable_study BEFORE UPDATE ON studies
              WHEN OLD.status NOT IN ('running') BEGIN SELECT RAISE(ABORT,'Final study is immutable'); END;
              CREATE TRIGGER IF NOT EXISTS retain_study BEFORE DELETE ON studies
              BEGIN SELECT RAISE(ABORT,'Study history is retained'); END;""")
            db.execute(
                "UPDATE studies SET status='interrupted',finished_at=?,error='Service stopped before a result was committed.' WHERE status='running'",
                (now(),),
            )

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.database, timeout=4)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA synchronous=FULL")
            with db:
                yield db
        finally:
            db.close()

    def check_build(self):
        if (
            hashlib.sha256(self.binary.read_bytes()).hexdigest()
            != self.build["binary_sha256"]
        ):
            raise ValueError(
                "Native binary differs from the recorded build; rebuild before running."
            )
        if (
            source_identity() != self.sources
            or self.sources["cpp/loom.cpp"] != self.build["source_sha256"]
        ):
            raise ValueError(
                "Source changed since build/startup; rebuild and restart before running."
            )

    @staticmethod
    def decode(row, full=True):
        if row is None:
            raise KeyError("Study not found")
        data = dict(row)
        data["config"] = json.loads(data["config"])
        if data["report"]:
            if (
                hashlib.sha256(data["report"].encode()).hexdigest()
                != data["report_sha256"]
            ):
                raise ValueError("Stored report digest mismatch")
            data["report"] = json.loads(data["report"]) if full else None
        return data

    def get(self, study_id):
        with self.connect() as db:
            return self.decode(
                db.execute("SELECT * FROM studies WHERE id=?", (study_id,)).fetchone()
            )

    def list(self):
        with self.connect() as db:
            return [
                self.decode(r, False)
                for r in db.execute("SELECT * FROM studies ORDER BY created_at DESC")
            ]

    def start(self, study_id, config):
        if str(uuid.UUID(study_id)) != study_id:
            raise ValueError("A canonical UUID is required.")
        config = json.loads(canon(config))
        circuit = make_circuit(config)
        key = digest(config)
        with self.lock:
            if self.closing:
                raise Conflict("Service is shutting down.")
            with self.connect() as db:
                existing = db.execute(
                    "SELECT * FROM studies WHERE id=?", (study_id,)
                ).fetchone()
                if existing:
                    if existing["digest"] != key:
                        raise Conflict(
                            "Request ID was already used with different settings."
                        )
                    return self.decode(existing)
                if self.thread is not None and self.thread.is_alive():
                    raise Conflict(
                        "The previous owned worker is finishing. Retry shortly."
                    )
                if db.execute(
                    "SELECT count(*) FROM studies WHERE status='running'"
                ).fetchone()[0]:
                    raise Conflict(
                        "One study is already running. Wait or cancel it first."
                    )
                if db.execute("SELECT count(*) FROM studies").fetchone()[0] >= 64:
                    raise Conflict(
                        "This workspace retains 64 studies. Start a separate database for more."
                    )
                self.check_build()
                db.execute(
                    "INSERT INTO studies(id,config,digest,status,created_at) VALUES (?,?,?,?,?)",
                    (study_id, canon(config), key, "running", now()),
                )
            self.thread = threading.Thread(
                target=self.work, args=(study_id, config, circuit), daemon=True
            )
            self.thread.start()
        return self.get(study_id)

    def finish(self, study_id, status, report=None, error=None):
        text = canon(report) if report else None
        with self.connect() as db:
            db.execute(
                "UPDATE studies SET status=?,finished_at=?,report=?,report_sha256=?,error=? WHERE id=? AND status='running'",
                (
                    status,
                    now(),
                    text,
                    hashlib.sha256(text.encode()).hexdigest() if text else None,
                    error,
                    study_id,
                ),
            )

    def work(self, study_id, config, circuit):
        try:
            with self.lock:
                if self.closing or self.get(study_id)["status"] != "running":
                    return
                process = subprocess.Popen(
                    [str(self.binary)],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                )
                self.process = process
            try:
                output, error = process.communicate(
                    wire_input(config, circuit), timeout=25
                )
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()
                raise ValueError("Native execution exceeded 25 seconds.")
            if process.returncode != 0:
                raise ValueError("Native execution failed: " + error.strip()[:500])
            result = json.loads(
                output,
                parse_constant=lambda value: (_ for _ in ()).throw(
                    ValueError("Non-finite native output")
                ),
            )
            self.check_build()
            for kernel in result["kernels"]:
                samples = kernel["samples_us"]
                kernel["median_us"] = statistics.median(samples)
                kernel["min_us"] = min(samples)
                kernel["max_us"] = max(samples)
            result.update(
                circuit=circuit,
                config=config,
                config_sha256=digest(config),
                circuit_sha256=digest(circuit),
                build=self.build,
                source_sha256=self.sources,
                host={
                    "platform": platform.platform(),
                    "processor": platform.processor(),
                    "logical_cpus": os.cpu_count(),
                },
                timing_contract={
                    "unit": "microseconds per execution",
                    "includes": "State allocation/zeroing, all gate applications, result move and volatile scalar consumption.",
                    "excludes": "Request parsing, gate matrix construction, fusion compilation, Python/HTTP/SQLite and correctness comparisons.",
                    "order": "Three paths rotate order by trial; one untimed correctness execution per path precedes measurements.",
                    "scope": "Local CPU measurements with no isolation from other host activity. No hardware, GPU, quantum advantage or universal speedup claim.",
                },
            )
            self.finish(study_id, "complete", result)
        except Exception as error:
            self.finish(study_id, "failed", error=str(error)[:600])
        finally:
            with self.lock:
                self.process = None

    def cancel(self, study_id):
        with self.lock:
            existing = self.get(study_id)
            if existing["status"] == "running":
                self.finish(
                    study_id,
                    "cancelled",
                    error="Cancelled by the local reviewer; no benchmark result published.",
                )
                if self.process is not None and self.process.poll() is None:
                    self.process.kill()
        return self.get(study_id)

    def close(self):
        with self.lock:
            self.closing = True
            with self.connect() as db:
                db.execute(
                    "UPDATE studies SET status='interrupted',finished_at=?,error='Service stopped before publication.' WHERE status='running'",
                    (now(),),
                )
            if self.process is not None and self.process.poll() is None:
                self.process.kill()
        if self.thread:
            self.thread.join(timeout=4)
        self.ownership.close()
